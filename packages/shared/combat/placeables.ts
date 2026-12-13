import { Ball } from '@dimforge/rapier3d-compat'
import type { Ability, PlaceableTuning } from '../../content/abilities/pilot'
import { component, type Entity } from '../ecs/world'
import { dot, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { canPlace, cut, distanceToTerrain, hasClearPath, sweepStage, terrainQueries, upright } from '../physics/stage'
import { aimPose, chestPoint } from './aim'
import type { Pilot } from './combatant'
import { body, hurtbox, lifetime, motion, operatorMotor, ownership, sphere, transform, type Ownership } from './components'
import { applyDamage } from './damage'
import { abilityCue } from './events'
import { ballOverlapPoint, canDamage, strikeOrigin, sweepHitboxes } from './hitboxes'
import { isDead, ticks } from './rules'
import { queueImpulse } from './spatial'
import { flightTerrain } from './trajectory'
import type { CombatWorld } from './world'

interface Placeable {
  cue?: Ability
  thrownAt: number
  armedAt: number
  retractAt: number
  expansion?: { at: number; radius: number; step: number }
  contact: PlaceableTuning['contact']
  rehitAt: [Entity, number][]
}

export const placeable = component<Placeable>('placeable')

/** Converge the compact throw on the camera ray from the pilot's chest. */
export function placeableThrow(pilot: Pilot, tuning: PlaceableTuning) {
  const { world, movement, look } = pilot
  const point = chestPoint(movement)
  if (!withinBounds(world, point, tuning.radius) || !canPlace(world.terrain, point, tuning.radius)) return
  const view = aimPose(look.aimRig, movement, movement.position, look.aim, look.recoil)
  const reach = tuning.speed * (ticks(tuning.deployTime) + 1) * TICK / 2
  const sightRange = reach + length(minus(view.origin, point))
  const sightDistance = distanceToTerrain(world.terrain, view.origin, view.direction, sightRange)
  const offset = minus(plus(view.origin, scale(view.direction, sightDistance)), point)
  return { point, direction: dot(offset, view.direction) > cut ? unit(offset) : view.direction }
}

export function spawnPlaceable(world: CombatWorld, id: Entity, position: Vec3, direction: Vec3, tuning: PlaceableTuning,
  owner: Ownership, cue?: Ability) {
  const { entities, tick } = world
  const deployAt = tick + ticks(tuning.deployTime)
  const growthTicks = tuning.expansion ? Math.max(1, ticks(tuning.expansion.time)) : 0
  const armedAt = deployAt + growthTicks
  const retractAt = armedAt + ticks(tuning.armedTime)
  entities.create(id)
  entities.set(id, transform, { position })
  entities.set(id, motion, { velocity: scale(direction, tuning.speed) })
  entities.set(id, ownership, owner)
  entities.set(id, lifetime, { until: retractAt + ticks(tuning.retractTime) })
  entities.set(id, sphere, { radius: tuning.radius, arenaBounded: true })
  const expansion = tuning.expansion && { at: deployAt, radius: tuning.expansion.radius,
    step: (tuning.expansion.radius - tuning.radius) / growthTicks }
  entities.set(id, placeable, { cue, thrownAt: tick, armedAt, retractAt, expansion, contact: tuning.contact, rehitAt: [] })
}

export function throwPlaceable(pilot: Pilot, position: Vec3, direction: Vec3, tuning: PlaceableTuning, cue: Ability) {
  const id = JSON.stringify(['placeable', pilot.id, pilot.life.revision, ++pilot.abilities.projectileSequence])
  spawnPlaceable(pilot.world, id, position, direction, tuning, { origin: pilot.id, credit: pilot.id, lifecycle: pilot.id }, cue)
  abilityCue(pilot, cue, 'cast', position, { to: plus(position, direction) })
}

export function advancePlaceables(world: CombatWorld, starts: ReadonlyMap<Entity, Vec3> | undefined) {
  const { entities, tick } = world
  for (const [id, state, pose, speed, collider, owner] of entities.query(placeable, transform, motion, sphere, ownership)) {
    const deployAt = state.expansion?.at ?? state.armedAt
    const flying = tick < deployAt
    const from = pose.position
    const previousRadius = collider.radius
    if (flying) {
      const speedNow = length(speed.velocity)
      if (speedNow > cut) {
        const direction = scale(speed.velocity, 1 / speedNow)
        const travel = speedNow * TICK
        const hit = flightTerrain(world, from, direction, collider, travel)
        const distance = hit ? Math.max(0, hit.time - 0.02) : travel
        pose.position = plus(from, scale(direction, distance))
        const remaining = deployAt - tick
        speed.velocity = hit ? vec() : scale(speed.velocity, (remaining - 1) / remaining)
      }
    } else {
      speed.velocity = vec()
      if (state.expansion && tick < state.armedAt) {
        const { radius, step } = state.expansion
        const grown = growSphere(world, from, previousRadius, Math.min(radius, previousRadius + step))
        if (grown) {
          pose.position = grown.point
          collider.radius = grown.radius
        }
      }
    }
    if (starts && tick < state.retractAt) resolveContacts(world, id, state, owner, starts, {
      from, to: pose.position, previousRadius, radius: collider.radius, hitsOwner: !flying && state.contact.selfDamage === true,
    })
  }
}

const growthClearance = 0.005

function withinBounds(world: CombatWorld, point: Vec3, radius: number) {
  const bounds = world.arenaBounds
  return !bounds || (Math.abs(point.x) + radius <= bounds.x && Math.abs(point.z) + radius <= bounds.z)
}

function growSphere(world: CombatWorld, start: Vec3, current: number, wanted: number) {
  if (wanted - current <= cut) return
  const full = fitSphere(world, start, current, wanted)
  if (full) return { point: full, radius: wanted }

  // Keep the largest local fit when opposing surfaces prevent a full growth step.
  let low = current
  let high = wanted
  let fit: { point: Vec3; radius: number } | undefined
  for (let i = 0; i < 5 && high - low > cut; i++) {
    const radius = (low + high) / 2
    const point = fitSphere(world, start, current, radius)
    if (point) {
      low = radius
      fit = { point, radius }
    } else high = radius
  }
  return fit
}

/** Let each growth step move off nearby surfaces, such as lifting off the floor. */
function fitSphere(world: CombatWorld, start: Vec3, current: number, radius: number) {
  const { arenaBounds: bounds, terrain } = world
  const padded = radius + growthClearance
  if (bounds && padded >= Math.min(bounds.x, bounds.z)) return
  const maxShift = 3 * (padded - current)
  const shape = new Ball(padded)
  let point = start
  for (let pass = 0; pass < 6; pass++) {
    if (bounds) {
      const x = bounds.x - padded
      const z = bounds.z - padded
      point = vec(Math.max(-x, Math.min(x, point.x)), point.y, Math.max(-z, Math.min(z, point.z)))
    }
    const path = minus(point, start)
    const distance = length(path)
    if (distance > maxShift) return
    let blocked = false
    let push = vec()
    let depth = 0
    terrain.intersectionsWithShape(point, upright, shape, collider => {
      blocked = true
      const contact = collider.contactShape(shape, point, upright, growthClearance)
      if (contact) {
        const penetration = growthClearance - contact.distance
        const normal = contact.normal1
        const next = scale(normal, penetration)
        // Use geometry to break ties independently of collider traversal order.
        const priority = penetration - depth || next.y - push.y || next.x - push.x || next.z - push.z
        if (priority > 0) {
          push = next
          depth = penetration
        }
      }
      return true
    }, undefined, terrainQueries)
    if (!blocked) {
      if (distance <= cut || !sweepStage(terrain, start, scale(path, 1 / distance), new Ball(current), distance)) return point
      return
    }
    if (depth <= 0) return
    point = plus(point, push)
  }
  return undefined
}

function resolveContacts(world: CombatWorld, id: Entity, state: Placeable, owner: Ownership, starts: ReadonlyMap<Entity, Vec3>,
  path: { from: Vec3; to: Vec3; previousRadius: number; radius: number; hitsOwner: boolean }) {
  const { entities, tick } = world
  const source = owner.credit ?? id
  const actor = entities.get(source, operatorMotor)
  const flightShape = new Ball(path.previousRadius)
  const shape = path.previousRadius === path.radius ? flightShape : new Ball(path.radius)
  const travel = minus(path.to, path.from)
  const { contact } = state
  state.rehitAt = state.rehitAt.filter(([, until]) => until > tick)
  for (const [target, box, pose] of entities.query(hurtbox, transform)) {
    const self = target === owner.origin || target === source
    if (target === id || (self && !path.hitsOwner) || isDead(box.target.vitals) || !canDamage(world, source, box.target)
      || state.rehitAt.some(([struck]) => struck === target)) continue
    const parts = box.parts()
    const start = (tick === state.thrownAt ? undefined : starts.get(target)) ?? pose.position
    const targetTravel = minus(pose.position, start)
    const relative = minus(travel, targetTravel)
    const distance = length(relative)
    const hit = distance > cut ? sweepHitboxes(flightShape, path.from, unit(relative), start, parts, distance) : undefined
    const fraction = hit ? hit.time_of_impact / distance : 1
    const center = plus(path.from, scale(travel, fraction))
    // Sweeps catch pass-throughs. The end overlap also catches stationary bodies and newly expanded volume.
    const point = hit ? plus(center, hit.witness1) : ballOverlapPoint(shape, path.to, pose.position, parts)
    if (!point || !hasClearPath(world.terrain, center, point)) continue
    const offset = minus(minus(strikeOrigin(box.target), scale(targetTravel, 1 - fraction)), center)
    // A big ball resting near the floor should launch low targets out and up.
    const outward = vec(offset.x, Math.max(0, offset.y), offset.z)
    const away = length(outward) > cut ? unit(outward) : vec(0, 1)
    state.rehitAt.push([target, tick + ticks(contact.rehit)])
    applyDamage(world, { source, target, point, direction: away, amount: contact.damage, ability: state.cue, delivery: 'ability' })
    const movement = entities.get(target, motion)
    const response = entities.get(target, body)
    if (!contact.damageOnly && movement && response && !isDead(box.target.vitals) && response.available?.(source) !== false) {
      const velocity = movement.velocity
      const normalSpeed = dot(velocity, away)
      const escaping = Math.max(0, normalSpeed)
      // Remove incoming speed at contact. Only the outgoing bounce consumes the impulse budget.
      movement.velocity = plus(scale(reject(velocity, away), contact.momentumKeep), scale(away, escaping))
      const bounce = Math.max(0, Math.max(contact.bounceSpeed, -normalSpeed * contact.restitution) - escaping)
      const impulse = plus(scale(away, bounce), vec(0, contact.bounceSpeed * contact.lift))
      queueImpulse(world, target, { vector: scale(impulse, response.mass ?? 1), strong: true,
        cause: owner.credit === undefined ? { kind: 'environment' } : { kind: 'actor', source } })
    }
    if (actor) {
      if (!self) actor.abilities.stats.hits++
      const direction = unit(plus(away, vec(0, contact.lift)))
      if (state.cue) abilityCue(actor, state.cue, 'impact', point, { to: plus(point, direction) })
    }
  }
}

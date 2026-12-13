import RAPIER from '@dimforge/rapier3d-compat'
import { component, type Entity } from '../ecs/world'
import { dot, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { stageSurface, sweepStage } from '../physics/stage'
import { carveStage, inHole, sameHoles, type TerrainHole } from '../physics/holes'
import { blackHole, orbitalBarrage, powerRotation, powers, prismRules, type PowerId } from '../../content/match/prism'
import { aimPose, chestPoint } from './aim'
import { bladeHold, bladeReactions, dampHeldBody, landSpiked } from './air-melee'
import type { Pilot } from './combatant'
import type { CombatInput } from './combat-input'
import { body, contactSphere, lifetime, motion, motionController, operatorMotor, ownership, transform } from './components'
import { detonate } from './impacts'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { createVitals, isDead, ticks } from './rules'
import { addBody, radialForce, queueImpulse, swordResponse, takeForce } from './spatial'
import type { CombatWorld } from './world'

/**
 * A body that keeps itself aloft and wanders between waypoints in the air. Hits and fields knock it off course;
 * it steers back at `accel`. Pilots nearby push it away.
 */
export interface Hover {
  radius: number
  speed: number
  accel: number
  altitude: { min: number; max: number }
  ceiling: number
  wander: number
  shy: { radius: number; strength: number }
  seed: number
  goal?: Vec3
  retargetAt: number
}
export const hover = component<Hover>('hovering drift')

/** Prism power a pilot holds. Each press of the strike key spends one. */
export interface HeldPower { power: PowerId; charges: number; readyAt: number }
export const barrage = component<HeldPower>('held prism power')

/** A called strike waiting to land on its marked point. */
export interface OrbitalStrike { calledAt: number; impactAt: number }
export const orbitalStrike = component<OrbitalStrike>('orbital strike')

/** The power the last hit on this entity hands to the pilot who landed it. */
export const prize = component<PowerId>('last-hit prize')

const prismShape = new RAPIER.Ball(prismRules.radius)

/** A Prism at `position`, moving at `velocity` and drifting first toward `goal`. Its last hit wins `power`. */
export function spawnPrism(world: CombatWorld, id: Entity, seed: number, position: Vec3, goal: Vec3,
  velocity = vec(), power: PowerId = powerRotation[world.prismIndex++ % powerRotation.length]) {
  world.entities.create(id)
  addBody(world, id, { position }, { velocity }, { mass: prismRules.mass })
  world.entities.set(id, motionController, 'hover')
  world.entities.set(id, contactSphere, { radius: prismRules.radius })
  world.entities.set(id, swordResponse, {})
  const { blade, ...drift } = prismRules
  world.entities.set(id, hover, { ...drift, seed, retargetAt: world.tick + ticks(2), goal })
  world.entities.set(id, bladeReactions, { tuning: blade })
  const target = addPropHurtbox(world, id, [{ shape: prismShape, center: vec() }], createVitals(prismRules.health))
  world.entities.set(id, prize, power)
  return target
}

/** A new prize replaces any remaining charges from the previous one. */
export function grantPower(world: CombatWorld, id: Entity, power: PowerId) {
  world.entities.set(id, barrage, { power, charges: powers[power].charges, readyAt: world.tick + ticks(0.3) })
}

/** A deterministic value in [0, 1) for a seed and a salt. */
export function hashUnit(seed: number, salt: number) {
  let h = Math.imul(seed ^ Math.imul(salt + 0x632be5ab, 0x9e3779b1), 0x85ebca77)
  h ^= h >>> 15
  h = Math.imul(h, 0xc2b2ae3d)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

const down = vec(0, -1, 0)

/** Height of whatever stands under a point, or undefined over a hole or off the island. */
export function groundUnder(world: CombatWorld, x: number, z: number, from = 120) {
  const hit = stageSurface(world.terrain, vec(x, from, z), down, from + 40, false)
  return hit ? from - hit.timeOfImpact : undefined
}

function chooseGoal(world: CombatWorld, drift: Hover, position: Vec3) {
  const bounds = world.arenaBounds ?? { x: 40, z: 40 }
  const salt = world.tick
  // Waypoints favor the middle of the arena and stay a fair distance from the last one.
  for (let attempt = 0; attempt < 6; attempt++) {
    const angle = hashUnit(drift.seed, salt * 7 + attempt) * Math.PI * 2
    const reach = Math.sqrt(hashUnit(drift.seed, salt * 13 + attempt)) * 0.72
    const x = Math.cos(angle) * bounds.x * reach, z = Math.sin(angle) * bounds.z * reach
    if (attempt < 5 && Math.hypot(x - position.x, z - position.z) < 18) continue
    const ground = groundUnder(world, x, z) ?? 0
    const lift = drift.altitude.min + (drift.altitude.max - drift.altitude.min) * hashUnit(drift.seed, salt * 17 + attempt)
    return vec(x, Math.min(drift.ceiling, ground + lift), z)
  }
  return position
}

/** Moves every hovering body: forces, steering toward its waypoint, pilot shyness, altitude and terrain. */
export function advanceHover(world: CombatWorld) {
  const pilots = world.entities.values(operatorMotor).filter(pilot => !isDead(pilot.vitals))
  for (const [id, drift, pose, speed] of world.entities.query(hover, transform, motion)) {
    const pushed = takeForce(world, id)
    const reactions = world.entities.get(id, bladeReactions)
    const hold = reactions ? bladeHold(reactions, world.tick) : 'free'
    if (hold === 'down') {
      // Pinned where the spike drove it; forces and blasts don't shift it.
      speed.velocity = vec()
      continue
    }
    if (pushed) speed.velocity = plus(speed.velocity, pushed)
    if (hold === 'hang') speed.velocity = dampHeldBody(reactions!, speed.velocity)
    else if (hold !== 'spiked') steerHover(world, drift, pose.position, speed, pilots, hold === 'carry')
    const travel = length(speed.velocity) * TICK
    if (travel < 1e-6) continue
    const direction = unit(speed.velocity)
    const hit = sweepStage(world.terrain, pose.position, direction, sphereShape(drift.radius), travel)
    if (!hit) {
      pose.position = plus(pose.position, scale(direction, travel))
      continue
    }
    pose.position = plus(pose.position, scale(direction, Math.max(0, hit.time_of_impact - 0.02)))
    const normal = vec(hit.normal1.x, hit.normal1.y, hit.normal1.z)
    if (hold === 'spiked' && normal.y > 0.45) {
      speed.velocity = vec()
      landSpiked(reactions!, world.tick)
      continue
    }
    speed.velocity = plus(reject(speed.velocity, normal), scale(normal, Math.max(2, -dot(speed.velocity, normal) * 0.6)))
  }
}

/** Steers a free body toward its waypoint, away from pilots, above the ground and inside the arena. */
function steerHover(world: CombatWorld, drift: Hover, position: Vec3, speed: { velocity: Vec3 }, pilots: readonly Pilot[], carried: boolean) {
  if (!drift.goal || world.tick >= drift.retargetAt || length(minus(drift.goal, position)) < 3) {
    drift.goal = chooseGoal(world, drift, position)
    drift.retargetAt = world.tick + ticks(drift.wander * (0.7 + 0.6 * hashUnit(drift.seed, world.tick)))
  }
  const toward = minus(drift.goal, position)
  let desired = scale(unit(toward), Math.min(drift.speed, length(toward) * 1.5))
  if (!carried) for (const pilot of pilots) {
    const offset = minus(position, chestPoint(pilot.movement))
    const distance = length(offset)
    if (distance < drift.shy.radius && distance > 0.01) desired = plus(desired, scale(unit(offset), drift.shy.strength * (1 - distance / drift.shy.radius)))
  }
  const ground = groundUnder(world, position.x, position.z, position.y + 2)
  if (ground !== undefined && position.y - ground < drift.altitude.min * 0.6) desired.y = Math.max(desired.y, drift.speed * 0.8)
  if (position.y > drift.ceiling) desired.y = Math.min(desired.y, -drift.speed * 0.5)
  const bounds = world.arenaBounds
  if (bounds && (Math.abs(position.x) > bounds.x * 0.85 || Math.abs(position.z) > bounds.z * 0.85)) {
    desired = plus(desired, scale(unit(vec(-position.x, 0, -position.z)), drift.speed))
  }
  // Knockback bleeds off as it steers back, so a hit carries it a few meters and no farther. A launch carries farther.
  const change = minus(desired, speed.velocity)
  const step = drift.accel * TICK * (carried ? 0.2 : length(speed.velocity) > drift.speed * 1.5 ? 1.8 : 1)
  speed.velocity = plus(speed.velocity, length(change) > step ? scale(unit(change), step) : change)
}

/** Where the holder's crosshair meets the arena, if a strike can land there. */
export function strikeTarget(entity: Pilot) {
  const { world, movement: m, look } = entity
  const view = aimPose(look.aimRig, m, m.position, look.aim, look.recoil)
  const hit = stageSurface(world.terrain, view.origin, view.direction, orbitalBarrage.range, true)
  if (!hit) return undefined
  const point = plus(view.origin, scale(view.direction, hit.timeOfImpact))
  if (world.map && !world.map.contains(point)) return undefined
  return point
}

/** Every prize needs an activation. Failed targeting leaves the charge intact. */
const activatePower = { orbital: callStrike, blackHole: launchSingularity } satisfies Record<PowerId, (pilot: Pilot) => boolean>

export function resolveBarrage(entity: Pilot, input: CombatInput) {
  const { world } = entity
  if (!input.strikePressed || world.prediction || isDead(entity.vitals)) return
  const state = world.entities.get(entity.id, barrage)
  if (!state || world.tick < state.readyAt || state.charges <= 0) return
  if (!activatePower[state.power](entity)) return
  state.charges--
  state.readyAt = world.tick + ticks(powers[state.power].cooldown)
  if (!state.charges) world.entities.remove(entity.id, barrage)
}

function callStrike(entity: Pilot) {
  const { world } = entity
  const point = strikeTarget(entity)
  if (!point) return false
  const id = world.entities.create(`strike-${entity.id}-${world.tick}`)
  world.entities.set(id, transform, { position: point })
  world.entities.set(id, ownership, { origin: entity.id, credit: entity.id, lifecycle: entity.id })
  world.entities.set(id, orbitalStrike, { calledAt: world.tick, impactAt: world.tick + ticks(orbitalBarrage.delay) })
  return true
}

function launchSingularity(entity: Pilot) {
  const { world, movement, look } = entity
  const view = aimPose(look.aimRig, movement, movement.position, look.aim, look.recoil)
  const start = chestPoint(movement)
  const hit = stageSurface(world.terrain, view.origin, view.direction, blackHole.range + 6, true)
  const target = plus(view.origin, scale(view.direction, hit?.timeOfImpact ?? blackHole.range + 6))
  const direction = unit(minus(target, start))
  const wall = stageSurface(world.terrain, start, direction, blackHole.range, true)
  const distance = wall ? Math.max(0, wall.timeOfImpact - blackHole.clearance) : blackHole.range
  const end = plus(start, scale(direction, distance))
  const arrives = world.tick + ticks(distance / blackHole.speed)
  const { initialRadius, radius, growth, grip, speedIn, swirl, ring, eject, lift } = blackHole
  // Independent of equipment slots so respawning the caster cannot cancel a pending release.
  const id = world.entities.create(`orbit-${entity.id}-${world.tick}`)
  world.entities.set(id, transform, { position: start })
  world.entities.set(id, ownership, { origin: entity.id, credit: entity.id })
  world.entities.set(id, lifetime, { until: arrives + ticks(blackHole.duration) + 1 })
  world.entities.set(id, radialForce, {
    radius: initialRadius, strength: 0,
    orbit: { start, end, cast: world.tick, arrives, initialRadius, radius, growth: ticks(growth), grip, speedIn, swirl, ring, eject, lift },
  })
  return true
}

export function resetPowers(world: CombatWorld) {
  world.prismIndex = 0
  for (const [id, field] of world.entities.query(radialForce)) if (field.orbit) world.entities.destroy(id)
}

const coreBlast = {
  damage: orbitalBarrage.core.damage, radius: orbitalBarrage.core.radius, impulse: orbitalBarrage.core.impulse,
  lift: orbitalBarrage.core.lift, damageFloor: orbitalBarrage.core.floor, terrainStress: 400, cue: 'orbital' as const,
  delivery: 'ability' as const, normalizeImpulse: true, strongThreshold: 0,
}

/** Lands every strike whose delay is up: the blast, the outward wave, and the shaft through the island. */
export function advanceStrikes(world: CombatWorld) {
  if (world.prediction) return
  const pending: TerrainHole[] = []
  for (const [id, strike, pose, owner] of world.entities.query(orbitalStrike, transform, ownership)) {
    if (strike.impactAt > world.tick) continue
    const source = owner.credit ?? id
    const point = pose.position
    detonate(world, source, { kind: 'actor', source }, point, coreBlast, undefined, undefined, undefined, { hazard: 'orbital' })
    launchWave(world, source, point)
    world.entities.destroy(id)
    if (world.mutableTerrain && world.holes.length + pending.length < orbitalBarrage.holeLimit) {
      pending.push({ x: Math.round(point.x * 100) / 100, z: Math.round(point.z * 100) / 100, radius: orbitalBarrage.hole })
    }
  }
  if (pending.length) pendingHoles.set(world.terrain, pending)
}

const pendingHoles = new WeakMap<RAPIER.World, TerrainHole[]>()

/** Burns the shafts of this tick's strikes once every contact of the tick has resolved. */
export function openPendingHoles(world: CombatWorld) {
  const pending = pendingHoles.get(world.terrain)
  if (!pending) return false
  pendingHoles.delete(world.terrain)
  return cutHoles(world, [...world.holes, ...pending])
}

/** Throws every body in reach outward and up, harder toward the core. */
function launchWave(world: CombatWorld, source: Entity, point: Vec3) {
  const { radius, impulse, lift } = orbitalBarrage.launch
  for (const [id, response, pose] of world.entities.query(body, transform)) {
    if (id === source || response.available?.(source) === false) continue
    const center = response.center?.() ?? pose.position
    const offset = minus(center, point)
    const distance = Math.hypot(offset.x, offset.z)
    if (distance >= radius || Math.abs(offset.y) > radius) continue
    const outward = distance > 0.1 ? unit(vec(offset.x, 0, offset.z)) : vec()
    const strength = impulse * (0.55 + 0.45 * (1 - distance / radius))
    queueImpulse(world, id, { vector: scale(unit(plus(outward, vec(0, lift))), strength), strong: true, cause: { kind: 'actor', source } })
  }
}

/** Installs a hole list: the server after a strike, a client from its snapshot, a new round with none. */
export function cutHoles(world: CombatWorld, holes: readonly TerrainHole[]) {
  if (sameHoles(world.holes, holes)) return false
  world.holes.splice(0, world.holes.length, ...holes.map(hole => ({ ...hole })))
  if (world.map) carveStage(world.terrain, world.map.solids, world.holes)
  return true
}

/** The nearest standing ground to a point that a hole swallowed, searched outward in rings. */
export function solidGround(world: CombatWorld, point: Vec3) {
  if (!inHole(world.holes, point, 1.5)) return point
  for (let ring = 1; ring <= 12; ring++) {
    for (let step = 0; step < 12; step++) {
      const angle = step / 12 * Math.PI * 2
      const x = point.x + Math.cos(angle) * ring * 3, z = point.z + Math.sin(angle) * ring * 3
      if (inHole(world.holes, { x, z }, 1.5) || world.map && !world.map.contains(vec(x, 0, z))) continue
      const ground = groundUnder(world, x, z, point.y + 20)
      if (ground !== undefined && ground > -5) return vec(x, ground + 0.02, z)
    }
  }
  return point
}

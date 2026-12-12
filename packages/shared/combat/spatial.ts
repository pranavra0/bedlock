import type { Ability } from '../../content/abilities/pilot'
import { component, type Entity } from '../ecs/world'
import { dot, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { cut, hasClearPath } from '../physics/stage'
import { body, contactSphere, force, lifetime, motion, motionController, ownership, sphere, transform, type Body, type Impulse, type SubmittedImpulse, type Transform } from './components'
import { clamp } from './rules'
import type { CombatWorld } from './world'

export interface RadialForce {
  radius: number
  strength: number
  cue?: Ability
  orbit?: Orbit
  lootPull?: { speed: number; grip: number }
  /**
   * A travelling funnel instead of a pull: bodies within `radius` of its axis, from `below` to `above`, are steered
   * toward its `velocity` plus a `swirl` around the axis and a `lift`, pulled in to `ring`. `grip` is the share of the
   * difference closed per second (divided by mass). It spares the bodies of its own source.
   */
  vortex?: Vortex
}
/** A spherical vortex that travels, grows and releases everything on its last active tick. */
export interface Orbit {
  start: Vec3; end: Vec3; cast: number; arrives: number
  initialRadius: number; radius: number; growth: number
  speedIn: number; grip: number; swirl: number; ring: number; eject: number; lift: number
}

export function orbitSample(orbit: Orbit, tick: number) {
  const travel = clamp((tick - orbit.cast) / Math.max(1, orbit.arrives - orbit.cast), 0, 1)
  const growth = clamp((tick - orbit.arrives) / orbit.growth, 0, 1)
  return {
    position: plus(orbit.start, scale(minus(orbit.end, orbit.start), travel)),
    radius: orbit.initialRadius + (orbit.radius - orbit.initialRadius) * growth,
  }
}

export interface Vortex { below: number; above: number; swirl: number; lift: number; ring: number; grip: number; velocity: Vec3 }
export interface RedirectSurface {
  normal: Vec3
  direction: Vec3
  radius: number
  speed: number
  reuse: number
  cue?: Ability
}

export const radialForce = component<RadialForce>('radial force')
export const redirectSurface = component<RedirectSurface>('redirect surface')
export const surfaceContacts = component<Map<Entity, number>>('surface contact cooldown')
export const swordResponse = component<{ lastHitAt?: number }>('sword response')
/**
 * A loose object the blade bats rather than pushes: a light sends it toward the batter's crosshair at `light`
 * (plus `lift` upward), a heavy along the swing at `heavy`. The owner of the object applies the new velocity.
 */
export interface BladeBat { light: number; heavy: number; lift: number; batted(striker: Entity, velocity: Vec3): void }
export const bladeBat = component<BladeBat>('blade bat')
export const replica = component<true>('snapshot replica')
export const effectSlot = component<{ key: string }>('effect slot')
const pendingImpulse = component<SubmittedImpulse[]>('pending spatial impulse')

function placeSpatial<T>(world: CombatWorld, source: Entity, key: string, kind: ReturnType<typeof component<T>>,
  point: Vec3, until: number, effect: T) {
  const { entities } = world
  for (const [id, slot, owner] of entities.query(effectSlot, ownership)) {
    if (owner.lifecycle === source && slot.key === key) entities.destroy(id)
  }
  const id = entities.create(JSON.stringify(['effect', source, key, world.tick]))
  entities.set(id, transform, { position: point })
  entities.set(id, lifetime, { until })
  entities.set(id, ownership, { origin: source, credit: source, lifecycle: source })
  entities.set(id, effectSlot, { key })
  entities.set(id, kind, effect)
  return id
}

export const spawnForceField = (world: CombatWorld, source: Entity, point: Vec3, until: number, effect: RadialForce, key = 'field') =>
  placeSpatial(world, source, key, radialForce, point, until, effect)

export const spawnRedirectSurface = (world: CombatWorld, source: Entity, point: Vec3, until: number, effect: RedirectSurface, key = 'redirect') =>
  placeSpatial(world, source, key, redirectSurface, point, until, effect)

export function ownedSpatial<T>(world: CombatWorld, source: Entity, kind: ReturnType<typeof component<T>>) {
  return world.entities.query(kind, ownership, transform, lifetime)
    .filter(([, , owner, , life]) => owner.origin === source && life.until > world.tick)
}

export function clearSpatial(world: CombatWorld, source: Entity) {
  for (const [id, owner] of world.entities.query(ownership)) {
    if (owner.lifecycle === source && world.entities.get(id, effectSlot)) {
      world.entities.destroy(id)
    }
  }
  world.entities.get(source, surfaceContacts)?.clear()
}

export function accumulateFields(world: CombatWorld) {
  const fields = world.entities.query(radialForce, transform, lifetime, ownership)
  if (!fields.length) return
  for (const [, field, pose] of fields) if (field.orbit) {
    const sample = orbitSample(field.orbit, world.tick)
    pose.position = sample.position
    field.radius = sample.radius
  }
  for (const [id, response, pose, accumulated] of world.entities.query(body, transform, force)) {
    const center = response.center?.() ?? pose.position
    let delta = vec()
    for (const [, field, source, life, owner] of fields) {
      if (field.orbit) {
        if (life.until <= world.tick || id === owner.origin || response.available?.(owner.credit ?? '') === false) continue
        const offset = minus(center, source.position)
        if (length(offset) >= field.radius) continue
        if (world.tick === life.until - 1) {
          queueImpulse(world, id, { vector: orbitRelease(field.orbit, offset), strong: true, launchLimit: field.orbit.eject,
            cause: { kind: 'actor', source: owner.credit ?? '' } })
        } else {
          delta = plus(delta, orbitPull(field.orbit, offset, world.entities.get(id, motion)?.velocity ?? vec()))
        }
        continue
      }
      if (field.lootPull) continue
      if (field.vortex) {
        if (life.until <= world.tick || id === owner.origin || world.entities.get(id, ownership)?.origin === owner.origin
          || response.available?.(owner.credit ?? '') === false) continue
        delta = plus(delta, vortexPull(field, field.vortex, source.position, center, world.entities.get(id, motion)?.velocity ?? vec()))
        continue
      }
      const offset = minus(source.position, center)
      const distance = length(offset)
      if (life.until <= world.tick || distance >= field.radius || response.available?.(owner.credit ?? '') === false
        || !hasClearPath(world.terrain, source.position, center)) continue
      delta = plus(delta, scale(offset, field.strength * (1 - distance / field.radius) / Math.max(1.6, distance) * TICK))
    }
    accumulated.delta = scale(delta, 1 / (response.mass ?? 1))
  }
}

/** The velocity change a funnel asks of a body at `center` this tick (before mass). */
function vortexPull(field: RadialForce, vortex: Vortex, axis: Vec3, center: Vec3, velocity: Vec3) {
  const offset = minus(center, axis)
  const { r, outward, tangent } = orbitAxes(offset)
  if (offset.y < -vortex.below || offset.y > vortex.above || r >= field.radius) return vec()
  // Climb to near the top of the funnel and hold there; spin around the axis at the ring.
  const climb = clamp((vortex.above * 0.6 - offset.y) / 1.5, -1, 1) * vortex.lift
  const target = plus(plus(vortex.velocity, scale(tangent, vortex.swirl)), plus(scale(outward, (vortex.ring - r) * 3), vec(0, climb)))
  return steer(target, velocity, vortex.grip)
}

function orbitAxes(offset: Vec3) {
  const across = vec(offset.x, 0, offset.z)
  const r = length(across)
  const outward = r > cut ? scale(across, 1 / r) : vec(1, 0, 0)
  return { r, outward, tangent: vec(-outward.z, 0, outward.x) }
}

export function steer(target: Vec3, velocity: Vec3, grip: number) {
  return scale(minus(target, velocity), Math.min(1, grip * TICK))
}

export function orbitPull(orbit: Orbit, offset: Vec3, velocity: Vec3) {
  const { outward, tangent } = orbitAxes(offset)
  const inward = minus(scale(outward, orbit.ring), offset)
  const pull = scale(inward, Math.min(orbit.grip, orbit.speedIn / Math.max(cut, length(inward))))
  return steer(plus(pull, scale(tangent, orbit.swirl)), velocity, orbit.grip)
}

export function orbitRelease(orbit: Orbit, offset: Vec3) {
  const { outward } = orbitAxes(offset)
  return scale(unit(plus(outward, vec(0, orbit.lift + Math.max(0, unit(offset).y)))), orbit.eject)
}

export function takeForce(world: CombatWorld, id: Entity, limit = Infinity) {
  const state = world.entities.get(id, force)
  if (!state || length(state.delta) < 1e-9) return
  const { delta } = state
  state.delta = vec()
  return length(delta) > limit ? scale(unit(delta), limit) : delta
}

export function addBody(world: CombatWorld, id: Entity, pose: Transform, velocity: { velocity: Vec3 }, response: Body = {}) {
  world.entities.set(id, transform, pose)
  world.entities.set(id, motion, velocity)
  world.entities.set(id, body, response)
  world.entities.set(id, force, { delta: vec() })
  world.entities.set(id, surfaceContacts, new Map())
}

export function sumImpulses(contributions: readonly Impulse[]) {
  let sum = contributions[0]?.vector ?? vec()
  for (let index = 1; index < contributions.length; index++) sum = plus(sum, contributions[index].vector)
  return sum
}

export function impulseBody(world: CombatWorld, id: Entity, impulse: Impulse) {
  const response = world.entities.get(id, body)
  if (response) deliverImpulses(world, id, response, [prepareImpulse(response, impulse)])
}

function prepareImpulse(response: Body, impulse: Impulse) {
  return response.prepareImpulse?.(impulse) ?? impulse
}

function deliverImpulses(world: CombatWorld, id: Entity, response: Body, contributions: readonly SubmittedImpulse[]) {
  if (response.impulse) response.impulse(contributions)
  else {
    const velocity = world.entities.get(id, motion)
    if (velocity) velocity.velocity = plus(velocity.velocity, scale(sumImpulses(contributions), 1 / (response.mass ?? 1)))
  }
}

export function bodyContactPoint(world: CombatWorld, id: Entity, origin: Vec3) {
  const response = world.entities.get(id, body)
  const pose = world.entities.get(id, transform)!
  if (response?.contactPoint) return response.contactPoint(origin)
  const collider = world.entities.get(id, contactSphere)
  const center = response?.center?.() ?? (collider?.center ? plus(pose.position, collider.center) : pose.position)
  const radius = collider?.radius ?? world.entities.get(id, sphere)?.radius
  if (!radius) return center
  const offset = minus(center, origin)
  const distance = length(offset)
  return distance < cut ? center : plus(origin, scale(offset, Math.max(0.02, 1 - radius / distance)))
}

export function queueImpulse(world: CombatWorld, id: Entity, impulse: Impulse) {
  const response = world.entities.get(id, body)
  if (!response) return
  const contribution = prepareImpulse(response, impulse)
  const pending = world.entities.get(id, pendingImpulse)
  if (pending) pending.push(contribution)
  else world.entities.set(id, pendingImpulse, [contribution])
}

export function spatialImpulse(world: CombatWorld, source: Entity, origin: Vec3,
  effect: (point: Vec3, offset: Vec3, id: Entity) => Vec3 | undefined, hit?: (point: Vec3) => void) {
  for (const [id, response] of world.entities.query(body, transform)) {
    if (id === source || response.available?.(source) === false) continue
    const point = bodyContactPoint(world, id, origin)
    const impulse = effect(point, minus(point, origin), id)
    if (!impulse || !hasClearPath(world.terrain, origin, point)) continue
    queueImpulse(world, id, { vector: impulse, strong: true, cause: { kind: 'actor', source } })
    hit?.(point)
  }
}

export function resolveSpatialImpulses(world: CombatWorld) {
  for (const [id, contributions] of world.entities.query(pendingImpulse)) {
    const response = world.entities.get(id, body)
    if (response) deliverImpulses(world, id, response, contributions)
    world.entities.remove(id, pendingImpulse)
  }
}

export function advanceFreeBodies(world: CombatWorld) {
  // Flight rows consume their forces in the swept motion phase.
  for (const [id, pose, speed] of world.entities.query(transform, motion, body)) {
    if (world.entities.get(id, motionController)) continue
    applyFreeMotion(world, id, pose, speed)
  }
}

function applyFreeMotion(world: CombatWorld, id: Entity, pose: Transform, speed: { velocity: Vec3 }) {
  const delta = takeForce(world, id)
  if (delta) speed.velocity = plus(speed.velocity, delta)
  const end = plus(pose.position, scale(speed.velocity, TICK))
  const collider = world.entities.get(id, contactSphere)
  const contact = redirectContact(world, id, pose.position, end, collider?.radius ?? 0, false, () => collider?.center ?? vec())
  if (contact) {
    const mass = world.entities.get(id, body)?.mass ?? 1
    pose.position = plus(pose.position, scale(minus(end, pose.position), contact.time))
    speed.velocity = redirectedVelocity(speed.velocity, contact.surface, mass)
    useRedirect(world, id, contact)
  } else pose.position = end
}

export function redirectedVelocity(velocity: Vec3, surface: RedirectSurface, mass: number) {
  const next = plus(scale(velocity, 0.22), scale(surface.direction, surface.speed / Math.sqrt(mass)))
  return length(next) > surface.speed ? scale(unit(next), surface.speed) : next
}

export function redirectContact(world: CombatWorld, id: Entity, from: Vec3, to: Vec3, radius: number,
  grounded = false, anchor = (_normal: Vec3) => vec(), maxTime = 1) {
  const used = world.entities.get(id, surfaceContacts)
  if (!used) return
  let first: { id: Entity; time: number; point: Vec3; surface: RedirectSurface } | undefined
  for (const [surfaceId, surface, pose, life] of world.entities.query(redirectSurface, transform, lifetime)) {
    if (life.until <= world.tick || (used.get(surfaceId) ?? 0) > world.tick) continue
    const offset = anchor(surface.normal)
    const start = minus(plus(from, offset), pose.position)
    const end = minus(plus(to, offset), pose.position)
    const entry = dot(start, surface.normal)
    const exit = dot(end, surface.normal)
    const depth = radius + 0.36
    let time: number | undefined
    if (entry > 0 && exit <= depth && entry - exit >= cut) {
      const progress = entry <= depth ? 1 : clamp((entry - depth) / (entry - exit), 0, 1)
      const point = plus(start, scale(minus(end, start), progress))
      const across = minus(point, scale(surface.normal, dot(point, surface.normal)))
      if (length(across) <= surface.radius) time = progress
    }
    if (time === undefined && grounded && surface.normal.y > 0.6 && Math.abs(exit) <= radius + 0.08) {
      const startAcross = minus(start, scale(surface.normal, entry))
      const endAcross = minus(end, scale(surface.normal, exit))
      const travel = minus(endAcross, startAcross)
      const travelSq = dot(travel, travel)
      const progress = travelSq > cut * cut ? clamp(-dot(startAcross, travel) / travelSq, 0, 1) : 1
      if (length(plus(startAcross, scale(travel, progress))) <= surface.radius) time = progress
    }
    if (time === undefined || time > maxTime || first && time >= first.time) continue
    first = { id: surfaceId, time, point: pose.position, surface }
  }
  return first
}

export function useRedirect(world: CombatWorld, id: Entity, contact: NonNullable<ReturnType<typeof redirectContact>>) {
  world.entities.get(id, surfaceContacts)?.set(contact.id, world.tick + contact.surface.reuse)
}

export function expireSpatial(world: CombatWorld) {
  for (const [id, life] of world.entities.query(lifetime)) {
    if (life.until <= world.tick) world.entities.destroy(id)
  }
  for (const [, used] of world.entities.query(surfaceContacts)) {
    for (const id of used.keys()) if (!world.entities.has(id)) used.delete(id)
  }
}

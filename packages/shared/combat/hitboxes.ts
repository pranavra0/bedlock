import { cut, stageRay, upright, hasClearPath } from '../physics/stage'
import { isDead, type Vitals } from './rules'
import { type Vec3, vec, plus, minus, scale, length } from '../movement/math'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot } from './combatant'
import { pilotMovement } from '../movement/pilot'
import { body, contactGeometry, contactSphere, health, hurtbox, life, transform } from './components'
import type { CombatWorld } from './world'
import type { Entity } from '../ecs/world'
import { type Dummy } from './practice-targets'
const still = vec()

interface Trace {
  point: Vec3
  target?: CombatTarget
  headshot: boolean
  surface: boolean
}

export interface CombatPose {
  position: Vec3
  height: number
}

export interface StructureTarget {
  readonly world: Pilot['world']
  readonly kind: 'structure'
  id: string
  position: Vec3
  center: Vec3
  shape: RAPIER.Shape
  vitals: Vitals
}

export interface PropTarget {
  readonly kind: 'prop'
  readonly id: Entity
  readonly world: CombatWorld
  readonly vitals: Vitals
}

export type CombatTarget = Pilot | Dummy | StructureTarget | PropTarget

export function addPropHurtbox(world: CombatWorld, id: Entity, parts: readonly Hitbox[], vitals: Vitals) {
  const target: PropTarget = { kind: 'prop', id, world, vitals }
  world.entities.set(id, health, vitals)
  world.entities.set(id, hurtbox, { target, parts: () => parts, offset: parts[0]?.center })
  return target
}

export interface Hitbox {
  shape: RAPIER.Shape
  center: Vec3
  headshot?: boolean
}

const standingBody = { shape: new RAPIER.Cuboid(0.29, 0.61, 0.26), center: vec(0, 0.75) }
const crouchingBody = { shape: new RAPIER.Cuboid(0.29, 0.35, 0.26), center: vec(0, 0.41) }
const head = new RAPIER.Cuboid(0.205, 0.2, 0.205)
const humanoidProfiles = new WeakMap<typeof pilotMovement, { standing: readonly Hitbox[]; crouching: readonly Hitbox[] }>()

function scaledHitboxes(tuning: typeof pilotMovement) {
  const ratio = tuning.standingHeight / pilotMovement.standingHeight
  const scaledHead = new RAPIER.Cuboid(0.205 * ratio, 0.2 * ratio, 0.205 * ratio)
  const parts = (height: number) => {
    // Follow the stature profile's crouch depth instead of scaling the full pilot crouch.
    const base = 0.1
    const top = (standingBody.center.y + standingBody.shape.halfExtents.y) * ratio - (tuning.standingHeight - height)
    const torso = Math.max(0.02, (top - base) / 2)
    return [
      { shape: new RAPIER.Cuboid(0.29 * ratio, torso, 0.26 * ratio), center: vec(0, torso + base) },
      { shape: scaledHead, center: vec(0, height - 0.2 * ratio), headshot: tuning.headshots },
    ]
  }
  return { standing: parts(tuning.standingHeight), crouching: parts(tuning.crouchingHeight) }
}

function pilotHitboxes(height: number, standingHeight: number): readonly Hitbox[] {
  return [height < standingHeight ? crouchingBody : standingBody,
    { shape: head, center: vec(0, height - 0.2), headshot: true }]
}

export function motorHitboxes(target: Pilot, pose?: CombatPose): readonly Hitbox[] {
  const { height } = pose ?? target.movement
  const { tuning } = target.movement
  if (tuning.standingHeight === pilotMovement.standingHeight && tuning.headshots) {
    return pilotHitboxes(height, tuning.standingHeight)
  }
  let profile = humanoidProfiles.get(tuning)
  if (!profile) {
    profile = scaledHitboxes(tuning)
    humanoidProfiles.set(tuning, profile)
  }
  return height < tuning.standingHeight ? profile.crouching : profile.standing
}

export function targetPosition(target: CombatTarget) {
  return target.world.entities.get(target.id, transform)!.position
}

export function strikeOrigin(target: CombatTarget) {
  const { entities } = target.world
  return entities.get(target.id, body)?.center?.()
    ?? plus(targetPosition(target), entities.get(target.id, hurtbox)?.offset ?? still)
}

export function areaTargetPoint(target: CombatTarget, point: Vec3) {
  return target.world.entities.get(target.id, body)?.contactPoint?.(point) ?? strikeOrigin(target)
}

export function canDamage(world: CombatWorld, source: Entity, target: CombatTarget, environmental = false) {
  if (world.entities.get(target.id, life)?.damageImmune) return false
  const box = world.entities.get(target.id, hurtbox)
  if (box?.owner !== undefined && box.owner === source) return false
  return environmental || (source === target.id || world.policy.allowsDamage(source, box?.owner ?? target.id))
    && (box?.protectedUntil?.() ?? 0) <= world.tick
}

export function canAffect(entity: Pilot, target: CombatTarget) {
  return canDamage(entity.world, entity.id, target)
}

export function areaContact(world: CombatWorld, source: Entity, target: CombatTarget, point: Vec3, radius: number,
  center = strikeOrigin(target), direct = false) {
  if (isDead(target.vitals) || source !== target.id && !canDamage(world, source, target)) return
  const offset = minus(center, point)
  const distance = length(offset)
  if (!direct && (distance > radius || !hasClearPath(world.terrain, point, center))) return
  return { offset, strength: direct ? 1 : 1 - distance / radius }
}

const spheres = new Map<number, RAPIER.Ball>()
export function sphereShape(radius: number) {
  let shape = spheres.get(radius)
  if (!shape) {
    shape = new RAPIER.Ball(radius)
    spheres.set(radius, shape)
  }
  return shape
}

export function sweepTarget(shape: RAPIER.Shape, origin: Vec3, direction: Vec3, target: CombatTarget, distance: number) {
  return sweepTargetContact(shape, origin, direction, target, distance)?.time_of_impact
}

export function sweepTargetContact(shape: RAPIER.Shape, origin: Vec3, direction: Vec3, target: CombatTarget, distance: number) {
  const parts = target.world.entities.get(target.id, hurtbox)?.parts() ?? []
  return sweepHitboxes(shape, origin, direction, targetPosition(target), parts, distance)
}

/** Motion attacks can contact solid bodies and independent damage geometry. */
export function contactCandidates(world: CombatWorld, source: Entity) {
  const { entities } = world
  return entities.query(transform).flatMap(([id, pose]) => {
    if (id === source) return []
    const response = entities.get(id, body)
    const box = entities.get(id, hurtbox)
    const target = box?.target
    if (target && (isDead(target.vitals) || !canDamage(world, source, target))) return []
    const sphere = entities.get(id, contactSphere)
    const pushable = Boolean(response && response.available?.(source) !== false)
    const physical = !pushable ? undefined
      : entities.get(id, contactGeometry)?.() ?? (sphere ? [{ shape: sphereShape(sphere.radius), center: sphere.center ?? still }] : undefined)
    const parts = box?.parts() ?? physical
    return parts?.length ? [{ id, target, pushable, position: pose.position, parts }] : []
  })
}

export function bodyContacts(world: CombatWorld, source: Entity, shape: RAPIER.Shape, origin: Vec3, direction: Vec3, limit: number,
  struck: readonly Entity[]) {
  const hits: { id: Entity; time: number }[] = []
  const { entities } = world
  for (const [id, pose, response] of entities.query(transform, body)) {
    if (id === source || response.available?.(source) === false) continue
    const ball = entities.get(id, contactSphere)
    const parts = entities.get(id, contactGeometry)?.() ?? (ball ? [{ shape: sphereShape(ball.radius), center: ball.center ?? still }] : undefined)
    if (!parts) continue
    const touching = struck.includes(id)
    const time = sweepHitboxes(shape, origin, direction, pose.position, parts, touching ? 0 : limit)?.time_of_impact
    if (time !== undefined && (time < limit || touching)) hits.push({ id, time })
  }
  return hits
}

/** Whether a swept contact at `point` touched a headshot hitbox of the target. */
export function contactHeadshot(target: CombatTarget, point: Vec3, radius: number) {
  const parts = target.world.entities.get(target.id, hurtbox)?.parts() ?? []
  const position = targetPosition(target)
  return parts.some(part => {
    if (!part.headshot || !(part.shape instanceof RAPIER.Cuboid)) return false
    const center = plus(position, part.center)
    const half = part.shape.halfExtents
    const dx = Math.max(0, Math.abs(point.x - center.x) - half.x)
    const dy = Math.max(0, Math.abs(point.y - center.y) - half.y)
    const dz = Math.max(0, Math.abs(point.z - center.z) - half.z)
    return Math.hypot(dx, dy, dz) <= radius + 0.05
  })
}

export function sweepHitboxes(shape: RAPIER.Shape, origin: Vec3, direction: Vec3, position: Vec3, parts: readonly Hitbox[], distance: number) {
  let nearest: RAPIER.ShapeCastHit | undefined
  const end = plus(origin, scale(direction, distance))
  const padding = shape instanceof RAPIER.Ball ? shape.radius + cut : undefined
  for (const hitbox of parts) {
    const center = plus(position, hitbox.center)
    if (padding !== undefined && !overlapsSweep(origin, end, padding, center, hitbox.shape)) continue
    const hit = shape.castShape(origin, upright, direction, hitbox.shape, center, upright, still, 0, distance, true)
    if (hit && hit.time_of_impact < (nearest?.time_of_impact ?? Infinity)) nearest = hit
  }
  if (nearest && nearest.time_of_impact <= distance) return nearest
  return undefined
}

/** Point on the first hitbox overlapping a stationary sphere. */
export function ballOverlapPoint(shape: RAPIER.Ball, origin: Vec3, position: Vec3, parts: readonly Hitbox[]) {
  for (const part of parts) {
    const center = plus(position, part.center)
    if (!overlapsSweep(origin, origin, shape.radius + cut, center, part.shape)) continue
    const contact = shape.contactShape(origin, upright, part.shape, center, upright, 0)
    if (contact && contact.distance <= 0) return contact.point2
  }
  return undefined
}

// Reject separated bounds before crossing into Rapier. Unknown shapes always get the exact test.
function overlapsSweep(start: Vec3, end: Vec3, radius: number, center: Vec3, shape: RAPIER.Shape) {
  if (shape instanceof RAPIER.Ball) radius += shape.radius
  else if (!(shape instanceof RAPIER.Cuboid)) return true
  const half = shape instanceof RAPIER.Cuboid ? shape.halfExtents : still
  return Math.min(start.x, end.x) <= center.x + half.x + radius && Math.max(start.x, end.x) >= center.x - half.x - radius
    && Math.min(start.y, end.y) <= center.y + half.y + radius && Math.max(start.y, end.y) >= center.y - half.y - radius
    && Math.min(start.z, end.z) <= center.z + half.z + radius && Math.max(start.z, end.z) >= center.z - half.z - radius
}

export function targetsIn(world: CombatWorld, except?: Entity): CombatTarget[] {
  return world.entities.values(hurtbox).flatMap(({ target }) => target.id === except ? [] : [target])
}

export function combatTargets(entity: Pilot) {
  return targetsIn(entity.world, entity.id)
}

function castHitboxes(ray: RAPIER.Ray, position: Vec3, parts: readonly Hitbox[], limit: number) {
  let distance = limit
  let headshot = false
  const end = Number.isFinite(limit) ? ray.pointAt(limit) : undefined
  for (const part of parts) {
    const center = plus(position, part.center)
    if (end && !overlapsSweep(ray.origin, end, cut, center, part.shape)) continue
    const impact = part.shape.castRay(ray, center, upright, distance, true)
    if (impact < 0 || impact >= distance) continue
    distance = impact
    headshot = Boolean(part.headshot)
  }
  if (distance < limit) return { distance, headshot }
  return undefined
}

export function castPlayer(entity: Pilot, ray: RAPIER.Ray, { position, height }: CombatPose, limit: number) {
  return castHitboxes(ray, position, motorHitboxes(entity, { position, height }), limit)
}

export function traceShot(entity: Pilot, origin: Vec3, direction: Vec3, range: number, targets: Iterable<CombatTarget>, options?: { ignore?: string; rewind?: boolean }): Trace {
  const ray = new RAPIER.Ray(origin, direction)
  const wall = stageRay(entity.world.terrain, ray, range)
  let distance = wall?.timeOfImpact ?? range
  let hit: CombatTarget | undefined
  let headshot = false
  for (const target of targets) {
    if (isDead(target.vitals) || target.id === options?.ignore) continue
    const pose = options?.rewind && target.kind === 'pilot' ? entity.world.policy.rewind(entity.id, target) : undefined
    const impact = castHitboxes(ray, pose?.position ?? entity.world.entities.get(target.id, transform)!.position, entity.world.entities.get(target.id, hurtbox)?.parts(pose) ?? [], distance)
    if (!impact) continue
    distance = impact.distance
    headshot = impact.headshot
    hit = target
  }
  return { target: hit, headshot, surface: Boolean(wall && !hit), point: ray.pointAt(distance) }
}

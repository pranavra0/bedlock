import { cut, stageRay, upright, hasClearPath } from '../physics/stage'
import { isDead, type Vitals } from './rules'
import { type Vec3, vec, plus, minus, scale, length } from '../movement/math'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot } from './combatant'
import { body, contactGeometry, contactSphere, health, hurtbox, transform } from './components'
import type { CombatWorld } from './world'
import type { Entity } from '../ecs/world'
import { impulseBody } from './spatial'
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
const mechBody = new RAPIER.Cuboid(2.05, 3.15, 1.65)

function pilotHitboxes(height: number, standingHeight: number): Hitbox[] {
  return [height < standingHeight ? crouchingBody : standingBody,
    { shape: head, center: vec(0, height - 0.2), headshot: true }]
}

export function motorHitboxes(target: Pilot, pose?: CombatPose): readonly Hitbox[] {
  const { height } = pose ?? target.movement
  if (target.role === 'mech') return [{ shape: mechBody, center: vec(0, height / 2) }]
  return pilotHitboxes(height, target.movement.tuning.standingHeight)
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
  return environmental || (source === target.id || world.policy.allowsDamage(source, target.id))
    && (world.entities.get(target.id, hurtbox)?.protectedUntil?.() ?? 0) <= world.tick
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

export function abilityImpulse(target: CombatTarget, push: Vec3, strong = false) {
  impulseBody(target.world, target.id, push, strong)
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

function sweepHitboxes(shape: RAPIER.Shape, origin: Vec3, direction: Vec3, position: Vec3, parts: readonly Hitbox[], distance: number) {
  let nearest: RAPIER.ShapeCastHit | undefined
  const end = plus(origin, scale(direction, distance))
  const padding = shape instanceof RAPIER.Ball ? shape.radius + cut : undefined
  for (const hitbox of parts) {
    const center = plus(position, hitbox.center)
    if (padding !== undefined && hitbox.shape instanceof RAPIER.Cuboid
      && !overlapsBallSweep(origin, end, padding, center, hitbox.shape.halfExtents)) continue
    const hit = shape.castShape(origin, upright, direction, hitbox.shape, center, upright, still, 0, distance, true)
    if (hit && hit.time_of_impact < (nearest?.time_of_impact ?? Infinity)) nearest = hit
  }
  if (nearest && nearest.time_of_impact <= distance) return nearest
}

function overlapsBallSweep(start: Vec3, end: Vec3, radius: number, center: Vec3, half: Vec3) {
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
  for (const part of parts) {
    const impact = part.shape.castRay(ray, plus(position, part.center), upright, distance, true)
    if (impact < 0 || impact >= distance) continue
    distance = impact
    headshot = Boolean(part.headshot)
  }
  if (distance < limit) return { distance, headshot }
}

export function castPlayer(entity: Pilot, ray: RAPIER.Ray, { position, height }: CombatPose, limit: number) {
  return castHitboxes(ray, position, pilotHitboxes(height, entity.movement.tuning.standingHeight), limit)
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

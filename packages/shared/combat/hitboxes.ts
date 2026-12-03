import { cut, stageRay, upright, hasClearPath } from '../physics/stage'
import { isDead, type Vitals, clamp } from './rules'
import { type Vec3, vec, plus, minus, scale, length } from '../movement/math'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot, chestPoint } from './combatant'
import { receiveImpulse } from './motion'
import { targetHitboxes, dummyStrikeOrigin, pushDummy, type Dummy } from './practice'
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
  readonly kind: 'structure'
  id: string
  position: Vec3
  center: Vec3
  shape: RAPIER.Shape
  vitals: Vitals
}

export type CombatTarget = Pilot | Dummy | StructureTarget

interface Hitbox {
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

function hitboxes(entity: Pilot, target: CombatTarget, pose?: CombatPose): readonly Hitbox[] {
  if (target.kind === 'structure') return [target]
  if (target.kind === 'dummy') return targetHitboxes
  const { height } = pose ?? target.movement
  if (target.role === 'mech') return [{ shape: mechBody, center: vec(0, height / 2) }]
  return pilotHitboxes(height, entity.movement.tuning.standingHeight)
}

export function targetPosition(target: CombatTarget) {
  return target.kind === 'pilot' ? target.movement.position : target.position
}

export function strikeOrigin(target: CombatTarget) {
  if (target.kind === 'pilot') return chestPoint(target)
  if (target.kind === 'dummy') return dummyStrikeOrigin(target)
  return plus(target.position, target.center)
}

export function areaTargetPoint(target: CombatTarget, point: Vec3) {
  if (target.kind !== 'pilot') return strikeOrigin(target)
  const { height, position } = target.movement
  return vec(position.x, clamp(point.y, position.y + height * 0.45, position.y + height * 0.8), position.z)
}

export function canAffect(entity: Pilot, target: CombatTarget) {
  return (target.kind !== 'pilot' || target.state.spawnProtectedUntil <= entity.world.tick)
    && entity.world.policy.allowsDamage(entity.id, target.id)
}

export function areaContact(entity: Pilot, target: CombatTarget, point: Vec3, radius: number,
  center = strikeOrigin(target), direct = false) {
  if (isDead(target.vitals) || target !== entity && !canAffect(entity, target)) return
  const offset = minus(center, point)
  const distance = length(offset)
  if (!direct && (distance > radius || !hasClearPath(entity.world.terrain, point, center))) return
  return { offset, strength: direct ? 1 : 1 - distance / radius }
}

export function abilityImpulse(target: CombatTarget, push: Vec3, strong = false) {
  if (target.kind === 'pilot') receiveImpulse(target, push, strong)
  else if (target.kind === 'dummy') pushDummy(target, push)
}

export function sweepTarget(entity: Pilot, shape: RAPIER.Shape, origin: Vec3, direction: Vec3, target: CombatTarget, distance: number) {
  let nearest = Infinity
  const position = targetPosition(target)
  const end = plus(origin, scale(direction, distance))
  const padding = shape instanceof RAPIER.Ball ? shape.radius + cut : undefined
  for (const hitbox of hitboxes(entity, target)) {
    const center = plus(position, hitbox.center)
    if (padding !== undefined && hitbox.shape instanceof RAPIER.Cuboid
      && !overlapsBallSweep(origin, end, padding, center, hitbox.shape.halfExtents)) continue
    const hit = shape.castShape(origin, upright, direction, hitbox.shape, center, upright, still, 0, distance, true)
    if (hit && hit.time_of_impact < nearest) nearest = hit.time_of_impact
  }
  if (nearest <= distance) return nearest
}

function overlapsBallSweep(start: Vec3, end: Vec3, radius: number, center: Vec3, half: Vec3) {
  return Math.min(start.x, end.x) <= center.x + half.x + radius && Math.max(start.x, end.x) >= center.x - half.x - radius
    && Math.min(start.y, end.y) <= center.y + half.y + radius && Math.max(start.y, end.y) >= center.y - half.y - radius
    && Math.min(start.z, end.z) <= center.z + half.z + radius && Math.max(start.z, end.z) >= center.z - half.z - radius
}

export function combatTargets(entity: Pilot): CombatTarget[] {
  const { dummies, pilots, structures } = entity.world
  return [...dummies.values(), ...[...pilots.values()].filter(peer => peer !== entity), ...structures.values()]
}

export function findCombatTarget({ world, id }: Pilot, target: string) {
  return world.dummies.get(target) ?? (target === id ? undefined : world.pilots.get(target)) ?? world.structures.get(target)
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
    const impact = castHitboxes(ray, pose?.position ?? targetPosition(target), hitboxes(entity, target, pose), distance)
    if (!impact) continue
    distance = impact.distance
    headshot = impact.headshot
    hit = target
  }
  return { target: hit, headshot, surface: Boolean(wall && !hit), point: ray.pointAt(distance) }
}

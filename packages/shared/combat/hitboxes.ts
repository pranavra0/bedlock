import { stageRay, upright } from '../physics/stage'
import { isDead, type Vitals, clamp } from './rules'
import { allowDamage } from '../match/round'
import { isMatch } from '../match/world'
import { rewindPose } from '../match/commands'
import { type Vec3, vec, plus } from '../movement/math'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot, otherPilots } from './combatant'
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
  id: string
  position: Vec3
  center: Vec3
  shape: RAPIER.Shape
  health: Vitals
}

export interface CombatTarget {
  id: string
  position: Vec3
  strikeOrigin: Vec3
  health: Vitals
  dummy?: Dummy
  peer?: Pilot
  height?: number
  mech?: boolean
  structure?: StructureTarget
}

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

function hitboxes(target: CombatTarget, standingHeight: number): readonly Hitbox[] {
  if (target.structure) return [target.structure]
  if (target.height === undefined) return targetHitboxes
  if (target.mech) return [{ shape: mechBody, center: vec(0, target.height / 2) }]
  return pilotHitboxes(target.height, standingHeight)
}

export function areaTargetPoint(target: CombatTarget, point: Vec3) {
  if (!target.peer) return target.strikeOrigin
  const { height, position } = target.peer.movement
  return vec(position.x, clamp(point.y, position.y + height * 0.45, position.y + height * 0.8), position.z)
}

export function canAffect(entity: Pilot, target: CombatTarget) {
  return (!target.peer || target.peer.life.protectedUntil <= entity.world.tick)
    && allowDamage(entity.world, entity.id, target.id)
}

export function abilityImpulse(target: CombatTarget, push: Vec3, strong = false) {
  if (target.peer) receiveImpulse(target.peer, push, strong)
  else if (target.dummy) pushDummy(target.dummy, push)
}

export function sweepTarget(entity: Pilot, shape: RAPIER.Shape, origin: Vec3, direction: Vec3, target: CombatTarget, distance: number) {
  let nearest = Infinity
  for (const hitbox of hitboxes(target, entity.movement.tuning.standingHeight)) {
    const hit = shape.castShape(origin, upright, direction, hitbox.shape, plus(target.position, hitbox.center),
      upright, still, 0, distance, true)
    if (hit && hit.time_of_impact < nearest) nearest = hit.time_of_impact
  }
  if (nearest <= distance) return nearest
}

export function dummyHitbox(dummy: Dummy): CombatTarget {
  return { id: dummy.id, position: dummy.position, strikeOrigin: dummyStrikeOrigin(dummy), health: dummy.health, dummy }
}

function pilotHitbox(peer: Pilot, { position, height }: CombatPose = peer.movement): CombatTarget {
  return { id: peer.id, health: peer.vitals, position, height, mech: peer.role === 'mech',
    strikeOrigin: plus(position, vec(0, height * 0.74)), peer }
}

function structureHitbox(structure: StructureTarget): CombatTarget {
  const { id, position, health, center } = structure
  return { id, position, health, strikeOrigin: plus(position, center), structure }
}

export function combatTargets(entity: Pilot, rewind = false): CombatTarget[] {
  const world = entity.world
  return [
    ...[...world.dummies.values()].map(dummyHitbox),
    ...otherPilots(entity).map(peer => pilotHitbox(peer,
      rewind && isMatch(world) ? rewindPose(world, entity.id, peer) ?? peer.movement : peer.movement)),
    ...[...world.structures.values()].map(structureHitbox),
  ]
}

export function findCombatTarget(entity: Pilot, id: string) {
  const { dummies, pilots, structures } = entity.world
  const dummy = dummies.get(id)
  if (dummy) return dummyHitbox(dummy)
  const peer = pilots.get(id)
  if (peer && peer !== entity) return pilotHitbox(peer)
  const structure = structures.get(id)
  if (structure) return structureHitbox(structure)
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

export function traceShot(entity: Pilot, origin: Vec3, direction: Vec3, range: number, targets: readonly CombatTarget[], ignore?: string): Trace {
  const ray = new RAPIER.Ray(origin, direction)
  const wall = stageRay(entity.world.terrain, ray, range)
  let distance = wall?.timeOfImpact ?? range
  let hit: CombatTarget | undefined
  let headshot = false
  for (const target of targets) {
    if (isDead(target.health) || target.id === ignore) continue
    const impact = castHitboxes(ray, target.position, hitboxes(target, entity.movement.tuning.standingHeight), distance)
    if (!impact) continue
    distance = impact.distance
    headshot = impact.headshot
    hit = target
  }
  return { target: hit, headshot, surface: Boolean(wall && !hit), point: ray.pointAt(distance) }
}

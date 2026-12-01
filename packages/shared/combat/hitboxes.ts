import { isDead } from "./rules"
import { allowDamage } from '../match/round'
import { isMatch } from '../match/world'
import { rewindPose } from '../match/commands'
import { type Vec3, vec, plus } from '../movement/math'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Vitals, clamp } from './rules'
import { type Pilot, otherPilots } from './combatant'
import { receiveImpulse } from './status'
import { upright, targetZones, targetHitboxes, dummyStrikeOrigin, pushDummy, type Dummy } from './targets'
import { still } from './terrain'
import { terrainQueries } from '../physics/stage'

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

const playerBody = new RAPIER.Cuboid(0.29, 0.61, 0.26)

const playerCrouchBody = new RAPIER.Cuboid(0.29, 0.35, 0.26)

const playerHead = new RAPIER.Cuboid(0.205, 0.2, 0.205)

const mechBody = new RAPIER.Cuboid(2.05, 3.15, 1.65)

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
  const sweep = (hitbox: RAPIER.Shape, center: Vec3) => shape.castShape(origin, upright, direction,
    hitbox, plus(target.position, center), upright, still, 0, distance, true)?.time_of_impact ?? Infinity
  const crouched = (target.height ?? entity.movement.tuning.standingHeight) < entity.movement.tuning.standingHeight
  const impact = target.structure ? sweep(target.structure.shape, target.structure.center)
    : target.mech ? sweep(mechBody, vec(0, target.height! / 2, 0))
    : target.height === undefined ? Math.min(...targetZones.map((zone, i) => sweep(targetHitboxes[i], zone.center)))
      : Math.min(sweep(crouched ? playerCrouchBody : playerBody, vec(0, crouched ? 0.41 : 0.75)),
        sweep(playerHead, vec(0, target.height - 0.2)))
  return impact <= distance ? impact : undefined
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

export function castPlayer(entity: Pilot, ray: RAPIER.Ray, { position, height }: CombatPose, limit: number) {
  const crouched = height < entity.movement.tuning.standingHeight
  const body = (crouched ? playerCrouchBody : playerBody)
    .castRay(ray, plus(position, vec(0, crouched ? 0.41 : 0.75)), upright, limit, true)
  const head = playerHead.castRay(ray, plus(position, vec(0, height - 0.2)), upright, limit, true)
  if (head >= 0 && head < limit && (body < 0 || head < body)) return { distance: head, headshot: true }
  if (body >= 0 && body < limit) return { distance: body, headshot: false }
}

export function traceShot(entity: Pilot, origin: Vec3, direction: Vec3, range: number, targets: readonly CombatTarget[], ignore?: string): Trace {
  const ray = new RAPIER.Ray(origin, direction)
  const wall = entity.world.terrain.castRay(ray, range, true, undefined, terrainQueries, entity.movement.physics.collider)
  let distance = wall?.timeOfImpact ?? range
  let hit: CombatTarget | undefined
  let headshot = false
  for (const target of targets) {
    if (isDead(target.health) || target.id === ignore) continue
    if (target.structure) {
      const { shape, center } = target.structure
      const impact = shape.castRay(ray, plus(target.position, center), upright, distance, true)
      if (impact >= 0 && impact < distance) {
        distance = impact
        hit = target
        headshot = false
      }
      continue
    }
    if (target.mech) {
      const impact = mechBody.castRay(ray, plus(target.position, vec(0, target.height! / 2, 0)), upright, distance, true)
      if (impact >= 0 && impact < distance) { distance = impact; hit = target; headshot = false }
      continue
    }
    if (target.height !== undefined) {
      const playerHit = castPlayer(entity, ray, { position: target.position, height: target.height }, distance)
      if (playerHit) {
        distance = playerHit.distance
        headshot = playerHit.headshot
        hit = target
      }
      continue
    }
    for (const [i, zone] of targetZones.entries()) {
      const impact = targetHitboxes[i].castRay(ray, plus(target.position, zone.center), upright, distance, true)
      if (impact >= 0 && impact < distance) {
        distance = impact
        hit = target
        headshot = zone.headshot
      }
    }
  }
  return { target: hit, headshot, surface: Boolean(wall && !hit), point: ray.pointAt(distance) }
}

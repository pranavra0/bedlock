import { aimPose } from "./aim"
import { isDead } from "./rules"
import { projectilesFor } from './world'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot, chestPoint, emitCombat } from './combatant'
import { combatTargets, traceShot, sweepTarget, canAffect, areaTargetPoint, abilityImpulse } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3 } from '../movement/math'
import { cut, visible } from './terrain'
import { upright } from './targets'
import { terrainQueries } from '../physics/stage'
import { applyDamage } from './damage'
import { ticks } from './rules'

const mechCannonShape = new RAPIER.Ball(0.28)

export function mechFire(entity: Pilot, amount: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const targets = combatTargets(entity)
  const aim = aimPose(entity.aim.rig, entity.movement, entity.movement.position, entity.aim.input, entity.aim.recoil)
  const side = unit(vec(-aim.facing.z, 0, aim.facing.x))
  const chest = chestPoint(entity)
  const muzzle = plus(chest, scale(side, 2.5))
  const barrel = minus(muzzle, chest)
  const clearance = traceShot(entity, chest, unit(barrel), length(barrel), targets)
  const blocked = clearance.surface || Boolean(clearance.target)
  const intended = traceShot(entity, aim.origin, aim.direction, 48, targets)
  const delta = minus(intended.point, muzzle)
  const heading = blocked ? unit(barrel)
    : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
  const origin = blocked ? chest : muzzle
  const trace = blocked ? clearance : traceShot(entity, origin, heading, 48, targets)
  let target = trace.target
  let point = trace.point
  let surface = trace.surface
  if (!target) {
    const wall = entity.world.terrain.castShape(origin, upright, heading, mechCannonShape, 0, 48, true,
      undefined, terrainQueries, entity.movement.physics.collider)
    let closest = wall?.time_of_impact ?? 48
    for (const candidate of targets) {
      if (candidate.height === undefined || isDead(candidate.health)) continue
      const impact = sweepTarget(entity, mechCannonShape, origin, heading, candidate, closest)
      if (impact === undefined || impact >= closest) continue
      closest = impact
      target = candidate
    }
    if (target) {
      point = plus(origin, scale(heading, closest))
      surface = false
    } else if (wall) {
      point = plus(origin, scale(heading, closest))
      surface = true
    }
  }
  emitCombat(entity, { type: 'shot', from: origin, to: point, source: entity.id, surface, weapon: 'launcher' })
  if (target && target.height !== undefined) {
    applyDamage(entity, { source: entity.id, target: target.id, point, amount,
      delivery: 'weapon' })
  }
}

export function mechRocket(entity: Pilot, from: Vec3, to: Vec3, duration: number, radius: number, damage: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const offset = minus(to, from)
  const range = length(offset)
  projectilesFor(entity).mech.push({ id: ++entity.weapon.arsenal.projectileSequence, position: from, direction: unit(offset),
    distance: 0, speed: range / duration, range: range * 2.3, radius, damage,
    arc: { from, to, start: entity.world.tick, duration: ticks(duration) } })
}

export function mechSwing(entity: Pilot, direction: Vec3, range: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const from = plus(entity.movement.position, vec(0, entity.movement.height * 0.72))
  emitCombat(entity, { type: 'melee', from, to: plus(from, scale(unit(direction), range)), source: entity.id, heavy: true })
}

export function mechShockwave(entity: Pilot, point: Vec3, radius: number, amount: number) {
  if (entity.role === 'mech' && !isDead(entity.vitals)) mechImpact(entity, point, radius, amount, true)
}

export function mechImpact(entity: Pilot, point: Vec3, radius: number, amount: number, shockwave = false) {
  emitCombat(entity, { type: 'area', point, radius, authoritative: true })
  for (const target of combatTargets(entity)) {
    if (target.height === undefined || isDead(target.health) || !canAffect(entity, target)) continue
    const center = target.mech ? areaTargetPoint(target, point) : target.strikeOrigin
    const distance = length(minus(center, point))
    if (distance >= radius || !visible(entity, point, center)) continue
    const fraction = 1 - distance / radius
    applyDamage(entity, { source: entity.id, target: target.id, point: target.strikeOrigin,
      amount: amount * (shockwave ? 0.55 + fraction * 0.45 : fraction),
      delivery: shockwave ? 'melee' : 'weapon' })
    if (isDead(target.health)) continue
    const away = unit(minus(center, point))
    const push = shockwave ? scale(unit(plus(away, vec(0, 0.42))), 12 * fraction) : scale(away, 7)
    abilityImpulse(target, push, shockwave && fraction > 0.25)
  }
}

export function mechTelegraph(entity: Pilot, point: Vec3, radius: number) {
  emitCombat(entity, { type: 'telegraph', source: entity.id, from: point, attack: 'heavy' })
  emitCombat(entity, { type: 'area', point, radius })
}

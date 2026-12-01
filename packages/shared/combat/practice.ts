import { clamp, isDead, combatTuning as t, ticks, createVitals, resetVitals, type Vitals } from './rules'
import { projectilesFor, type CombatWorld } from './world'
import { type Pilot, clearAbilityEffects, respawn, chestPoint, emitCombat } from './combatant'
import { canParry, parrySuccess } from './weapons'
import { swordTuning } from '../../content/weapons/pilot'
import { type Ability, isAbilitySlot } from '../../content/abilities/pilot'
import { freshCastStats, type EasyCastTarget, type KnockdownMark } from './abilities'
import { dot, minus, length, plus, scale, unit, flat, vec, type Vec3 } from '../movement/math'
import { distanceToTerrain, hasClearPath, cut, terrainQueries, upright } from '../physics/stage'
import { parryTuning } from './recovery'
import { receiveImpulse } from './motion'
import { applyDamage } from './damage'
import RAPIER from '@dimforge/rapier3d-compat'
import { traceShot, castPlayer } from './hitboxes'
import { TICK } from '../movement/tuning'

export function setPracticeAbility(entity: Pilot, slot: number, ability: Ability | null) {
  if (!isAbilitySlot(slot)) return
  const previous = ability && entity.abilities.slots.indexOf(ability)
  if (typeof previous === 'number' && previous >= 0) entity.abilities.slots[previous] = entity.abilities.slots[slot]
  entity.abilities.slots[slot] = ability
}

export function resetRange(entity: Pilot) {
  entity.life.kills = entity.life.deaths = entity.weapon.shots = 0
  for (const target of entity.world.dummies.values()) resetDummy(target, entity.world.tick)
  projectilesFor(entity).launcher = []
  clearAbilityEffects(entity, true)
  entity.abilities.readyAt = {}
  entity.abilities.stats = freshCastStats()
  respawn(entity)
}

export function practiceEasyCastTargets(entity: Pilot): EasyCastTarget[] {
  return [...entity.world.dummies.values()].filter(target => !isDead(target.vitals))
    .map(target => ({ id: target.id, point: dummyStrikeOrigin(target),
      availableAt: Math.max(target.knockedDownUntil, (target.mark?.at ?? -1) + 1) }))
}

export function stepPracticeTargets(world: CombatWorld) {
  for (const target of world.dummies.values()) {
    if (isDead(target.vitals) && world.tick >= target.vitals.respawnAt) resetDummy(target, world.tick)
    stepDummy(target, world.tick, world.terrain)
  }
}

export function enemyCombat(entity: Pilot, target: Dummy) {
  const now = entity.world.tick
  const chest = chestPoint(entity)
  const origin = dummyStrikeOrigin(target)
  const delta = minus(chest, origin)
  const rifle = dummyBehavior(target) === 'drone'
  if (!target.strikeAt) {
    const reach = rifle ? t.droneRange : swordTuning.heavyReach + 2
    const readyAt = rifle ? target.readyAt : Math.max(target.readyAt, target.knockedDownUntil)
    if (now < readyAt || length(delta) > reach
      || !hasClearPath(entity.world.terrain, origin, chest)) return
    target.strikeAt = now + ticks(rifle ? t.droneWindup : swordTuning.heavyWindup)
    if (rifle) {
      target.aimPoint = plus(chest, scale(entity.movement.velocity, 0.12))
      emitCombat(entity, { type: 'telegraph', source: target.id, from: origin, attack: 'rifle' })
    }
    return
  }
  if (now < target.strikeAt) {
    if (!rifle && now === target.strikeAt - ticks(swordTuning.heavyWindup) + ticks(swordTuning.heavyCue)) {
      emitCombat(entity, { type: 'telegraph', source: target.id, from: origin, attack: 'heavy' })
    }
    return
  }
  if (!rifle) {
    sparringLunge(entity, target, chest, delta)
    return
  }
  const aim = target.aimPoint
  cancelStrike(target)
  target.readyAt = now + ticks(t.droneCooldown)
  if (aim) enemyShot(entity, target, aim)
}

function sparringLunge(entity: Pilot, target: Dummy, chest: Vec3, delta: Vec3) {
  const { terrain, tick } = entity.world
  const age = tick - target.strikeAt
  const finish = () => {
    cancelStrike(target)
    target.readyAt = tick + ticks(t.dummyCooldown)
  }
  if (age >= ticks(swordTuning.heavyActive) || tick < target.knockedDownUntil) {
    finish()
    return
  }
  if (!target.lunge) {
    const heading = unit(flat(delta))
    const pitch = clamp(Math.atan2(delta.y, length(flat(delta))), -0.35, 0.35)
    target.lunge = plus(scale(heading, Math.cos(pitch)), vec(0, Math.sin(pitch)))
  }
  const direction = target.lunge
  const forward = unit(flat(direction))
  if (age < swordTuning.heavyLungeTicks && length(forward) > cut) {
    const travel = Math.min(swordTuning.heavyLunge, Math.max(0, dot(flat(delta), forward) - 0.75))
    if (travel > cut) slideDummy(target, terrain, forward, travel)
  }
  const origin = dummyStrikeOrigin(target)
  if (age === 0) {
    const reach = distanceToTerrain(terrain, origin, direction, swordTuning.heavyReach)
    emitCombat(entity, { type: 'melee', from: origin, to: plus(origin, scale(direction, reach)), heavy: true, source: target.id })
  }
  const offset = minus(chest, origin)
  if (entity.life.protectedUntil > tick || length(offset) > swordTuning.heavyReach
    || dot(direction, unit(offset)) < Math.cos(swordTuning.halfArc) || !hasClearPath(terrain, origin, chest)) return
  finish()
  if (canParry(entity)) {
    parrySuccess(entity)
    target.readyAt = tick + ticks(parryTuning.attackerLockout)
    const away = unit(plus(unit(flat(minus(origin, chest))), vec(0, 0.23)))
    pushDummy(target, scale(away, parryTuning.heavyShove))
    emitCombat(entity, { type: 'parry', point: chest, source: entity.id, attacker: target.id, heavy: true, direction: away })
    return
  }
  applyDamage(entity, { source: target.id, target: entity.id, amount: swordTuning.heavyDamage,
    delivery: 'melee', heavy: true, point: chest })
  if (!isDead(entity.vitals)) receiveImpulse(entity, scale(unit(plus(direction, vec(0, 0.42))), swordTuning.heavyPush), true)
}

function enemyShot(entity: Pilot, target: Dummy, aim: Vec3) {
  const from = dummyStrikeOrigin(target)
  const dir = unit(minus(aim, from))
  if (length(dir) < cut) return
  const ray = new RAPIER.Ray(from, dir)
  const max = t.droneRange + 2
  const trace = traceShot(entity, from, dir, max, entity.world.dummies.values(), { ignore: target.id })
  let distance = length(minus(trace.point, from))
  const playerHit = castPlayer(entity, ray, entity.movement, distance)
  if (playerHit) distance = playerHit.distance
  const point = ray.pointAt(distance)
  emitCombat(entity, { type: 'shot', from, to: point, source: target.id, surface: !playerHit && trace.surface, weapon: 'rifle' })
  const victim = playerHit ? entity.id : trace.target?.id
  const headshot = playerHit ? playerHit.headshot : trace.headshot
  if (victim) applyDamage(entity, { source: target.id, target: victim, delivery: 'weapon',
    amount: t.droneDamage * (headshot ? t.headshotMultiplier : 1), headshot, point })
}

export function cancelStrike(target: Dummy) {
  target.strikeAt = 0
  target.aimPoint = target.lunge = undefined
}

export interface TargetDefinition {
  id: string
  position: Vec3
  behavior?: 'static' | 'sparring' | 'drone'
  patrol?: { offset: Vec3; period: number; phase?: number; airborne?: boolean }
}

export const targetZones = [
  { headshot: false, center: vec(0, 0.72), size: vec(0.72, 1.2, 0.48) },
  { headshot: true, center: vec(0, 1.54), size: vec(0.42, 0.42, 0.42) },
]

export const targetHitboxes = targetZones.map(({ center, headshot, size }) => ({
  center, headshot, shape: new RAPIER.Cuboid(size.x / 2, size.y / 2, size.z / 2),
}))
const bumper = new RAPIER.Ball(0.36)

export interface Dummy {
  readonly kind: 'dummy'
  readonly id: string
  readonly definition: TargetDefinition
  readonly vitals: Vitals
  position: Vec3
  previous: Vec3
  velocity: Vec3
  strikeAt: number
  readyAt: number
  aimPoint?: Vec3
  lunge?: Vec3
  knockedDownUntil: number
  mark?: KnockdownMark
  knocked: boolean
  practiceBehavior?: TargetDefinition['behavior']
}

export function createDummy(definition: TargetDefinition): Dummy {
  return {
    kind: 'dummy', id: definition.id, definition, vitals: createVitals(), position: definition.position,
    previous: definition.position, velocity: vec(), strikeAt: 0, readyAt: 0, knockedDownUntil: 0, knocked: false,
  }
}

export function dummyBehavior(dummy: Dummy) { return dummy.practiceBehavior ?? dummy.definition.behavior ?? 'static' }

export function dummyStrikeOrigin(dummy: Dummy) { return plus(dummy.position, vec(0, 1.05)) }

export function resetDummy(dummy: Dummy, now: number) {
  resetVitals(dummy.vitals)
  dummy.position = dummy.previous = dummy.definition.position
  dummy.velocity = vec()
  cancelStrike(dummy)
  dummy.readyAt = now + 45
  dummy.knockedDownUntil = 0
  dummy.mark = undefined
  dummy.knocked = false
}

export function pushDummy(dummy: Dummy, velocity: Vec3) {
  dummy.velocity = plus(dummy.velocity, velocity)
  dummy.knocked = true
}

export function stepDummy(dummy: Dummy, now: number, world: RAPIER.World) {
  dummy.previous = dummy.position
  if (isDead(dummy.vitals)) return
  const patrol = dummy.definition.patrol
  const wave = patrol ? Math.sin(2 * Math.PI * (now * TICK / patrol.period + (patrol.phase ?? 0))) : 0
  const goal = patrol ? plus(dummy.definition.position, scale(patrol.offset, wave)) : dummy.definition.position
  if (patrol?.airborne && !dummy.knocked && dummy.knockedDownUntil <= now) {
    dummy.position = goal
    dummy.velocity = scale(minus(goal, dummy.previous), 1 / TICK)
    return
  }
  const toward = minus(goal, dummy.position)
  const knockedDown = now < dummy.knockedDownUntil
  const walking = !knockedDown && !dummy.knocked && !dummy.lunge && (patrol || length(toward) > 0.04)
  if (!walking && !dummy.knocked && !knockedDown) return
  if (walking) {
    const stride = unit(vec(toward.x, 0, toward.z))
    const limit = (patrol ? Math.max(2.5, 2 * Math.PI * length(patrol.offset) / patrol.period) : 2)
    const pace = Math.min(limit, Math.hypot(toward.x, toward.z) / TICK)
    dummy.velocity = scale(stride, pace)
  }
  const horizontal = vec(dummy.velocity.x * TICK, 0, dummy.velocity.z * TICK)
  const travel = length(horizontal)
  if (travel > 0) {
    if (slideDummy(dummy, world, unit(horizontal), travel)) dummy.velocity = vec(0, dummy.velocity.y, 0)
  }
  const fall = vec(0, -1)
  const cutoff = Math.max(0, -dummy.velocity.y * TICK) + 0.17
  const floor = world.castRay(new RAPIER.Ray(plus(dummy.position, vec(0, 0.16)), fall), cutoff,
    true, undefined, terrainQueries)
  if (dummy.velocity.y <= 0 && floor) {
    dummy.position = plus(dummy.position, vec(0, 0.16 - floor.timeOfImpact))
    dummy.velocity.y = 0
    if (dummy.knocked || knockedDown) {
      dummy.velocity = scale(dummy.velocity, 0.88)
      if (length(dummy.velocity) < 0.35) dummy.knocked = false
    }
  } else {
    dummy.knocked = true
    dummy.velocity.y -= 24 * TICK
    const vertical = vec(0, Math.sign(dummy.velocity.y))
    const rise = Math.abs(dummy.velocity.y * TICK)
    if (rise > 0) {
      const hit = world.castShape(plus(dummy.position, vec(0, 0.38)), upright, vertical, bumper,
        0.012, rise, false, undefined, terrainQueries)
      dummy.position = plus(dummy.position, scale(vertical, hit ? hit.time_of_impact : rise))
      if (hit) dummy.velocity.y = 0
    }
  }
  if (dummy.position.y < -10) resetDummy(dummy, now)
}

function slideDummy(dummy: Dummy, world: RAPIER.World, direction: Vec3, travel: number) {
  const hit = world.castShape(plus(dummy.position, vec(0, 0.56)), upright, direction, bumper,
    0.015, travel, false, undefined, terrainQueries)
  dummy.position = plus(dummy.position, scale(direction, hit ? hit.time_of_impact : travel))
  return hit
}

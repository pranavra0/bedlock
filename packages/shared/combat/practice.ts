import { isDead, combatTuning as t, ticks, createVitals, resetVitals, type Vitals } from './rules'
import { projectilesFor, type CombatWorld } from './world'
import { type Pilot, clearAbilityEffects, respawn, chestPoint, emitCombat } from './combatant'
import { canParry, parrySuccess } from './weapons'
import { type Ability, isAbilitySlot } from '../../content/abilities/pilot'
import { freshCastStats, type EasyCastTarget, type KnockdownMark } from './abilities'
import { minus, length, plus, scale, unit, flat, vec, type Vec3 } from '../movement/math'
import { hasClearPath, cut, terrainQueries, upright } from '../physics/stage'
import { parryTuning } from './recovery'
import { applyDamage } from './damage'
import RAPIER from '@dimforge/rapier3d-compat'
import { traceShot, castPlayer, dummyHitbox } from './hitboxes'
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
  return [...entity.world.dummies.values()].filter(target => !isDead(target.health))
    .map(target => ({ id: target.id, point: dummyStrikeOrigin(target),
      availableAt: Math.max(target.knockedDownUntil, (target.mark?.at ?? -1) + 1) }))
}

export function stepPracticeTargets(world: CombatWorld) {
  for (const target of world.dummies.values()) {
    if (isDead(target.health) && world.tick >= target.health.respawnAt) resetDummy(target, world.tick)
    stepDummy(target, world.tick, world.terrain)
  }
}

export function enemyCombat(entity: Pilot, target: Dummy) {
  const chest = chestPoint(entity)
  const origin = dummyStrikeOrigin(target)
  const delta = minus(chest, origin)
  const distance = length(delta)
  const rifle = dummyBehavior(target) === 'drone'
  const inReach = distance <= (rifle ? t.droneRange : t.meleeRange) && hasClearPath(entity.world.terrain, origin, chest)
  if (!target.strikeAt) {
    if (entity.world.tick < target.readyAt || !inReach) return
    target.strikeAt = entity.world.tick + ticks(rifle ? t.droneWindup : t.dummyWindup)
    target.aimPoint = rifle ? plus(chest, scale(entity.movement.velocity, 0.12)) : undefined
    emitCombat(entity, { type: 'telegraph', source: target.id, from: origin, attack: rifle ? 'rifle' : 'melee' })
    return
  }
  if (entity.world.tick < target.strikeAt) return
  const aim = target.aimPoint
  cancelStrike(target)
  target.readyAt = entity.world.tick + ticks(rifle ? t.droneCooldown : t.dummyCooldown)
  if (rifle && aim) {
    enemyShot(entity, target, aim)
  } else if (inReach) {
    emitCombat(entity, { type: 'melee', from: origin, to: chest, heavy: false, source: target.id })
    if (canParry(entity, origin)) {
      parrySuccess(entity)
      const direction = unit(plus(flat(minus(origin, chest)), vec(0, 1)))
      pushDummy(target, scale(direction, parryTuning.lightLaunch))
      emitCombat(entity, { type: 'parry', point: chest, source: entity.id, attacker: target.id, heavy: false, direction })
      return
    }
    applyDamage(entity, { source: target.id, target: entity.id, amount: t.dummyDamage,
      delivery: 'melee', point: chest })
  }
}

function enemyShot(entity: Pilot, target: Dummy, aim: Vec3) {
  const from = dummyStrikeOrigin(target)
  const dir = unit(minus(aim, from))
  if (length(dir) < cut) return
  const ray = new RAPIER.Ray(from, dir)
  const max = t.droneRange + 2
  const trace = traceShot(entity, from, dir, max, [...entity.world.dummies.values()].map(dummyHitbox), target.id)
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
  target.aimPoint = undefined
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
  readonly id: string
  readonly definition: TargetDefinition
  readonly health: Vitals
  position: Vec3
  previous: Vec3
  velocity: Vec3
  strikeAt: number
  readyAt: number
  aimPoint?: Vec3
  knockedDownUntil: number
  mark?: KnockdownMark
  knocked: boolean
  practiceBehavior?: TargetDefinition['behavior']
}

export function createDummy(definition: TargetDefinition): Dummy {
  return {
    id: definition.id, definition, health: createVitals(), position: definition.position,
    previous: definition.position, velocity: vec(), strikeAt: 0, readyAt: 0, knockedDownUntil: 0, knocked: false,
  }
}

export function dummyBehavior(dummy: Dummy) { return dummy.practiceBehavior ?? dummy.definition.behavior ?? 'static' }

export function dummyStrikeOrigin(dummy: Dummy) { return plus(dummy.position, vec(0, 1.05)) }

export function resetDummy(dummy: Dummy, now: number) {
  resetVitals(dummy.health)
  dummy.position = dummy.previous = dummy.definition.position
  dummy.velocity = vec()
  dummy.strikeAt = 0
  dummy.readyAt = now + 45
  dummy.aimPoint = undefined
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
  if (isDead(dummy.health)) return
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
  const walking = !knockedDown && !dummy.knocked && (patrol || length(toward) > 0.04)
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
    const direction = unit(horizontal)
    const hit = world.castShape(plus(dummy.position, vec(0, 0.56)), upright, direction, bumper,
      0.015, travel, false, undefined, terrainQueries)
    dummy.position = plus(dummy.position, scale(direction, hit ? hit.time_of_impact : travel))
    if (hit) dummy.velocity = vec(0, dummy.velocity.y, 0)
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

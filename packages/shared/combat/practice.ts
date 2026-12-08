import { chestPoint } from './aim'
import { applyPilotBuild, type PilotBuild } from './modifications'
import { emitCombat } from './events'
import { freshFractures, syncFractures } from './fracture'
import { clamp, isDead, combatTuning as t, ticks } from './rules'
import { type Pilot, clearAbilityEffects, respawn } from './combatant'
import { canParry, deflectMelee } from './weapons'
import { swordTuning } from '../../content/weapons/pilot'
import type { EquipmentId } from '../../content/combat/equipment'
import { enqueueCard, weaponCard } from './pilot'
import { freshCastStats, type EasyCastTarget } from './abilities'
import { dot, minus, length, plus, scale, unit, flat, vec, type Vec3 } from '../movement/math'
import { distanceToTerrain, hasClearPath, cut } from '../physics/stage'
import { impulseBody } from './spatial'
import { applyDamage } from './damage'
import RAPIER from '@dimforge/rapier3d-compat'
import { traceShot, castPlayer } from './hitboxes'
import { downUntil, markOf } from './effects'
import { destroyOwned, grappleControl, practiceMotor } from './components'
import { cancelStrike, dummyBehavior, dummyStrikeOrigin, resetDummy, slideDummy, type Dummy } from './practice-targets'
import type { CombatWorld } from './world'

export function setPracticeCards(entity: Pilot, choices: readonly (EquipmentId | undefined)[]) {
  const arsenal = entity.weaponControl.arsenal
  arsenal.cards = []
  arsenal.selected = 0
  entity.weaponControl.fireBufferedUntil = 0
  for (const choice of choices) {
    if (choice) enqueueCard(arsenal, weaponCard(choice))
  }
  arsenal.selected = arsenal.cards[0]?.id ?? 0
}

export function setPracticeBuild(entity: Pilot, build: PilotBuild) {
  entity.build = build
  applyPilotBuild(entity)
}

export function refillPracticeVitals(entity: Pilot) {
  if (isDead(entity.vitals)) return
  entity.vitals.value = entity.vitals.max
  const { rocket, tuning } = entity.movement
  rocket.fuel = tuning.rocket.capacity
  rocket.depleted = false
  rocket.refuelIn = 0
}

export function setPracticeGrappleCooldown(world: CombatWorld, enabled: boolean) {
  world.grappleCooldown = enabled
  if (enabled) return
  for (const grapple of world.entities.values(grappleControl)) grapple.readyAt = 0

}

export function resetRange(entity: Pilot, choices: readonly (EquipmentId | undefined)[] = entity.weaponControl.arsenal.cards.map(card => card.equipment)) {
  syncFractures(entity.world, freshFractures())
  entity.life.kills = entity.life.deaths = entity.weaponControl.shots = 0
  for (const target of entity.world.entities.values(practiceMotor)) resetDummy(target, entity.world.tick)
  destroyOwned(entity.world.entities, entity.id)
  clearAbilityEffects(entity)
  setPracticeCards(entity, choices)
  entity.abilities.stats = freshCastStats()
  respawn(entity)
}

export function practiceEasyCastTargets(entity: Pilot): EasyCastTarget[] {
  return [...entity.world.entities.values(practiceMotor)].filter(target => !isDead(target.vitals))
    .map(target => ({ id: target.id, point: dummyStrikeOrigin(target),
      availableAt: Math.max(downUntil(target), (markOf(target)?.at ?? -1) + 1) }))
}

export function enemyCombat(entity: Pilot, target: Dummy) {
  const now = entity.world.tick
  const chest = chestPoint(entity.movement)
  const origin = dummyStrikeOrigin(target)
  const delta = minus(chest, origin)
  const rifle = dummyBehavior(target) === 'drone'
  if (!target.strikeAt) {
    const reach = rifle ? t.droneRange : swordTuning.heavyReach + 2
    const readyAt = rifle ? target.readyAt : Math.max(target.readyAt, downUntil(target))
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
  if (age >= ticks(swordTuning.heavyActive) || tick < downUntil(target)) {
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
  if (entity.life.spawnProtectedUntil > tick || length(offset) > swordTuning.heavyReach
    || dot(direction, unit(offset)) < Math.cos(swordTuning.halfArc) || !hasClearPath(terrain, origin, chest)) return
  finish()
  if (canParry(entity)) {
    deflectMelee(target, entity, origin, chest, true)
    return
  }
  applyDamage(entity.world, { source: target.id, target: entity.id, amount: swordTuning.heavyDamage,
    delivery: 'melee', heavy: true, point: chest })
  if (!isDead(entity.vitals)) impulseBody(entity.world, entity.id, {
    vector: scale(unit(plus(direction, vec(0, 0.42))), swordTuning.heavyPush),
    strong: true, cause: { kind: 'actor', source: target.id },
  })
}

function enemyShot(entity: Pilot, target: Dummy, aim: Vec3) {
  const from = dummyStrikeOrigin(target)
  const dir = unit(minus(aim, from))
  if (length(dir) < cut) return
  const ray = new RAPIER.Ray(from, dir)
  const max = t.droneRange + 2
  const trace = traceShot(entity, from, dir, max, entity.world.entities.values(practiceMotor), { ignore: target.id })
  let distance = length(minus(trace.point, from))
  const playerHit = castPlayer(entity, ray, entity.movement, distance)
  if (playerHit) distance = playerHit.distance
  const point = ray.pointAt(distance)
  emitCombat(entity, { type: 'shot', from, to: point, source: target.id, surface: !playerHit && trace.surface, weapon: 'rifle' })
  const victim = playerHit ? entity.id : trace.target?.id
  const headshot = playerHit ? playerHit.headshot : trace.headshot
  if (victim) applyDamage(entity.world, { source: target.id, target: victim, delivery: 'weapon',
    amount: t.droneDamage * (headshot ? t.headshotMultiplier : 1), headshot, point })
}

import { type Pilot, clearAbilityEffects, respawn, chestPoint, emitCombat } from './combatant'
import type { SecondaryWeapon } from '../../content/weapons/pilot'
import { setSecondary, canParry, parrySuccess } from './weapons'
import { type Ability, isAbilitySlot } from '../../content/abilities/pilot'
import { freshCastStats, type EasyCastTarget } from './abilities'
import { TargetDummy } from './targets'
import { minus, length, plus, scale, unit, flat, vec, type Vec3 } from '../movement/math'
import { combatTuning as t, ticks } from './rules'
import { visible, cut } from './terrain'
import { parryTuning } from './recovery'
import { applyDamage } from './damage'
import RAPIER from '@dimforge/rapier3d-compat'
import { traceShot, castPlayer } from './hitboxes'

export function setPracticeSecondary(entity: Pilot, weapon?: SecondaryWeapon) {
  if (entity.practice) setSecondary(entity, weapon)
}

export function setPracticeAbility(entity: Pilot, slot: number, ability: Ability | null) {
  if (!entity.practice || !isAbilitySlot(slot)) return
  const previous = ability && entity.abilities.slots.indexOf(ability)
  if (typeof previous === 'number' && previous >= 0) entity.abilities.slots[previous] = entity.abilities.slots[slot]
  entity.abilities.slots[slot] = ability
}

export function resetRange(entity: Pilot) {
  if (!entity.practice) return
  entity.life.kills = entity.life.deaths = entity.weapon.shots = 0
  for (const target of entity.world.dummies) target.reset(entity.world.tick)
  entity.weapon.arsenal.projectiles = []
  clearAbilityEffects(entity, true)
  entity.abilities.readyAt = {}
  entity.abilities.stats = freshCastStats()
  respawn(entity)
}

export function practiceEasyCastTargets(entity: Pilot): EasyCastTarget[] {
  return entity.world.dummies.filter(target => !target.health.dead)
    .map(target => ({ id: target.id, point: target.strikeOrigin,
      availableAt: Math.max(target.knockedDownUntil, (target.mark?.at ?? -1) + 1) }))
}

export function enemyCombat(entity: Pilot, target: TargetDummy) {
  const chest = chestPoint(entity)
  const origin = target.strikeOrigin
  const delta = minus(chest, origin)
  const distance = length(delta)
  const rifle = target.behavior === 'drone'
  const inReach = distance <= (rifle ? t.droneRange : t.meleeRange) && visible(entity, origin, chest)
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
      target.knockback(scale(direction, parryTuning.lightLaunch))
      emitCombat(entity, { type: 'parry', point: chest, source: entity.id, attacker: target.id, heavy: false, direction })
      return
    }
    applyDamage(entity, { source: target.id, target: entity.id, amount: t.dummyDamage, damageType: 'true',
      delivery: 'melee', point: chest })
  }
}

function enemyShot(entity: Pilot, target: TargetDummy, aim: Vec3) {
  const from = target.strikeOrigin
  const dir = unit(minus(aim, from))
  if (length(dir) < cut) return
  const ray = new RAPIER.Ray(from, dir)
  const max = t.droneRange + 2
  const trace = traceShot(entity, from, dir, max, entity.world.dummies, target.id)
  let distance = length(minus(trace.point, from))
  const playerHit = castPlayer(entity, ray, entity.movement, distance)
  if (playerHit) distance = playerHit.distance
  const point = ray.pointAt(distance)
  emitCombat(entity, { type: 'shot', from, to: point, source: target.id, surface: !playerHit && trace.surface, weapon: 'rifle' })
  const victim = playerHit ? entity.id : trace.target?.id
  const headshot = playerHit ? playerHit.headshot : trace.headshot
  if (victim) applyDamage(entity, { source: target.id, target: victim, damageType: 'ballistic', delivery: 'weapon',
    amount: t.droneDamage * (headshot ? t.headshotMultiplier : 1), headshot, point })
}

export function cancelStrike(target: TargetDummy) {
  target.strikeAt = 0
  target.aimPoint = undefined
}

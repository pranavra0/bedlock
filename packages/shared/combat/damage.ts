import { damageVitals, isDead, type Damage, ticks } from './rules'
import { type Pilot, emitCombat, clearBufferedInput, clearAbilityEffects } from './combatant'
import { findCombatTarget, strikeOrigin } from './hitboxes'
import { cancelStrike } from './practice'

export function environmentDamage(entity: Pilot, source: string, amount: number) {
  applyDamage(entity, { source, target: entity.id, amount, delivery: 'environment' })
}

export function applyDamage(entity: Pilot, damage: Damage) {
  const { policy, tick } = entity.world
  const self = damage.target === entity.id
  const target = self ? entity : findCombatTarget(entity, damage.target)
  if (!target || isDead(target.vitals) || !self && !policy.allowsDamage(damage.source, damage.target)) return
  if (target.kind === 'pilot' && damage.delivery !== 'environment' && target.state.spawnProtectedUntil > tick) return
  const credited = !self && damage.source === entity.id
  const point = damage.point ?? strikeOrigin(target)
  const amount = damageVitals(target.vitals, damage.amount, tick)
  if (!amount) return
  policy.damaged(damage, amount)
  const killed = isDead(target.vitals)
  if (target.kind === 'structure' && killed) policy.killed(target, damage)
  if (credited || target.kind === 'structure') {
    emitCombat(entity, { type: 'hit', point, headshot: target.kind !== 'structure' && Boolean(damage.headshot),
      killed, amount, target: target.id, ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }) })
    if (killed && target.kind !== 'structure') entity.state.kills++
  }
  if (target.kind === 'dummy' && killed) cancelStrike(target)
  if (target.kind !== 'pilot') return
  const attacker = credited ? entity : findCombatTarget(entity, damage.source)
  emitCombat(target, { type: 'hurt', from: attacker ? strikeOrigin(attacker) : point, amount })
  if (killed) {
    clearBufferedInput(target)
    clearAbilityEffects(target)
    target.state.killer = damage.source
    target.vitals.respawnAt = tick + ticks(policy.respawnTime)
    target.state.deaths++
    policy.killed(target, damage)
    emitCombat(target, { type: 'death', point: target.movement.position, ...(target.role === 'mech' && { mech: true }) })
  } else if (tick >= target.impactAt) {
    target.impactAt = tick + ticks(0.22)
    emitCombat(target, { type: 'impact', point })
  }
}

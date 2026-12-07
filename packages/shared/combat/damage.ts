import { emitCombat } from './events'
import { damageVitals, isDead, type Damage, ticks } from './rules'
import { type Pilot, clearBufferedInput, clearAbilityEffects } from './combatant'
import { canDamage, strikeOrigin } from './hitboxes'
import { cancelStrike } from './practice-targets'
import { health, hurtbox, operatorMotor, practiceMotor } from './components'
import { gainDamageEnergy } from './operator-actions'
import type { CombatWorld } from './world'

export function environmentDamage(entity: Pilot, source: string, amount: number) {
  applyDamage(entity.world, { source, target: entity.id, amount, delivery: 'environment' })
}

export function applyDamage(world: CombatWorld, damage: Damage) {
  const { entities, policy, tick } = world
  const vitals = entities.get(damage.target, health)
  const hit = entities.get(damage.target, hurtbox)
  const target = hit?.target
  if (!vitals || !hit || !target || isDead(vitals) || !canDamage(world, damage.source, target, damage.delivery === 'environment')) return
  const source = entities.get(damage.source, operatorMotor)
  const victim = entities.get(damage.target, operatorMotor)
  const point = damage.point ?? strikeOrigin(target)
  const amount = damageVitals(vitals, damage.amount, tick)
  if (!amount) return
  gainDamageEnergy(world, damage, amount, vitals.max)
  policy.damaged(damage, amount)
  const killed = isDead(vitals)
  if (source && source !== victim) {
    emitCombat(source, { type: 'hit', point, headshot: Boolean(damage.headshot),
      killed, amount, target: target.id, ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }),
      ...(damage.flightId && { flightId: damage.flightId }) })
    if (killed && hit.scoresKill !== false) source.life.kills++
  }
  if (killed && !victim) {
    const dummy = entities.get(damage.target, practiceMotor)
    if (dummy) cancelStrike(dummy)
    policy.killed(target, damage)
  }
  if (!victim) return amount
  const attacker = entities.get(damage.source, hurtbox)?.target
  emitCombat(victim, { type: 'hurt', from: attacker && attacker !== victim ? strikeOrigin(attacker) : point, amount })
  if (killed) {
    clearBufferedInput(victim)
    clearAbilityEffects(victim)
    victim.life.killer = damage.source
    victim.vitals.respawnAt = policy.canRespawn?.(victim.id) === false ? 0 : tick + ticks(policy.respawnTime(victim.id))
    victim.life.deaths++
    policy.killed(target, damage)
    emitCombat(victim, { type: 'death', point: victim.movement.position, ...(victim.role === 'mech' && { mech: true }) })
  } else if (tick >= victim.life.impactAt) {
    victim.life.impactAt = tick + ticks(0.22)
    emitCombat(victim, { type: 'impact', point })
  }
  return amount
}

import { emitCombat } from './events'
import { damageVitals, isDead, type Damage, ticks } from './rules'
import { type Pilot, clearBufferedInput, clearAbilityEffects } from './combatant'
import { canDamage, strikeOrigin } from './hitboxes'
import { cancelStrike } from './practice-targets'
import { health, hurtbox, operatorMotor, practiceMotor } from './components'
import { gainDamageEnergy } from './operator-actions'
import type { CombatWorld } from './world'
import { minus, unit } from '../movement/math'
import { absorbHit, plating } from './plating'
import { resetDrone } from './drone'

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
  const practiceSource = entities.get(damage.source, practiceMotor)
  const victim = entities.get(damage.target, operatorMotor)
  const practiceVictim = entities.get(damage.target, practiceMotor)
  const attacker = entities.get(damage.source, hurtbox)?.target
  const point = damage.point ?? strikeOrigin(target)
  const sourcePosition = source?.movement.position ?? practiceSource?.position
  const targetPosition = victim?.movement.position ?? practiceVictim?.position
  const contact = (damage.delivery === 'melee' || damage.delivery === 'ability') && sourcePosition && targetPosition
    ? { source: { ...sourcePosition }, target: { ...targetPosition } }
    : undefined
  const plate = damage.unplated ? undefined : entities.get(damage.target, plating)
  const plated = plate && absorbHit(plate, damage.amount)
  const amount = damageVitals(vitals, damage.amount - (plated?.absorbed ?? 0), tick) + (plated?.absorbed ?? 0)
  if (!amount) return
  const direction = damage.direction ?? (attacker && attacker !== target ? unit(minus(point, strikeOrigin(attacker))) : undefined)
  if (plated?.knocked) policy.plated?.(damage, plated.knocked, direction)
  gainDamageEnergy(world, damage, amount, vitals.max)
  policy.damaged(damage, amount)
  const killed = isDead(vitals)
  if ((source || practiceSource) && damage.source !== damage.target) {
    const titan = source?.role === 'mech'
    world.events.push({ owner: damage.source, tick, revision: source?.life.revision ?? 0, event: {
      type: 'hit', point, headshot: Boolean(damage.headshot), killed, amount, target: target.id,
      targetRevision: victim?.life.revision, delivery: damage.delivery, direction,
      ...(titan && { titan: true }),
      ...((titan || damage.delivery === 'ability') && { strength: damage.amount }),
      ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }),
      ...(contact && { contact }),
      ...(damage.flightId && { flightId: damage.flightId }),
    } })
    if (source && killed && hit.scoresKill !== false) source.life.kills++
  }
  if (killed && !victim) {
    const dummy = entities.get(damage.target, practiceMotor)
    if (dummy) cancelStrike(dummy)
    policy.killed(target, damage)
  }
  if (!victim) return amount
  emitCombat(victim, { type: 'hurt', from: attacker && attacker !== victim ? strikeOrigin(attacker) : point, amount })
  if (killed) {
    clearBufferedInput(victim)
    // Dying drops the drone's module and anything it was carrying.
    resetDrone(victim, true)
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

import { type Pilot, chestPoint, emitCombat, clearBufferedInput, clearAbilityEffects } from './combatant'
import { type Damage, ticks, combatTuning as t } from './rules'
import { combatTargets } from './hitboxes'
import { TargetDummy } from './targets'
import { cancelStrike } from './practice'

export function environmentDamage(entity: Pilot, source: string, amount: number) {
  applyDamage(entity, { source, target: entity.id, amount, damageType: 'true', delivery: 'environment' })
}

export function applyDamage(entity: Pilot, damage: Damage) {
  const self = damage.target === entity.id
  const target = self ? undefined : combatTargets(entity).find(candidate => candidate.id === damage.target)
  if (!self && entity.options.canDamage && !entity.options.canDamage(damage.source, damage.target)) return
  const vitals = self ? entity.vitals : target?.health
  if (!vitals || vitals.dead) return
  const receiver = self ? entity : target?.peer
  if (receiver && damage.delivery !== 'environment' && receiver.life.protectedUntil > entity.world.tick) return
  const playerDealt = damage.source === entity.id && !self
  const point = damage.point ?? target?.strikeOrigin ?? chestPoint(entity)
  const amount = vitals.damage(damage, entity.world.tick)
  if (!amount) return
  entity.options.onDamaged?.(damage, amount)
  const killed = vitals.dead
  if (target?.structure) {
    target.structure.damaged(damage)
    emitCombat(entity, { type: 'hit', point, headshot: false, killed, amount, target: damage.target, ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }) })
    return
  }
  if (playerDealt) {
    emitCombat(entity, { type: 'hit', point, headshot: Boolean(damage.headshot), killed, amount, target: damage.target, ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }) })
    if (killed) entity.life.kills++
  }
  if (target instanceof TargetDummy && killed) cancelStrike(target)
  if (receiver) {
    const from = playerDealt ? chestPoint(entity)
      : combatTargets(entity).find(candidate => candidate.id === damage.source)?.strikeOrigin ?? point
    emitCombat(receiver, { type: 'hurt', from, amount })
    if (!killed) {
      if (entity.world.tick >= receiver.life.impactAt) {
        receiver.life.impactAt = entity.world.tick + ticks(0.22)
        emitCombat(receiver, { type: 'impact', point })
      }
      return
    }
    clearBufferedInput(receiver)
    clearAbilityEffects(receiver, false)
    receiver.life.killer = damage.source
    receiver.vitals.respawnAt = entity.world.tick + (receiver.options.respawnTicks ?? ticks(t.respawnTime))
    receiver.life.deaths++
    receiver.options.onDeath?.(damage)
    emitCombat(receiver, { type: 'death', point: receiver.movement.position })
  }
}

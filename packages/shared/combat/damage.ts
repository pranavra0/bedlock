import { allowDamage } from '../match/round'
import { isMatch } from '../match/world'
import { recordDamage } from '../match/boss'
import { breakSupply, died } from '../match/loot'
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
  if (!self && !allowDamage(entity.world, damage.source, damage.target)) return
  const vitals = self ? entity.vitals : target?.health
  if (!vitals || vitals.dead) return
  const receiver = self ? entity : target?.peer
  if (receiver && damage.delivery !== 'environment' && receiver.life.protectedUntil > entity.world.tick) return
  const playerDealt = damage.source === entity.id && !self
  const point = damage.point ?? target?.strikeOrigin ?? chestPoint(entity)
  const amount = vitals.damage(damage, entity.world.tick)
  if (!amount) return
  const match = isMatch(entity.world) ? entity.world : undefined
  if (match) recordDamage(match, damage, amount)
  const killed = vitals.dead
  if (target?.structure) {
    if (match && killed) breakSupply(match, target.id, damage.source)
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
    receiver.vitals.respawnAt = entity.world.tick + ticks(match?.rules.respawn ?? t.respawnTime)
    receiver.life.deaths++
    if (match) died(match, receiver.id, damage)
    emitCombat(receiver, { type: 'death', point: receiver.movement.position })
  }
}

import { rumble } from '../../content/match/finals'
import { equipAbility } from '../combat/abilities'
import { respawn, resetForPhase } from '../combat/combatant'
import { environmentDamage } from '../combat/damage'
import { cutHoles } from '../combat/orbital'
import { topUpAmmo } from '../combat/pilot'
import { isDead, ticks, type Damage } from '../combat/rules'
import type { Vec3 } from '../movement/math'
import type { FinalRank } from './ffa'
import { clearMeteorEvent } from './meteor-event'
import { resetPrism } from './prism'
import { closeRound, ranking } from './round'
import { clearPickupsAndSupplies, getOperator, operators, type Match } from './world'

export function beginFinal(match: Match) {
  clearMeteorEvent(match)
  resetPrism(match, match.tick)
  clearPickupsAndSupplies(match)
  cutHoles(match, [])
  match.field = undefined
  match.finalRanks = ranking(match).map(rank => ({ ...rank, score: 0 }))
    .sort((a, b) => match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
  match.status = 'final'
  match.endAt = match.tick + ticks(match.rules.finalDuration)
  for (const pilot of operators(match)) {
    resetForPhase(pilot)
    equipAbility(pilot.abilities, undefined)
    pilot.queue.length = 0
    pilot.history.clear()
    topUpAmmo(pilot.weaponControl.arsenal)
    respawn(pilot)
  }
}

export function finalRanking(match: Match): FinalRank[] {
  return [...(match.finalRanks ?? [])].sort((a, b) => Number(!getOperator(match, a.id)) - Number(!getOperator(match, b.id))
    || b.score - a.score || b.patches - a.patches)
    .map(rank => ({ ...rank }))
}

export function finishFinal(match: Match) {
  const placement = finalRanking(match)
  const winner = placement[0]?.id
  closeRound(match, { winner: winner && getOperator(match, winner) ? winner : null, placement })
}

export function insideVenue(match: Match, point: Vec3) {
  const { center, radius, bottom, top } = match.map.rumble
  return point.y >= bottom && point.y <= top
    && (point.x - center.x) ** 2 + (point.z - center.z) ** 2 <= radius ** 2
}

export function checkRingOuts(match: Match) {
  for (const pilot of operators(match)) {
    if (!isDead(pilot.vitals) && !insideVenue(match, pilot.movement.position)) {
      environmentDamage(pilot, 'ring-out', pilot.vitals.max)
    }
  }
}

export function markFinalHit(match: Match, source: string, target: string) {
  if (match.status !== 'final' || source === target || !getOperator(match, source)) return
  const victim = getOperator(match, target)
  if (victim) victim.progress.lastHitter = source
}

export function scoreFinalKnock(match: Match, source: string, target: string, kind: 'launch' | 'spike') {
  if (match.status !== 'final' || source === target || !getOperator(match, target) || !getOperator(match, source)) return
  score(match, source, rumble.points[kind])
}

export function scoreFinalDeath(match: Match, damage: Damage) {
  const victim = getOperator(match, damage.target)!
  victim.armor.value = 0
  if (damage.source === 'ring-out' || damage.source === 'fall') {
    const hitter = victim.progress.lastHitter
    if (hitter && getOperator(match, hitter)) {
      score(match, hitter, rumble.points.ringOut)
      victim.life.killer = hitter
    }
  } else if (damage.source !== damage.target) score(match, damage.source, rumble.points.knockout)
  delete victim.progress.lastHitter
}

function score(match: Match, source: string, points: number) {
  const rank = match.finalRanks?.find(rank => rank.id === source)
  if (rank) rank.score += points
}

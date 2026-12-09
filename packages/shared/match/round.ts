import { getOperator, operators, pickups, clearPickupsAndSupplies } from './world'
import { freshFractures, syncFractures } from '../combat/fracture'
import { isDead, ticks } from '../combat/rules'
import { removePilot } from '../combat/world'
import { type Match, joinMatch } from './world'
import { beginBoss, deployMech, resolveBossResult, driveBossBots, assaultSpawn } from './boss'
import { advanceEquipmentSites, advanceSupplies, resetEquipmentSites, supplyStates, collectLoot, distance, streakPayout } from './loot'
import { botCommand } from './bot'
import { queueInput } from './commands'
import { encodeInput } from './protocol'
import { sluiceContains, sluiceSeats } from '../../content/maps/sluice'
import type { MatchResult, Rank } from './ffa'
import { seededRandom } from './random'
import { flightViews } from '../combat/projectiles'
import { clearFlights } from '../combat/flight-components'
import { clearAbilityEffects, clearBufferedInput, resetForPhase } from '../combat/combatant'
import { plus, vec } from '../movement/math'
import { hasClearPath } from '../physics/stage'

export function setReady(match: Match, id: string, ready: boolean) {
  if (match.solo || !getOperator(match, id) || match.status !== 'lobby' && match.status !== 'finished') return
  if (ready) match.votes.add(id)
  else match.votes.delete(id)
  checkVotes(match)
}

export function canPlay(match: Match) { return match.status === 'live' || match.status === 'boss' }

export function prepareRoundTick(match: Match, tick: number) {
  if (match.status === 'countdown' && tick >= match.endAt) beginRound(match, tick)
  if (match.status === 'transition' && tick >= match.endAt) beginBoss(match, tick)
  if (match.status === 'boss' && tick >= match.endAt) resolveBossResult(match, tick)
  if (match.status !== 'live' && match.status !== 'boss') return
  if (match.status === 'boss') {
    driveBossBots(match, tick)
    return
  }
  advanceEquipmentSites(match, tick)
  advanceSupplies(match, tick)
  const rivals = operators(match)
  const fieldLoot = pickups(match)
  const supplies = supplyStates(match)
  for (const arena of rivals) {
    const { id, brain: bot, lastSequence } = arena
    if (!bot || isDead(arena.vitals)) continue
    queueInput(match, id, encodeInput(lastSequence + 1, 0, botCommand(bot, arena, tick, rivals, fieldLoot, supplies,
      { canCollectChips: arena.progress.chips < match.rules.chipCap, armor: arena.armor }), true, arena.life.revision))
  }
}

export function finishRoundTick(match: Match) {
  if (!canPlay(match)) return
  for (const arena of operators(match)) {
    if (!isDead(arena.vitals) && arena.movement.grounded && sluiceContains(arena.movement.position)) {
      arena.progress.lastGround = arena.movement.position
    }
  }
  collectLoot(match)
  if (match.status === 'boss') resolveBossResult(match)
  else if (match.tick >= match.endAt) select(match)
}

/** Orders pilots by upgrade chips, then kills, deaths and the seeded seat order. */
export function ranking(match: Match): Rank[] {
  return operators(match).sort((a, b) => b.progress.chips - a.progress.chips
    || b.life.kills - a.life.kills || a.life.deaths - b.life.deaths
    || match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
    .map(arena => ({ id: arena.id, chips: arena.progress.chips, kills: arena.life.kills, deaths: arena.life.deaths,
      streak: arena.progress.streak, bounty: streakPayout(match, arena.progress.streak) }))
}

/** The FFA clock ran out: the top-ranked pilot becomes Titan after a short selection pause. */
export function select(match: Match) {
  match.status = 'transition'
  match.endAt = match.tick + ticks(match.rules.transition)
  clearPickupsAndSupplies(match)
  for (const arena of operators(match)) resetForPhase(arena)
  chooseCandidate(match)
  const candidate = match.candidate && getOperator(match, match.candidate)
  if (!candidate) return
  if (candidate.role !== 'mech') candidate.life.revision++
  deployMech(match, candidate)
}

export function chooseCandidate(match: Match) {
  match.candidate = ranking(match)[0]?.id ?? null
  if (match.candidate) match.notices.push({ event: { type: 'selection' } })
}

/** Ends the round, leaving results up until a rematch. */
export function closeRound(match: Match, result: MatchResult, tick = match.tick) {
  if (match.status === 'finished') return
  match.status = 'finished'
  match.survivorReveal = undefined
  match.endAt = tick + ticks(match.rules.resultDuration)
  match.result = result
  for (const player of operators(match)) {
    clearBufferedInput(player)
    clearAbilityEffects(player)
    player.queue.length = 0
    clearFlights(match, player.id)
    player.life.revision++
  }
}

export function checkVotes(match: Match) {
  const connected = operators(match).filter(pilot => pilot.connected)
  if (match.status !== 'lobby' && match.status !== 'finished' || connected.length < 2
    || match.votes.size !== connected.length) return
  if (match.status === 'finished') {
    const players = connected.map(({ id, seat }) => ({ id, seat }))
    match.round++
    match.candidate = null
    match.status = 'lobby'
    for (const id of operators(match).map(player => player.id)) removePilot(match, id)
    for (const { id, seat } of players) {
      joinMatch(match, id, seat)
    }
  }
  match.status = 'countdown'
  match.endAt = match.tick + ticks(match.rules.countdown)
}

export function beginRound(match: Match, tick = match.tick) {
  syncFractures(match, freshFractures())
  match.votes.clear()
  clearPickupsAndSupplies(match)
  match.notices.length = 0
  match.nextId = 0
  match.candidate = null
  match.result = undefined
  match.survivorReveal = undefined
  match.bossDamage = {}
  match.bossHealth = match.bossMaxHealth = match.mechKills = 0
  match.random = seededRandom(match.seed ^ Math.imul(match.round, 0x9e3779b9))
  resetEquipmentSites(match, tick)
  match.status = 'live'
  match.endAt = tick + ticks(match.rules.duration)
  match.supplyAt = tick + ticks(match.rules.supplyInterval)
}

export function respawnSite(match: Match, id: string) {
  if (match.status === 'boss') return assaultSpawn(match, id)
  const self = getOperator(match, id)!
  const rivals = operators(match).filter(player => player !== self && !isDead(player.vitals))
  let best = sluiceSeats[self.seat]
  let bestScore = -Infinity
  for (let offset = 0; offset < sluiceSeats.length; offset++) {
    const site = sluiceSeats[(self.seat + offset) % sluiceSeats.length]
    const eye = plus(site.spawn, vec(0, 1.25))
    const score = rivals.reduce((min, arena) => {
      const point = plus(arena.movement.position, vec(0, 1.25))
      const aimDistance = distance(point, eye)
      const concealed = !hasClearPath(self.world.terrain, point, eye)
      const rocket = flightViews(match, arena.id).some(projectile => projectile.kind === 'launcher' && distance(projectile.position, eye) < 5)
      return Math.min(min, aimDistance + (concealed && aimDistance > 5 ? 45 : 0) - (rocket ? 120 : 0))
    }, 200)
    if (score <= bestScore) continue
    best = site
    bestScore = score
  }
  return best
}

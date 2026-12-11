import { advanceMeteorEvent, awardMeteorImpacts, clearMeteorEvent } from './meteor-event'
import { getOperator, operators, pickups, clearPickupsAndSupplies, showdown } from './world'
import { freshFractures, syncFractures } from '../combat/fracture'
import { isDead, ticks } from '../combat/rules'
import { removePilot } from '../combat/world'
import { type Match, joinMatch } from './world'
import { beginBoss, deployMech, resolveBossResult, driveBossBots } from './boss'
import { advanceSupplies, supplyStates, collectLoot, type lootCatchStarts, distance, flyLoot, placeStartingAbilities, placeStartingRigs, hasBounty } from './loot'
import { advanceFieldLoot, beginFieldLoot } from './field-loot'
import { patchTotal } from '../../content/patches/pilot'
import { botCommand } from './bot'
import { queueInput } from './commands'
import { encodeInput } from './protocol'
import type { MatchResult, Rank } from './ffa'
import { seededRandom } from './random'
import { flightViews } from '../combat/projectiles'
import { clearFlights } from '../combat/flight-components'
import { clearAbilityEffects, clearBufferedInput, resetForPhase } from '../combat/combatant'
import { plus, vec } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import { inHole } from '../physics/holes'
import { cutHoles } from '../combat/orbital'
import { prismState, resetPrism } from './prism'
import { advanceFieldEvents } from './field-events'

export function setReady(match: Match, id: string, ready: boolean) {
  if (match.solo || !getOperator(match, id) || match.status !== 'lobby' && match.status !== 'finished') return
  if (ready) match.votes.add(id)
  else match.votes.delete(id)
  checkVotes(match)
}

/** Pilots keep playing through the Titan's transformation. The Titan itself is rooted while it grows. */
export function canPlay(match: Match) { return match.status === 'live' || showdown(match) }

export function prepareRoundTick(match: Match, tick: number) {
  if (match.status === 'countdown' && tick >= match.endAt) beginRound(match, tick)
  if (match.status === 'transition' && tick >= match.endAt) beginBoss(match, tick)
  if (match.status === 'boss' && tick >= match.endAt) resolveBossResult(match, tick)
  if (!canPlay(match)) return
  advanceMeteorEvent(match, tick)
  advanceSupplies(match, tick)
  advanceFieldLoot(match, tick)
  advanceFieldEvents(match, tick)
  if (showdown(match)) {
    driveBossBots(match, tick)
    return
  }
  const rivals = operators(match)
  const fieldLoot = pickups(match)
  const supplies = supplyStates(match)
  const prism = prismState(match)
  for (const arena of rivals) {
    const { id, brain: bot, lastSequence } = arena
    if (!bot || isDead(arena.vitals)) continue
    queueInput(match, id, encodeInput(lastSequence + 1, 0, botCommand(bot, arena, tick, rivals, fieldLoot, supplies,
      { armor: arena.armor, prism }), true, arena.life.revision))
  }
}

export function finishRoundTick(match: Match, catchStarts?: ReturnType<typeof lootCatchStarts>) {
  if (!canPlay(match)) return
  for (const arena of operators(match)) {
    if (!isDead(arena.vitals) && arena.movement.grounded && match.map.contains(arena.movement.position)) {
      arena.progress.lastGround = arena.movement.position
    }
  }
  awardMeteorImpacts(match)
  const flights = flyLoot(match)
  collectLoot(match, catchStarts, flights)
  if (match.status === 'boss') resolveBossResult(match)
  else if (match.status === 'live' && match.tick >= match.endAt) select(match)
}

/** Orders pilots by patches carried, then kills, deaths and the seeded seat order. */
export function ranking(match: Match): Rank[] {
  return operators(match).sort((a, b) => patchTotal(b.patches) - patchTotal(a.patches)
    || b.life.kills - a.life.kills || a.life.deaths - b.life.deaths
    || match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
    .map(arena => ({ id: arena.id, patches: patchTotal(arena.patches), kills: arena.life.kills, deaths: arena.life.deaths,
      streak: arena.progress.streak, bounty: hasBounty(match, arena) }))
}

/**
 * The FFA clock ran out: the top-ranked pilot grows into the Titan where it stands. Everyone else keeps
 * their place, gear and loot, and keeps playing through the transformation.
 */
export function select(match: Match) {
  clearMeteorEvent(match)
  match.status = 'transition'
  match.endAt = match.tick + ticks(match.rules.transition)
  transformCandidate(match)
}

/** Picks the top-ranked pilot and starts its growth for the rest of the transition. */
export function transformCandidate(match: Match) {
  chooseCandidate(match)
  const candidate = match.candidate && getOperator(match, match.candidate)
  if (!candidate) return
  resetForPhase(candidate)
  if (candidate.role !== 'mech') candidate.life.revision++
  deployMech(match, candidate, match.tick, match.endAt)
}

export function chooseCandidate(match: Match) {
  match.candidate = ranking(match)[0]?.id ?? null
  if (match.candidate) match.notices.push({ event: { type: 'selection' } })
}

/** Ends the round, leaving results up until a rematch. */
export function closeRound(match: Match, result: MatchResult, tick = match.tick) {
  if (match.status === 'finished') return
  clearMeteorEvent(match)
  match.status = 'finished'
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
  syncFractures(match, freshFractures(match))
  cutHoles(match, [])
  clearMeteorEvent(match)
  match.meteorStarted = false
  resetPrism(match, tick)
  match.votes.clear()
  clearPickupsAndSupplies(match)
  match.notices.length = 0
  match.nextId = 0
  match.candidate = null
  match.result = undefined
  match.bossDamage = {}
  match.bossHealth = match.bossMaxHealth = match.mechKills = 0
  match.random = seededRandom(match.seed ^ Math.imul(match.round, 0x9e3779b9))
  match.status = 'live'
  match.endAt = tick + ticks(match.rules.duration)
  match.supplyAt = tick + ticks(match.rules.supplyInterval)
  placeStartingRigs(match)
  placeStartingAbilities(match)
  beginFieldLoot(match, tick)
}

/** The seat farthest from danger. In the showdown the Titan is the only danger. */
export function respawnSite(match: Match, id: string) {
  const self = getOperator(match, id)!
  const rivals = operators(match).filter(player => player !== self && !isDead(player.vitals)
    && (!showdown(match) || player.id === match.candidate))
  const { seats } = match.map
  let best = seats[self.seat]
  let bestScore = -Infinity
  for (let offset = 0; offset < seats.length; offset++) {
    const site = seats[(self.seat + offset) % seats.length]
    // A seat a strike burned away is a last resort; the spawn is moved to standing ground nearby.
    const burned = inHole(match.holes, site.spawn, 2) ? 400 : 0
    const eye = plus(site.spawn, vec(0, 1.25))
    const score = rivals.reduce((min, arena) => {
      const point = plus(arena.movement.position, vec(0, 1.25))
      const aimDistance = distance(point, eye)
      const concealed = !hasClearPath(self.world.terrain, point, eye)
      const rocket = flightViews(match, arena.id).some(projectile => projectile.kind === 'launcher' && distance(projectile.position, eye) < 5)
      return Math.min(min, aimDistance + (concealed && aimDistance > 5 ? 45 : 0) - (rocket ? 120 : 0))
    }, 200) - burned
    if (score <= bestScore) continue
    best = site
    bestScore = score
  }
  return best
}

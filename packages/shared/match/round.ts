import { awards, measureLaunch } from './rivalries'
import { placeServices } from './services'
import { advanceObjectives, spawnObjectives } from './objectives'
import { syncRings } from '../physics/collapse'
import { salvage } from '../../content/match/finals'
import { colosseum } from '../../content/maps/courses/colosseum'
import { advanceMeteorEvent, awardMeteorImpacts } from './meteor-event'
import { getOperator, operators, pickups, clearPickupsAndSupplies } from './world'
import { freshFractures, syncFractures } from '../combat/fracture'
import { isDead, ticks } from '../combat/rules'
import { removePilot } from '../combat/world'
import { type Match, joinMatch } from './world'
import { beginFinal, clearSalvage, drawFinal, endPercent, finalSeat, salvagePieces, stepFinal } from './final'
import { advanceSupplies, releaseDeliveries, supplyStates, collectLoot, type lootCatchStarts, distance, flyLoot, placeStartingAbilities, placeStartingRigs, hasBounty } from './loot'
import { advanceFieldLoot, beginFieldLoot } from './field-loot'
import { patchTotal } from '../../content/patches/pilot'
import { botCommand, type BotSense } from './bot'
import { queueInput } from './commands'
import { encodeInput } from './protocol'
import type { MatchResult, Rank } from './ffa'
import { seededRandom } from './random'
import { flightViews } from '../combat/projectiles'
import { clearFlights } from '../combat/flight-components'
import { clearAbilityEffects, clearBufferedInput } from '../combat/combatant'
import { plus, vec } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import { inHole } from '../physics/holes'
import { cutHoles } from '../combat/orbital'
import { prismState, resetPrism } from './prism'
import { advanceFieldEvents, clearFieldEvents, scheduleFieldEvents } from './field-events'

export function setReady(match: Match, id: string, ready: boolean) {
  if (match.solo || !getOperator(match, id) || match.status !== 'lobby' && match.status !== 'finished') return
  if (ready) match.votes.add(id)
  else match.votes.delete(id)
  checkVotes(match)
}

export function canPlay(match: Match) { return match.status === 'live' || match.status === 'final' }

export function prepareRoundTick(match: Match, tick: number) {
  if (match.status === 'countdown' && tick >= match.endAt) beginRound(match, tick)
  if (!canPlay(match)) return
  if (match.status === 'live') {
    advanceSupplies(match, tick)
    // The scheduler dispatches dropships between capsule descent and release, where the supply planes always ran.
    advanceFieldEvents(match, tick)
    releaseDeliveries(match, tick)
    advanceMeteorEvent(match, tick)
    advanceFieldLoot(match, tick)
  }
  const rivals = operators(match)
  const fieldLoot = pickups(match)
  const supplies = supplyStates(match)
  const prism = prismState(match)
  const final = match.status === 'final' ? match.finalId : undefined
  const venue = match.map.finals?.lastStand
  const width = venue?.widths[(match.collapse?.fallen ?? 0) + (match.collapse?.warning ? 1 : 0)]
  const stage = final === 'lastStand' && venue && width ? { ...venue, half: { x: width, z: width } }
    : final === 'sumo' ? match.map.finals?.sumo : undefined
  const pieces = final === 'salvage' ? salvagePieces(match) : []
  for (const arena of rivals) {
    const { id, brain: bot, lastSequence } = arena
    if (!bot || isDead(arena.vitals)) continue
    queueInput(match, id, encodeInput(lastSequence + 1, 0, botCommand(bot, arena, tick, rivals, fieldLoot, supplies,
      { armor: arena.armor, prism,
        fieldLoot: match.status === 'live' && Boolean(match.field),
        ...(stage && { stage, direct: true }),
        ...finalCourse(match, arena.id, pieces) }), true, arena.life.revision))
  }
}

/**
 * Bot strategy for the course finals: Long Drop steers for the nearest hole in the next plate down, Gate Run follows
 * the track to the next gate.
 */
function finalCourse(match: Match, id: string, pieces: ReturnType<typeof salvagePieces>): Partial<Pick<BotSense, 'objective' | 'collect' | 'direct' | 'settle'>> {
  if (match.status !== 'final') return {}
  if (match.finalId === 'salvage') {
    const at = getOperator(match, id)!.movement.position
    const count = match.finalRanks?.find(rank => rank.id === id)?.carried ?? 0
    const bank = count >= salvage.capacity || count > 0 && match.endAt - match.tick <= ticks(salvage.returnSeconds)
    const goals = bank || !pieces.length ? colosseum.depots : pieces.map(piece => piece.position)
    const objective = goals.reduce((best, goal) => distance(at, goal) < distance(at, best) ? goal : best)
    return { objective, direct: true, collect: true }
  }
  const venues = match.map.finals
  if (match.finalId === 'drop' && venues?.drop) {
    const at = getOperator(match, id)!.movement.position
    const layer = venues.drop.layers.find(layer => layer.y < at.y - 0.5)
    if (!layer) return { objective: at, direct: true, settle: true }
    const aim = layer.aims.reduce((best, aim) => distance(at, aim) < distance(at, best) ? aim : best)
    return { objective: aim, direct: true, settle: true }
  }
  if (match.finalId === 'gates' && venues?.gates) {
    const rank = match.finalRanks?.find(rank => rank.id === id)
    const { gates, line } = venues.gates
    const gate = gates[rank?.gate ?? 0]
    const at = getOperator(match, id)!.movement.position
    if (distance(at, gate) < 14) return { objective: gate, direct: true }
    // Follow the track a little ahead of the nearest point on it, so bots take the bends instead of the void.
    let nearest = 0
    for (let index = 1; index < line.length; index++) if (distance(at, line[index]) < distance(at, line[nearest])) nearest = index
    return { objective: plus(line[(nearest + 6) % line.length], vec(0, 1.2)), direct: true }
  }
  return {}
}

export function finishRoundTick(match: Match, catchStarts?: ReturnType<typeof lootCatchStarts>) {
  if (match.status === 'finalIntro' && match.tick >= match.endAt) return beginFinal(match)
  if (canPlay(match)) for (const pilot of operators(match)) measureLaunch(match, pilot)
  if (match.status === 'final') return stepFinal(match)
  if (match.status !== 'live') return
  for (const arena of operators(match)) {
    if (!isDead(arena.vitals) && arena.movement.grounded && match.map.contains(arena.movement.position)) {
      arena.progress.lastGround = arena.movement.position
    }
  }
  awardMeteorImpacts(match)
  const flights = flyLoot(match)
  collectLoot(match, catchStarts, flights)
  advanceObjectives(match)
  for (const pilot of operators(match)) {
    pilot.progress.peakPatches = Math.max(pilot.progress.peakPatches, patchTotal(pilot.patches))
  }
  if (match.tick < match.endAt) return
  const intro = ticks(match.rules.finalIntro)
  if (!intro) return beginFinal(match)
  match.status = 'finalIntro'
  match.endAt = match.tick + intro
}

/** Orders pilots by patches carried, then kills, deaths and the seeded seat order. */
export function ranking(match: Match): Rank[] {
  return operators(match).sort((a, b) => patchTotal(b.patches) - patchTotal(a.patches)
    || b.life.kills - a.life.kills || a.life.deaths - b.life.deaths
    || match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
    .map(arena => ({ id: arena.id, seat: arena.seat, patches: patchTotal(arena.patches), kills: arena.life.kills, deaths: arena.life.deaths,
      streak: arena.progress.streak, stolen: arena.progress.stolen, spilled: arena.progress.spilled, peakPatches: arena.progress.peakPatches, bounty: hasBounty(match, arena) }))
}

/** Ends the round, leaving results up until a rematch. */
export function closeRound(match: Match, result: MatchResult, tick = match.tick) {
  if (match.status === 'finished') return
  clearFieldEvents(match)
  clearSalvage(match)
  endPercent(match)
  match.status = 'finished'
  match.endAt = tick + ticks(match.rules.resultDuration)
  match.result = result
  match.awards = awards(match, result)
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
    match.feed = []
    match.awards = []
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
  match.collapse = undefined
  syncRings(match.terrain, match.map.finals?.lastStand)
  syncFractures(match, freshFractures(match))
  cutHoles(match, [])
  clearFieldEvents(match)
  resetPrism(match)
  match.votes.clear()
  clearPickupsAndSupplies(match)
  match.notices.length = 0
  match.nextId = 0
  match.finalRanks = undefined
  match.result = undefined
  match.random = seededRandom(match.seed ^ Math.imul(match.round, 0x9e3779b9))
  match.status = 'live'
  match.endAt = tick + ticks(match.rules.duration)
  match.revealAt = Math.max(tick, match.endAt - ticks(match.rules.finalReveal))
  match.finalId = drawFinal(match)
  placeStartingRigs(match)
  placeStartingAbilities(match)
  beginFieldLoot(match, tick)
  placeServices(match)
  spawnObjectives(match)
  scheduleFieldEvents(match, tick)
  // Build lazy route graphs during setup, before the first live bot command.
  if (operators(match).some(player => player.brain)) match.map.routes(match)
}

/** The scramble seat farthest from danger, or the pilot’s assigned final seat. */
export function respawnSite(match: Match, id: string) {
  const self = getOperator(match, id)!
  if (match.status === 'final') return finalSeat(match, self)
  const rivals = operators(match).filter(player => player !== self && !isDead(player.vitals))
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

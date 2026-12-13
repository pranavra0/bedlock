import { clearServices } from './services'
import { syncRings } from '../physics/collapse'
import { inCourse } from '../../content/maps/courses'
import { colosseum } from '../../content/maps/courses/colosseum'
import { finalIds, finals, lastStand, salvage, drop, gates as gateRun, sumo, type DropVenue, type FinalId } from '../../content/match/finals'
import type { Seat } from '../../content/maps/arena'
import { equipAbility } from '../combat/abilities'
import { respawn, resetForPhase } from '../combat/combatant'
import { transform } from '../combat/components'
import { environmentDamage } from '../combat/damage'
import { damagePercent, installPercent, removePercent } from '../combat/percent'
import { cutHoles } from '../combat/orbital'
import { topUpAmmo } from '../combat/pilot'
import { isDead, ticks, type Damage } from '../combat/rules'
import { component } from '../ecs/world'
import { length, minus, plus, vec, type Vec3 } from '../movement/math'
import type { FinalRank, FinalState } from './ffa'
import { clearFieldEvents } from './field-events'
import { resetPrism } from './prism'
import { seededRandom } from './random'
import { closeRound, ranking } from './round'
import { clearPickupsAndSupplies, getOperator, operator, operators, type Match, type Operator } from './world'

/** The finals this map has a venue for, with a draw weight. */
export function availableFinals(match: Match) {
  const venues = match.map.finals
  return finalIds.filter(id => (match.rules.finalWeights[id] ?? 0) > 0
    && venues?.[id])
}

/**
 * Draws the round's final from its own seeded stream, so the draw never moves the round's other rolls. Weighted, and
 * never the previous round's final in this room while another is available.
 */
export function drawFinal(match: Match): FinalId {
  const available = availableFinals(match)
  const fresh = available.filter(id => id !== match.lastFinal)
  const pool = fresh.length ? fresh : available.length ? available : ['salvage' as const]
  const weights = pool.map(id => match.rules.finalWeights[id] ?? 1)
  let roll = seededRandom(match.seed ^ Math.imul(match.round, 0x85ebca6b) ^ 0x5bd1e995)() * weights.reduce((a, b) => a + b, 0)
  return pool.find((_, index) => (roll -= weights[index]) < 0) ?? pool[pool.length - 1]
}

export const finalOf = (match: Match) => finals[match.finalId]

export function finalDuration(match: Match) { return match.rules.finalDuration || finalOf(match).duration }
export function finalRespawn(match: Match) { return match.rules.finalRespawn || finalOf(match).respawn }

/**
 * Where a pilot starts the final, or rejoins it: a Long Drop pilot at the last checkpoint it reached, a Gate Run pilot
 * on the track past the last gate it passed.
 */
export function finalSeat(match: Match, pilot: Operator): Seat {
  const venues = match.map.finals
  const rank = rankOf(match, pilot.id)
  if (match.finalId === 'drop' && venues?.drop) {
    const { seats, checkpoints } = venues.drop
    const reached = checkpoints.filter(checkpoint => (rank?.score ?? 0) >= checkpoint.after).at(-1)
    const from = reached?.seats ?? seats
    return from[pilot.seat % from.length]
  }
  if (match.finalId === 'gates' && venues?.gates) {
    const { rejoin, seats } = venues.gates
    if (!rank?.score) return seats[pilot.seat % seats.length]
    return rejoin[((rank.gate ?? 0) - 1 + rejoin.length) % rejoin.length]
  }
  if (match.finalId === 'lastStand' && venues?.lastStand) {
    const seats = rank?.score === lastStand.lives ? venues.lastStand.seats : venues.lastStand.rejoin
    return seats[pilot.seat % seats.length]
  }
  if (match.finalId === 'sumo' && venues?.sumo) return venues.sumo.seats[pilot.seat % venues.sumo.seats.length]
  return colosseum.seats[pilot.seat % colosseum.seats.length]
}

export function beginFinal(match: Match) {
  clearFieldEvents(match)
  resetPrism(match)
  clearPickupsAndSupplies(match)
  clearServices(match)
  cutHoles(match, [])
  match.field = undefined
  match.lastFinal = match.finalId
  match.finalStart = match.tick
  const startingScore = match.finalId === 'lastStand' ? lastStand.lives : 0
  const standings = ranking(match)
  standings.forEach(({ id }, index) => {
    const stats = getOperator(match, id)!.progress.stats
    stats.startRank = index
    delete stats.launch
  })
  match.finalRanks = standings.map(rank => ({ ...rank, score: startingScore,
    ...(match.finalId === 'gates' && { gate: 0 }),
    ...(match.finalId === 'salvage' && { carried: 0, cargoValue: 0 }),
    ...(match.finalId === 'sumo' && { selfDestructs: 0, dealt: 0 }) }))
    .sort((a, b) => match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
  match.status = 'final'
  if (match.finalId === 'salvage') colosseum.waves.forEach((_, index) => stockWave(match, index))
  match.endAt = match.tick + ticks(finalDuration(match))
  for (const pilot of operators(match)) {
    delete pilot.progress.lastHitter
    // Sumo installs the percent damage model on every pilot for the final; nothing else runs on it.
    if (match.finalId === 'sumo') installPercent(match, pilot.id, sumo.percent)
    else removePercent(match, pilot.id)
    if (match.finalId === 'salvage') {
      pilot.life.damageImmune = true
      pilot.life.knockbackImmune = true
    }
    resetForPhase(pilot)
    equipAbility(pilot.abilities, match.finalId === 'lastStand' ? pilot.abilities.equipped : undefined)
    pilot.queue.length = 0
    pilot.history.clear()
    topUpAmmo(pilot.weaponControl.arsenal)
    respawn(pilot)
  }
}

/** The final's tick, after combat: scoring by contact, boundary resets and standings. */
export function stepFinal(match: Match) {
  switch (match.finalId) {
    case 'lastStand': {
      advanceLastStand(match)
      const contenders = match.finalRanks?.filter(rank => rank.score > 0 && getOperator(match, rank.id))
      if (contenders && contenders.length <= 1) return finishFinal(match)
      break
    }
    case 'sumo': checkBlastZones(match, 'ring-out'); break
    case 'salvage': advanceSalvage(match); break
    case 'drop': advanceDrop(match); break
    case 'gates': advanceGates(match); break
  }
  if (match.tick >= match.endAt) finishFinal(match)
}

function advanceLastStand(match: Match) {
  const venue = match.map.finals?.lastStand
  if (!venue) return
  const interval = (match.endAt - match.finalStart) / (venue.rings.length + 1)
  const elapsed = match.tick - match.finalStart
  const fallen = Math.min(venue.rings.length, Math.floor(elapsed / interval))
  const until = Math.ceil((fallen + 1) * interval) - elapsed
  match.collapse = { fallen, ...(fallen < venue.rings.length && until <= ticks(lastStand.warning)
    && { warning: Math.ceil(until / ticks(1)) }) }
  syncRings(match.terrain, venue, fallen)
  checkBlastZones(match, 'fall')
}

export function finalRanking(match: Match): FinalRank[] {
  return [...(match.finalRanks ?? [])].sort((a, b) => Number(!getOperator(match, a.id)) - Number(!getOperator(match, b.id))
    || b.score - a.score
    || (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0)
    || (match.finalId === 'lastStand' ? (getOperator(match, b.id)?.vitals.value ?? 0) - (getOperator(match, a.id)?.vitals.value ?? 0) : 0)
    || (a.reachedAt ?? Infinity) - (b.reachedAt ?? Infinity)
    || (a.selfDestructs ?? 0) - (b.selfDestructs ?? 0) || (b.dealt ?? 0) - (a.dealt ?? 0) || b.patches - a.patches)
    .map(rank => ({ ...rank }))
}

export function finalState(match: Match): FinalState {
  return { id: match.finalId, ranking: finalRanking(match),
    ...(match.collapse && { collapse: { ...match.collapse } }),
    ...(match.status === 'final' && match.finalId === 'salvage' && { salvage: salvagePieces(match) }) }
}

export function finishFinal(match: Match) {
  endPercent(match)
  const placement = finalRanking(match)
  const winner = placement[0]?.id
  closeRound(match, { winner: winner && getOperator(match, winner) ? winner : null, placement, final: match.finalId })
}

/** A hit or hostile push from another pilot: it is credited for a ring-out for `sumo.credit` seconds. */
export function markFinalHit(match: Match, source: string, target: string) {
  if (match.status !== 'final' || source === target || !getOperator(match, source)) return
  const victim = getOperator(match, target)
  if (!victim) return
  victim.progress.lastHitter = source
  victim.progress.lastHitAt = match.tick
}

/** Damage dealt breaks ties in Last Stand and percent dealt breaks ties in Sumo. */
export function countFinalDamage(match: Match, damage: Damage, amount: number) {
  if (match.status !== 'final' || (match.finalId !== 'sumo' && match.finalId !== 'lastStand') || damage.source === damage.target
    || !getOperator(match, damage.target) || (match.finalId === 'sumo' && !match.entities.get(damage.target, damagePercent))) return
  const rank = rankOf(match, damage.source)
  if (rank) rank.dealt = (rank.dealt ?? 0) + amount
}

/**
 * A pilot left play during the final. In Sumo a ring-out scores for the last pilot who hit or pushed the victim
 * within `sumo.credit` seconds; with nobody credited it is a self-destruct and costs the victim.
 */
export function scoreFinalDeath(match: Match, damage: Damage) {
  const victim = getOperator(match, damage.target)!
  victim.armor.value = 0
  const { lastHitter: hitter, lastHitAt = -Infinity } = victim.progress
  delete victim.progress.lastHitter
  delete victim.progress.lastHitAt
  if (match.finalId === 'lastStand') {
    const rank = rankOf(match, victim.id)
    if (rank && --rank.score === 0) {
      rank.eliminatedAt = match.tick
      victim.vitals.respawnAt = 0
    }
    return
  }
  if (match.finalId !== 'sumo') return
  if (hitter && hitter !== victim.id && getOperator(match, hitter) && match.tick - lastHitAt <= ticks(sumo.credit)) {
    score(match, hitter, sumo.points.ringOut)
    victim.life.killer = hitter
    return
  }
  score(match, victim.id, sumo.points.selfDestruct)
  const rank = rankOf(match, victim.id)
  if (rank) rank.selfDestructs = (rank.selfDestructs ?? 0) + 1
}

function checkBlastZones(match: Match, cause: 'ring-out' | 'fall') {
  const venue = match.map.finals?.[match.finalId]
  if (!venue) return
  for (const pilot of operators(match)) {
    if (!isDead(pilot.vitals) && !inCourse(venue, pilot.movement.position)) {
      environmentDamage(pilot, cause, pilot.vitals.max)
    }
  }
}

/** Takes the percent damage model off every pilot, as a final ends. */
export function endPercent(match: Match) {
  for (const [id] of match.entities.query(damagePercent)) removePercent(match, id)
}

const rankOf = (match: Match, id: string) => match.finalRanks?.find(rank => rank.id === id)

function score(match: Match, source: string, points: number) {
  const rank = rankOf(match, source)
  if (rank) rank.score += points
}

/** A course final's pilots below the course's floor have fallen off. */
function checkCourseFloor(match: Match, floor: number) {
  for (const pilot of operators(match)) {
    if (!isDead(pilot.vitals) && pilot.movement.position.y < floor) environmentDamage(pilot, 'fall', pilot.vitals.max)
  }
}

function reach(match: Match, rank: FinalRank, score: number) {
  rank.score = score
  rank.reachedAt = match.tick
}

/**
 * Long Drop: each plate layer fallen past scores one, and the pool at the bottom one more. Touching a plate splats
 * the pilot back to its last checkpoint. It ends once everyone is down.
 */
function advanceDrop(match: Match) {
  const venue = match.map.finals!.drop!
  checkCourseFloor(match, venue.floor)
  let falling = false
  for (const pilot of operators(match)) {
    const rank = rankOf(match, pilot.id)
    if (!rank || rank.done) continue
    falling = true
    if (isDead(pilot.vitals)) continue
    const m = pilot.movement
    const cleared = venue.layers.filter(layer => m.position.y + m.height < layer.y - 1.5).length
    if (cleared > rank.score) reach(match, rank, cleared)
    if (m.position.y < venue.finish) {
      reach(match, rank, venue.layers.length + 1)
      rank.done = true
      continue
    }
    if (touchesPlate(venue.layers, m.position, m.tuning.radius, m.height)) environmentDamage(pilot, 'splat', pilot.vitals.max)
  }
  if (!falling) match.endAt = Math.min(match.endAt, match.tick)
}

function touchesPlate(layers: DropVenue['layers'], feet: Vec3, radius: number, height: number) {
  // Standing pilots hover a little over the floor they stand on, so the top reaches further than the sides.
  const reachOut = radius + drop.touch, above = 0.3
  for (const layer of layers) {
    if (feet.y > layer.y + above || feet.y + height < layer.y - 3) continue
    for (const { center, size } of layer.plates) {
      if (Math.abs(feet.x - center.x) < size.x / 2 + reachOut && Math.abs(feet.z - center.z) < size.z / 2 + reachOut
        && feet.y - above < center.y + size.y / 2 && feet.y + height + drop.touch > center.y - size.y / 2) return true
    }
  }
  return false
}

/** Gate Run: each gate passed in order scores a point, and the course loops. */
function advanceGates(match: Match) {
  const { gates, floor } = match.map.finals!.gates!
  checkCourseFloor(match, floor)
  for (const pilot of operators(match)) {
    const rank = rankOf(match, pilot.id)
    if (!rank || isDead(pilot.vitals)) continue
    const next = rank.gate ?? 0
    if (length(minus(plus(pilot.movement.position, vec(0, 0.9)), gates[next])) < gateRun.radius) {
      rank.gate = (next + 1) % gates.length
      reach(match, rank, rank.score + 1)
    }
  }
}


const salvagePickup = component<number>('salvage value')

function stockWave(match: Match, wave: number) {
  for (const [slot, { position, high }] of colosseum.waves[wave].entries()) {
    const id = `salvage-${wave}-${slot}`
    if (match.entities.has(id)) continue
    match.entities.create(id)
    match.entities.set(id, transform, { position: { ...position } })
    match.entities.set(id, salvagePickup, high ? salvage.points.high : salvage.points.floor)
  }
}

export function salvagePieces(match: Match) {
  return match.entities.query(salvagePickup, transform).map(([id, value, pose]) =>
    ({ id, value, position: { ...pose.position } }))
}

export function clearSalvage(match: Match) {
  for (const [id] of match.entities.query(salvagePickup)) match.entities.destroy(id)
  for (const pilot of operators(match)) {
    delete pilot.life.damageImmune
    delete pilot.life.knockbackImmune
  }
}

function advanceSalvage(match: Match) {
  const elapsed = match.tick - match.finalStart
  const period = ticks(salvage.waveSeconds)
  if (elapsed > 0 && elapsed % period === 0 && match.tick < match.endAt) {
    stockWave(match, (elapsed / period - 1) % colosseum.waves.length)
  }
  const pieces = salvagePieces(match)
  const claimed = new Set<string>()
  // Registry order breaks simultaneous claims independently of seat and leaderboard order.
  for (const [id, pilot] of match.entities.query(operator)) {
    const rank = rankOf(match, id)
    if (!rank || rank.carried === undefined || rank.cargoValue === undefined) continue
    const feet = pilot.movement.position
    if (!inCourse(colosseum, feet)) {
      rank.carried = rank.cargoValue = 0
      rank.lostUntil = match.tick + ticks(salvage.noticeSeconds)
      pilot.queue.length = 0
      pilot.history.clear()
      respawn(pilot)
      continue
    }
    const center = plus(feet, vec(0, pilot.movement.height / 2))
    for (const piece of pieces) {
      if (rank.carried >= salvage.capacity) break
      if (claimed.has(piece.id) || length(minus(center, piece.position)) > salvage.pickupRadius) continue
      claimed.add(piece.id)
      rank.carried++
      rank.cargoValue += piece.value
    }
    if (rank.carried && colosseum.depots.some(depot =>
      feet.y <= depot.y + salvage.depotHeight && feet.y + pilot.movement.height >= depot.y &&
      Math.hypot(feet.x - depot.x, feet.z - depot.z) <= salvage.depotRadius)) {
      reach(match, rank, rank.score + rank.cargoValue)
      rank.carried = rank.cargoValue = 0
    }
  }
  for (const id of claimed) match.entities.destroy(id)
}

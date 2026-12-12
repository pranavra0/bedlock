import RAPIER from '@dimforge/rapier3d-compat'
import { finalIds, finals, gallery, drop, gates as gateRun, rumble, type FinalId } from '../../content/match/finals'
import type { Seat } from '../../content/maps/arena'
import { equipAbility } from '../combat/abilities'
import { respawn, resetForPhase } from '../combat/combatant'
import { contactSphere, motion, motionController, transform } from '../combat/components'
import { environmentDamage } from '../combat/damage'
import { addPropHurtbox } from '../combat/hitboxes'
import { cutHoles } from '../combat/orbital'
import { topUpAmmo } from '../combat/pilot'
import { createVitals, isDead, ticks, type Damage } from '../combat/rules'
import { addBody, impulseBody, swordResponse } from '../combat/spatial'
import { component } from '../ecs/world'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { FinalRank, FinalState } from './ffa'
import { clearMeteorEvent } from './meteor-event'
import { resetPrism } from './prism'
import { seededRandom } from './random'
import { closeRound, ranking } from './round'
import { clearPickupsAndSupplies, getOperator, operators, type Match, type Operator } from './world'

/** A Gunbot Gallery target: gold ones score more. It falls out of play at `until`. */
export const galleryTarget = component<{ gold: boolean; until: number }>('gallery target')

/** The finals this map has a venue for, with a draw weight. */
export function availableFinals(match: Match) {
  const venues = match.map.finals
  return finalIds.filter(id => (match.rules.finalWeights[id] ?? 0) > 0
    && (id === 'rumble' || id === 'gallery' || id === 'drop' && venues?.drop || id === 'gates' && venues?.gates))
}

/**
 * Draws the round's final from its own seeded stream, so the draw never moves the round's other rolls. Weighted, and
 * never the previous round's final in this room while another is available.
 */
export function drawFinal(match: Match): FinalId {
  const available = availableFinals(match)
  const fresh = available.filter(id => id !== match.lastFinal)
  const pool = fresh.length ? fresh : available.length ? available : ['rumble' as const]
  const weights = pool.map(id => match.rules.finalWeights[id] ?? 1)
  let roll = seededRandom(match.seed ^ Math.imul(match.round, 0x85ebca6b) ^ 0x5bd1e995)() * weights.reduce((a, b) => a + b, 0)
  return pool.find((_, index) => (roll -= weights[index]) < 0) ?? pool[pool.length - 1]
}

export const finalOf = (match: Match) => finals[match.finalId]

export function finalDuration(match: Match) { return match.rules.finalDuration || finalOf(match).duration }
export function finalRespawn(match: Match) { return match.rules.finalRespawn || finalOf(match).respawn }

/** Where a pilot starts the final, or rejoins it: a Gate Run pilot comes back at the last gate it passed. */
export function finalSeat(match: Match, pilot: Operator): Seat {
  const venues = match.map.finals
  if (match.finalId === 'drop' && venues?.drop) return venues.drop.seats[pilot.seat % venues.drop.seats.length]
  if (match.finalId === 'gates' && venues?.gates) {
    const { gates, seats } = venues.gates
    const rank = rankOf(match, pilot.id)
    if (!rank?.score) return seats[pilot.seat % seats.length]
    const next = rank.gate ?? 0
    const last = gates[(next - 1 + gates.length) % gates.length]
    const ahead = gates[next]
    return { spawn: last, yaw: Math.atan2(last.x - ahead.x, last.z - ahead.z) }
  }
  return match.map.rumble.seats[pilot.seat % match.map.rumble.seats.length]
}

export function beginFinal(match: Match) {
  clearMeteorEvent(match)
  resetPrism(match, match.tick)
  clearPickupsAndSupplies(match)
  cutHoles(match, [])
  match.field = undefined
  match.lastFinal = match.finalId
  match.finalStart = match.tick
  match.galleryAt = match.tick + ticks(1.5)
  match.finalRanks = ranking(match).map(rank => ({ ...rank, score: 0, ...(match.finalId === 'gates' && { gate: 0 }) }))
    .sort((a, b) => match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
  match.status = 'final'
  match.endAt = match.tick + ticks(finalDuration(match))
  for (const pilot of operators(match)) {
    resetForPhase(pilot)
    equipAbility(pilot.abilities, undefined)
    pilot.queue.length = 0
    pilot.history.clear()
    topUpAmmo(pilot.weaponControl.arsenal)
    respawn(pilot)
  }
}

/** The final's tick, after combat: scoring by contact, the Colosseum fence and the Gallery's targets. */
export function stepFinal(match: Match) {
  switch (match.finalId) {
    case 'rumble': checkRingOuts(match); break
    case 'gallery': checkRingOuts(match); advanceGallery(match); break
    case 'drop': advanceDrop(match); break
    case 'gates': advanceGates(match); break
  }
  if (match.tick >= match.endAt) finishFinal(match)
}

export function finalRanking(match: Match): FinalRank[] {
  return [...(match.finalRanks ?? [])].sort((a, b) => Number(!getOperator(match, a.id)) - Number(!getOperator(match, b.id))
    || b.score - a.score || b.patches - a.patches)
    .map(rank => ({ ...rank }))
}

export function finalState(match: Match): FinalState {
  return { id: match.finalId, ranking: finalRanking(match),
    ...(match.status === 'final' && match.finalId === 'gallery' && { targets: galleryTargets(match) }) }
}

export function finishFinal(match: Match) {
  // Long Drop scores landings only: still in the air at the whistle scores nothing.
  if (match.finalId === 'drop') for (const rank of match.finalRanks ?? []) if (!rank.done) Object.assign(rank, { done: true, score: 0 })
  const placement = finalRanking(match)
  const winner = placement[0]?.id
  closeRound(match, { winner: winner && getOperator(match, winner) ? winner : null, placement, final: match.finalId })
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
  if (match.status !== 'final' || match.finalId !== 'rumble' || source === target
    || !getOperator(match, target) || !getOperator(match, source)) return
  score(match, source, rumble.points[kind])
}

export function scoreFinalDeath(match: Match, damage: Damage) {
  const victim = getOperator(match, damage.target)!
  victim.armor.value = 0
  if (match.finalId === 'drop') {
    // Falling off the island, or being shot down, scores nothing.
    const rank = rankOf(match, victim.id)
    if (rank && !rank.done) Object.assign(rank, { done: true, score: 0 })
  }
  if (match.finalId !== 'rumble') return
  if (damage.source === 'ring-out' || damage.source === 'fall') {
    const hitter = victim.progress.lastHitter
    if (hitter && getOperator(match, hitter)) {
      score(match, hitter, rumble.points.ringOut)
      victim.life.killer = hitter
    }
  } else if (damage.source !== damage.target) score(match, damage.source, rumble.points.knockout)
  delete victim.progress.lastHitter
}

/** A Gallery target broke: whoever landed the last hit scores it. */
export function breakTarget(match: Match, id: string, source: string) {
  const target = match.entities.get(id, galleryTarget)
  if (!target) return false
  match.entities.destroy(id)
  if (getOperator(match, source)) score(match, source, target.gold ? gallery.points.gold : gallery.points.target)
  return true
}

const rankOf = (match: Match, id: string) => match.finalRanks?.find(rank => rank.id === id)

function score(match: Match, source: string, points: number) {
  const rank = rankOf(match, source)
  if (rank) rank.score += points
}

/**
 * Long Drop: the score is the flat distance from the Spire, frozen at the first landing after the start. Falling off
 * the island scores nothing. Gates along the line kick a pilot along it, in order. It ends once everyone is down.
 */
function advanceDrop(match: Match) {
  const venue = match.map.finals!.drop!
  const heading = unit(flat(minus(venue.aim, venue.origin)))
  let flying = false
  for (const pilot of operators(match)) {
    const rank = rankOf(match, pilot.id)
    if (!rank || rank.done) continue
    if (isDead(pilot.vitals)) {
      Object.assign(rank, { done: true, score: 0 })
      continue
    }
    const m = pilot.movement
    const next = rank.gate ?? 0
    const gate = venue.gates[next]
    if (gate && length(minus(plus(m.position, vec(0, 0.9)), gate)) < drop.gateRadius) {
      rank.gate = next + 1
      impulseBody(match, pilot.id, { vector: scale(heading, drop.gateKick * m.tuning.mass), strong: false, cause: { kind: 'environment' } })
    }
    rank.score = Math.round(length(flat(minus(m.position, venue.origin))) * 10) / 10
    if (!match.map.contains(m.position)) {
      Object.assign(rank, { done: true, score: 0 })
      continue
    }
    if (m.grounded && match.tick >= match.finalStart + ticks(drop.settle)) rank.done = true
    else flying = true
  }
  if (!flying) match.endAt = Math.min(match.endAt, match.tick)
}

/** Gate Run: each gate passed in order scores a point, and the course loops. */
function advanceGates(match: Match) {
  const { gates } = match.map.finals!.gates!
  for (const pilot of operators(match)) {
    const rank = rankOf(match, pilot.id)
    if (!rank || isDead(pilot.vitals)) continue
    const next = rank.gate ?? 0
    if (length(minus(plus(pilot.movement.position, vec(0, 0.9)), gates[next])) < gateRun.radius) {
      rank.gate = (next + 1) % gates.length
      rank.score++
    }
  }
}

const targetShapes = { plain: new RAPIER.Ball(gallery.radius), gold: new RAPIER.Ball(gallery.radius * 1.2) }

/** Volleys of targets thrown from the Colosseum's rim across the middle, falling slowly; out of play below the floor. */
function advanceGallery(match: Match) {
  const venue = match.map.rumble
  for (const [id, target, pose, speed] of match.entities.query(galleryTarget, transform, motion)) {
    // The Gallery moves its targets itself, so they stay server-side; shots and blades still push them through `motion`.
    speed.velocity = plus(speed.velocity, vec(0, -gallery.gravity * TICK))
    pose.position = plus(pose.position, scale(speed.velocity, TICK))
    if (match.tick >= target.until || pose.position.y < venue.center.y - 2) match.entities.destroy(id)
  }
  if (match.tick < match.galleryAt) return
  match.galleryAt = match.tick + ticks(gallery.every)
  for (let index = 0; index < gallery.volley; index++) {
    const angle = match.random() * Math.PI * 2
    const reach = venue.radius * (0.45 + match.random() * 0.25)
    const from = plus(venue.center, vec(Math.cos(angle) * reach, 1.5 + match.random() * 3, Math.sin(angle) * reach))
    const across = unit(flat(minus(plus(venue.center, vec((match.random() - 0.5) * 12, 0, (match.random() - 0.5) * 12)), from)))
    const velocity = plus(scale(across, gallery.speed * (0.7 + match.random() * 0.6)), vec(0, gallery.lift * (0.8 + match.random() * 0.4)))
    const gold = match.random() < gallery.gold
    const id = 'target-' + ++match.nextId
    match.entities.create(id)
    addBody(match, id, { position: from }, { velocity }, { mass: 0.5 })
    match.entities.set(id, motionController, 'hover')
    match.entities.set(id, contactSphere, { radius: gallery.radius })
    match.entities.set(id, swordResponse, {})
    addPropHurtbox(match, id, [{ shape: gold ? targetShapes.gold : targetShapes.plain, center: vec() }],
      createVitals(gold ? gallery.goldHealth : gallery.health))
    match.entities.set(id, galleryTarget, { gold, until: match.tick + ticks(gallery.lifetime) })
  }
}

export function galleryTargets(match: Match) {
  return match.entities.query(galleryTarget, transform, motion).map(([id, target, pose, speed]) =>
    ({ id, gold: target.gold, position: { ...pose.position }, velocity: { ...speed.velocity } }))
}

export function clearGallery(match: Match) {
  for (const [id] of match.entities.query(galleryTarget)) match.entities.destroy(id)
}

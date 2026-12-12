import RAPIER from '@dimforge/rapier3d-compat'
import { finalIds, finals, gallery, drop, gates as gateRun, sumo, type DropVenue, type FinalId } from '../../content/match/finals'
import type { Seat } from '../../content/maps/arena'
import { equipAbility } from '../combat/abilities'
import { respawn, resetForPhase } from '../combat/combatant'
import { contactSphere, motion, motionController, transform } from '../combat/components'
import { environmentDamage } from '../combat/damage'
import { damagePercent, installPercent, removePercent } from '../combat/percent'
import { addPropHurtbox } from '../combat/hitboxes'
import { cutHoles } from '../combat/orbital'
import { topUpAmmo } from '../combat/pilot'
import { createVitals, isDead, ticks, type Damage } from '../combat/rules'
import { addBody, swordResponse } from '../combat/spatial'
import { component } from '../ecs/world'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { FinalRank, FinalState } from './ffa'
import { clearFieldEvents } from './field-events'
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
    && (id === 'gallery' || id === 'drop' && venues?.drop || id === 'gates' && venues?.gates || id === 'sumo' && venues?.sumo))
}

/**
 * Draws the round's final from its own seeded stream, so the draw never moves the round's other rolls. Weighted, and
 * never the previous round's final in this room while another is available.
 */
export function drawFinal(match: Match): FinalId {
  const available = availableFinals(match)
  const fresh = available.filter(id => id !== match.lastFinal)
  const pool = fresh.length ? fresh : available.length ? available : ['gallery' as const]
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
  if (match.finalId === 'sumo' && venues?.sumo) return venues.sumo.seats[pilot.seat % venues.sumo.seats.length]
  return match.map.rumble.seats[pilot.seat % match.map.rumble.seats.length]
}

export function beginFinal(match: Match) {
  clearFieldEvents(match)
  resetPrism(match)
  clearPickupsAndSupplies(match)
  cutHoles(match, [])
  match.field = undefined
  match.lastFinal = match.finalId
  match.finalStart = match.tick
  match.galleryAt = match.tick + ticks(1.5)
  match.finalRanks = ranking(match).map(rank => ({ ...rank, score: 0, ...(match.finalId === 'gates' && { gate: 0 }),
    ...(match.finalId === 'sumo' && { selfDestructs: 0, dealt: 0 }) }))
    .sort((a, b) => match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
  match.status = 'final'
  match.endAt = match.tick + ticks(finalDuration(match))
  for (const pilot of operators(match)) {
    delete pilot.progress.lastHitter
    // Sumo installs the percent damage model on every pilot for the final; nothing else runs on it.
    if (match.finalId === 'sumo') installPercent(match, pilot.id, sumo.percent)
    else removePercent(match, pilot.id)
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
    case 'sumo': checkBlastZones(match); break
    case 'gallery': checkRingOuts(match); advanceGallery(match); break
    case 'drop': advanceDrop(match); break
    case 'gates': advanceGates(match); break
  }
  if (match.tick >= match.endAt) finishFinal(match)
}

export function finalRanking(match: Match): FinalRank[] {
  return [...(match.finalRanks ?? [])].sort((a, b) => Number(!getOperator(match, a.id)) - Number(!getOperator(match, b.id))
    || b.score - a.score || (a.reachedAt ?? Infinity) - (b.reachedAt ?? Infinity)
    || (a.selfDestructs ?? 0) - (b.selfDestructs ?? 0) || (b.dealt ?? 0) - (a.dealt ?? 0) || b.patches - a.patches)
    .map(rank => ({ ...rank }))
}

export function finalState(match: Match): FinalState {
  return { id: match.finalId, ranking: finalRanking(match),
    ...(match.status === 'final' && match.finalId === 'gallery' && { targets: galleryTargets(match) }) }
}

export function finishFinal(match: Match) {
  endPercent(match)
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

/** A hit or hostile push from another pilot: it is credited for a ring-out for `sumo.credit` seconds. */
export function markFinalHit(match: Match, source: string, target: string) {
  if (match.status !== 'final' || source === target || !getOperator(match, source)) return
  const victim = getOperator(match, target)
  if (!victim) return
  victim.progress.lastHitter = source
  victim.progress.lastHitAt = match.tick
}

/** Sumo's second tiebreak: total percent dealt to rivals. */
export function countFinalDamage(match: Match, damage: Damage, amount: number) {
  if (match.status !== 'final' || match.finalId !== 'sumo' || damage.source === damage.target
    || !getOperator(match, damage.target) || !match.entities.get(damage.target, damagePercent)) return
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

/** Sumo: leaving the blast-zone box is a ring-out. */
function checkBlastZones(match: Match) {
  const venue = match.map.finals?.sumo
  if (!venue) return
  const { min, max } = venue.box
  for (const pilot of operators(match)) {
    const { x, y, z } = pilot.movement.position
    if (isDead(pilot.vitals) || x >= min.x && x <= max.x && y >= min.y && y <= max.y && z >= min.z && z <= max.z) continue
    environmentDamage(pilot, 'ring-out', pilot.vitals.max)
  }
}

/** Takes the percent damage model off every pilot, as a final ends. */
export function endPercent(match: Match) {
  for (const [id] of match.entities.query(damagePercent)) removePercent(match, id)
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

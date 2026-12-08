import { onLiftDeck, underLiftDeck, liftDeck } from '../../content/maps/lift'
import { sluiceLiftPads } from '../../content/maps/sluice'
import { liftLanded, type LiftState } from '../combat/lift'
import { isDead, ticks } from '../combat/rules'
import { vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { operators, pickups, type Match, type Operator } from './world'

/** Seconds the client keeps a departed Lift for its exit before the next visit replaces it. */
export const liftDeparture = 6

/**
 * Lays out the round's landings backward from the end. The last landing stays `lastStay`
 * seconds and ends with the round. Earlier landings repeat every `interval` seconds while
 * their beacon still falls inside the round.
 */
export function resetLift(match: Match, start: number) {
  const { interval, warning, lastStay } = match.rules.lift
  const landings: number[] = []
  for (let landAt = match.endAt - ticks(lastStay); landAt - ticks(warning) >= start; landAt -= ticks(interval)) {
    landings.unshift(landAt)
  }
  match.liftLandings = landings
  match.liftVisit = undefined
}

/** Moves to the next visit once the previous Lift has left, and announces its phases. */
export function advanceLift(match: Match, tick: number) {
  const current = match.liftVisit
  const { warning, stay, rate, lastStay, lastRate } = match.rules.lift
  const next = match.liftLandings[0]
  const handover = Math.min(current ? current.departAt + ticks(liftDeparture) : -Infinity,
    next === undefined ? Infinity : next - ticks(warning))
  if (current && (tick <= current.departAt || tick < handover)) {
    announce(match, current, tick)
    return
  }
  const landAt = match.liftLandings.shift()
  if (landAt === undefined) {
    match.liftVisit = undefined
    return
  }
  const last = match.liftLandings.length === 0
  const choices = sluiceLiftPads.filter(pad => !current || pad !== current.pad)
  const pad = choices[Math.floor(match.random() * choices.length)]
  match.liftVisit = {
    id: ++match.nextId, pad, beaconAt: landAt - ticks(warning), landAt,
    departAt: landAt + ticks(last ? lastStay : stay), rate: last ? lastRate : rate, last,
  }
  announce(match, match.liftVisit, tick)
}

function announce(match: Match, lift: LiftState, tick: number) {
  const phase = tick === lift.beaconAt ? 'beacon'
    : tick === lift.landAt ? 'landed' : tick === lift.departAt ? 'departed' : undefined
  if (phase) match.notices.push({ event: { type: 'lift', phase, position: lift.pad, last: lift.last } })
  if (tick === lift.landAt) raiseLoot(match, lift.pad)
  if (tick === lift.departAt) dropLoot(match, lift.pad)
}

/** True while a pilot stands on the landed deck. */
export function onLift(match: Match, arena: Operator, tick = match.tick) {
  const lift = match.liftVisit
  return Boolean(lift && liftLanded(lift, tick) && arena.movement.grounded
    && onLiftDeck(lift.pad, arena.movement.position))
}

/**
 * Banks carried chips for every living pilot standing on the landed deck. Leaving the
 * deck, even briefly, discards the partial chip.
 */
export function bankAtLift(match: Match, tick: number) {
  const lift = match.liftVisit
  for (const arena of operators(match)) {
    const progress = arena.progress
    if (!lift || isDead(arena.vitals) || arena.role !== 'pilot' || !arena.plating.chips || !onLift(match, arena, tick)) {
      progress.banking = 0
      continue
    }
    progress.banking += lift.rate * TICK
    const count = Math.min(arena.plating.chips, Math.floor(progress.banking + 1e-9))
    if (!count) continue
    progress.banking -= count
    arena.plating.chips -= count
    if (!arena.plating.chips) arena.plating.wear = 0
    progress.banked += count
    match.notices.push({ event: { type: 'chips', transfer: 'bank', target: arena.id, count, position: arena.movement.position } })
  }
}

/** Loot under a landing deck rises onto its surface. */
function raiseLoot(match: Match, pad: Vec3) {
  const skirt = (liftDeck.base - liftDeck.top) / 2
  for (const loot of pickups(match)) {
    if (!underLiftDeck(pad, loot.position)) continue
    const edge = liftDeck.base / 2 - Math.max(Math.abs(loot.position.x - pad.x), Math.abs(loot.position.z - pad.z))
    const rise = liftDeck.height * Math.min(1, Math.max(0, edge / skirt))
    loot.position = vec(loot.position.x, pad.y + rise + 0.12, loot.position.z)
  }
}

/** Loot on a departing deck falls to the flat pad below it. */
function dropLoot(match: Match, pad: Vec3) {
  for (const loot of pickups(match)) {
    if (underLiftDeck(pad, loot.position)) loot.position = vec(loot.position.x, pad.y + 0.12, loot.position.z)
  }
}

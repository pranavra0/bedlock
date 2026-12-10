import { orbitalBarrage, prismRules } from '../../content/match/prism'
import { health, motion, ownership, transform } from '../combat/components'
import { barrage, grantPower, groundUnder, orbitalStrike, prize, spawnPrism } from '../combat/orbital'
import { isDead, seconds, ticks } from '../combat/rules'
import { bladeHold, bladeReactions } from '../combat/air-melee'
import type { CombatWorld } from '../combat/world'
import { vec } from '../movement/math'
import { inHole } from '../physics/holes'
import type { PrismState, StrikeState } from './ffa'
import { delivery, getOperator, pickup, supply, type Match } from './world'

/** A fresh Prism enters from the sky once the last one has been gone long enough. */
export function advancePrism(match: Match, tick: number) {
  if (match.status !== 'live' && match.status !== 'boss') return
  if (match.entities.query(prize).length || tick < match.prismAt) return
  const id = 'prism-' + ++match.nextId
  const seed = match.seed ^ Math.imul(match.nextId, 0x27d4eb2d)
  const { supplies } = match.map
  const site = supplies[Math.floor(match.random() * supplies.length)] ?? vec()
  const ground = groundUnder(match, site.x, site.z) ?? site.y
  const position = vec(site.x, ground + prismRules.altitude.max + prismRules.entry, site.z)
  const target = spawnPrism(match, id, seed, position, vec(site.x, ground + prismRules.altitude.max, site.z),
    vec(0, -prismRules.speed * 2, 0))
  match.notices.push({ event: { type: 'prismArrival', position } })
  return target
}

/** The last hit breaks the Prism and hands its power to the pilot who landed it. */
export function claimPrize(match: Match, id: string, source: string) {
  const power = match.entities.get(id, prize)
  const position = match.entities.get(id, transform)?.position
  if (!power || !position) return
  match.entities.destroy(id)
  match.prismAt = match.tick + ticks(prismRules.interval)
  const winner = getOperator(match, source)
  if (!winner || isDead(winner.vitals)) return
  grantPower(match, winner.id, power)
  match.notices.push({ event: { type: 'prismBreak', position: { ...position }, owner: winner.id } })
}

export function prismState(match: CombatWorld): PrismState | undefined {
  for (const [id, , pose, speed, vitals] of match.entities.query(prize, transform, motion, health)) {
    const reactions = match.entities.get(id, bladeReactions)
    const hold = reactions ? bladeHold(reactions, match.tick) : 'free'
    return { id, position: { ...pose.position }, velocity: { ...speed.velocity }, health: vitals.value, maxHealth: vitals.max,
      ...(hold !== 'free' && hold !== 'carry' && { hold }) }
  }
  return undefined
}

export function strikeStates(match: CombatWorld): StrikeState[] {
  return match.entities.query(orbitalStrike, transform, ownership).map(([id, strike, pose, owner]) => ({
    id, owner: owner.origin ?? '', position: { ...pose.position }, radius: orbitalBarrage.core.radius, hole: orbitalBarrage.hole,
    time: seconds(match.tick - strike.calledAt), delay: seconds(strike.impactAt - strike.calledAt),
  }))
}

/** Loot and capsules over a fresh shaft fall into the sky. */
export function dropIntoHoles(match: Match) {
  for (const [id, loot] of match.entities.query(pickup)) {
    if (inHole(match.holes, loot.position, 0.4)) match.entities.destroy(id)
  }
  for (const [id, capsule] of match.entities.query(supply)) {
    if (inHole(match.holes, capsule.ground, 0.4)) match.entities.destroy(id)
  }
  for (const [id, flight] of match.entities.query(delivery)) {
    if (!flight.released && inHole(match.holes, flight.ground, 0.4)) match.entities.destroy(id)
  }
}

/** A new round: no Prism, no strikes in the air, no barrages held. */
export function resetPrism(match: Match, tick: number) {
  for (const [id] of match.entities.query(prize)) match.entities.destroy(id)
  for (const [id] of match.entities.query(orbitalStrike)) match.entities.destroy(id)
  for (const [id] of match.entities.query(barrage)) match.entities.remove(id, barrage)
  match.prismAt = tick + ticks(prismRules.first)
}

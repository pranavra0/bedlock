import type { Relic, Rig } from '../../content/rigs/pilot'
import { rivalries } from '../../content/match/ffa'
import { sumo } from '../../content/match/finals'
import { patchIds, type Patch } from '../../content/patches/pilot'
import { addPatches } from '../combat/patches'
import { isDead, ticks, type Damage, type HitOrigin } from '../combat/rules'
import { length, minus, type Vec3 } from '../movement/math'
import { getOperator, operators, type Match, type Operator } from './world'
import type { MatchResult } from './ffa'

export interface RivalStats {
  revengeOn?: string
  launch?: { by: string; from: Vec3; tick: number }
  distance: number
  destruction: number
  paybacks: number
  startRank?: number
}

export function freshStats(): RivalStats {
  return { distance: 0, destruction: 0, paybacks: 0 }
}

export type Headline = {
  actor?: string
  target: string
} & ({
  kind: 'ko'
  delivery: Damage['delivery']
  finish?: 'fall' | 'ring-out' | 'splat' | 'self'
  headshot?: boolean
  heavy?: boolean
  revenge?: boolean
  claimed?: boolean
  wanted?: boolean
  bonus?: number
} & HitOrigin | { kind: 'theft'; item: 'rig' | 'relic' | Patch; rig?: Rig; relic?: Relic })

export type FeedRow = Headline & { tick: number; serial: number }

export function publish(match: Match, event: Headline) {
  match.feed.push({ ...event, tick: match.tick, serial: ++match.feedSerial })
  if (match.feed.length > rivalries.feedRows) match.feed.shift()
}

export function pushed(match: Match, by: string, target: string, launched = false) {
  if (by === target || !getOperator(match, by)) return
  const victim = getOperator(match, target)
  if (!victim || isDead(victim.vitals)) return
  if (launched) {
    measureLaunch(match, victim)
    victim.progress.stats.launch = { by, from: { ...victim.movement.position }, tick: match.tick }
  }
  if (match.status === 'live') {
    victim.progress.lastHitter = by
    victim.progress.lastHitAt = match.tick
  }
}

// Furthest straight-line displacement during a confirmed hostile launch, before landing or respawn.
export function measureLaunch(match: Match, victim: Operator) {
  const stats = victim.progress.stats
  const shot = stats.launch
  if (!shot) return
  const owner = getOperator(match, shot.by)?.progress.stats
  if (owner) owner.distance = Math.max(owner.distance, length(minus(victim.movement.position, shot.from)))
  if (isDead(victim.vitals) || match.tick - shot.tick >= ticks(rivalries.launchSeconds)
    || match.tick > shot.tick && victim.movement.grounded) delete stats.launch
}

// Fill the least stocked uncapped patch first. Rewards never consume the map RNG.
function reward(pilot: Operator, count: number) {
  let paid = 0
  while (paid < count) {
    const choices = [...patchIds].sort((a, b) => pilot.patches[a] - pilot.patches[b])
    if (!choices.some(patch => addPatches(pilot, patch, 1))) break
    paid++
  }
  return paid
}

export function recordDeath(match: Match, victim: Operator, damage: Damage) {
  const { source, delivery, weapon, ability, hazard, reflected, heavy, headshot } = damage
  const { stats, lastHitter, lastHitAt } = victim.progress
  measureLaunch(match, victim)
  const live = match.status === 'live'
  const finish = source === victim.id ? 'self' : delivery === 'environment'
    && (source === 'fall' || source === 'ring-out' || source === 'splat') ? source : undefined
  // Sumo already resolved its own ring-out credit. Only actual falls inherit a scramble push.
  let killer = live ? source : victim.life.killer
  if (live) {
    if (finish === 'fall' && lastHitter && lastHitAt !== undefined && match.tick - lastHitAt <= ticks(sumo.credit)) {
      const pusher = getOperator(match, lastHitter)
      if (pusher) {
        killer = victim.life.killer = pusher.id
        pusher.life.kills++
      }
    }
    delete victim.progress.lastHitter
    delete victim.progress.lastHitAt
  }
  const actor = killer && killer !== victim.id ? getOperator(match, killer) : undefined
  const row: Headline = { kind: 'ko', target: victim.id, actor: actor?.id, delivery, finish, weapon, ability, hazard,
    reflected: reflected || undefined, heavy, headshot }
  if (live && actor) {
    const rival = actor.progress.stats
    let count = 0
    if (rival.revengeOn === victim.id) {
      delete rival.revengeOn
      rival.paybacks++
      row.revenge = true
      count += rivalries.revengePatches
    }
    stats.revengeOn = actor.id
    if (victim.progress.streak >= match.rules.bountyThreshold) {
      row.claimed = true
      count += rivalries.bountyPatches
    }
    if (!isDead(actor.vitals) && actor.progress.streak + 1 === match.rules.bountyThreshold) row.wanted = true
    if (count) row.bonus = reward(actor, count)
  }
  publish(match, row)
  return actor
}

export type Award = { id: string; title: 'destruction' | 'launch' | 'comeback' | 'revenge'; value: number }

export function awards(match: Match, result: MatchResult) {
  const winners: Award[] = []
  const pilots = operators(match).sort((a, b) => match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat))
  function best(title: Award['title'], score: (pilot: Operator) => number) {
    let winner: Award | undefined
    for (const pilot of pilots) {
      const value = score(pilot)
      if (value > (winner?.value ?? 0)) winner = { title, id: pilot.id, value }
    }
    if (winner) winners.push(winner)
  }
  best('destruction', pilot => pilot.progress.stats.destruction)
  best('launch', pilot => Math.round(pilot.progress.stats.distance * 10) / 10)
  best('revenge', pilot => pilot.progress.stats.paybacks)
  best('comeback', pilot => {
    const place = result.placement.findIndex(rank => rank.id === pilot.id)
    return place < 0 ? 0 : (pilot.progress.stats.startRank ?? place) - place
  })
  return winners
}

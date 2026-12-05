import { operators, pickups, deliveries } from './world'
import { combatEntitySnapshotView, snapshotCombatEntities } from '../combat/entity-snapshot'
import { livingOpponents } from './boss'
import { isDead } from '../combat/rules'
import { pilotPoseView } from '../combat/presentation'
import type { Match } from './world'
import type { FfaState } from './ffa'
import { seconds } from '../combat/rules'
import { ranking } from './round'
import { supplyStates } from './loot'
import { TICK } from '../movement/tuning'
import { botReport } from './bot'
import type { MatchSnapshot, OperatorState } from './protocol'
import { pilotSnapshotView, snapshotPilot } from '../combat/combat-snapshot'

export function matchSnapshots(match: Match) {
  return captureSnapshots(match, true)
}

/** The callback encodes the shared state and per-seat state before returning. */
export function withMatchSnapshotViews(match: Match, encode: (snapshots: ReadonlyMap<string, MatchSnapshot>) => undefined) {
  encode(captureSnapshots(match, false))
}

function captureSnapshots(match: Match, detach: boolean) {
  const roster = operators(match)
  const ffa: FfaState = {
    round: match.round, status: match.status,
    remaining: match.status === 'lobby' ? 0 : seconds(match.endAt - match.tick),
    ready: [...match.votes], candidate: match.candidate, ranking: ranking(match),
    bossHealth: match.bossHealth, bossMaxHealth: match.bossMaxHealth, bossDamage: { ...match.bossDamage },
    ...(match.status === 'boss' && match.rules.bossMode === 'elimination' && { survivors: livingOpponents(match).length }),
    ...(match.bossResult && { result: match.bossResult }),
    experimentalAbilities: match.solo?.experimentalAbilities,
    pickups: pickups(match).map(({ owner: _owner, lockedUntil: _lock, ...pickup }) => pickup),
    supplies: supplyStates(match),
    deliveries: deliveries(match).map(({ id, release, releaseAt, approach, released }) => ({
      id, release, approach, time: (match.tick - releaseAt) * TICK, released,
    })),
    ...(match.debugBots && { bots: roster.flatMap(pilot => pilot.brain ? [botReport(pilot.brain, pilot)] : []) }),
  }
  const snapshots = buildSnapshots(match, ffa, roster, detach)
  match.notices.length = 0
  return snapshots
}

function buildSnapshots(match: Match, ffa: FfaState, roster: ReturnType<typeof operators>, detach: boolean): Map<string, MatchSnapshot> {
  const actorViews: OperatorState[] = roster.map(pilot => {
    const { id, ...view } = pilotPoseView(pilot)
    return { id, seat: pilot.seat, ...view,
      ...(pilot.life.spawnProtectedUntil > match.tick && { spawnProtectedUntil: pilot.life.spawnProtectedUntil }) }
  })
  const actors = detach ? structuredClone(actorViews) : actorViews
  const entities = detach ? snapshotCombatEntities(match) : combatEntitySnapshotView(match)
  const fractures = detach ? match.fractures?.map(part => ({ ...part })) : match.fractures
  const events = match.events.splice(0)
  const snapshots = new Map<string, MatchSnapshot>()
  for (const player of roster) {
    const { id } = player
    const shop = player.replies.splice(0)
    if (player.brain) continue
    snapshots.set(id, {
      tick: match.tick, ack: player.ack, self: detach ? snapshotPilot(player) : pilotSnapshotView(player), operators: actors,
      entities, fractures, events: events.filter(({ owner, event }) => owner === id || event.type !== 'hurt' && event.type !== 'hit'), shop,
      ffa: id === match.candidate && !isDead(player.vitals) && match.survivorReveal
        ? { ...ffa, survivorReveal: match.survivorReveal.filter(marker => roster.some(actor => actor.id === marker.id && !isDead(actor.vitals))) }
        : ffa, credits: player.progress.credits,
      progression: match.notices.filter(notice => !notice.owner || notice.owner === id).map(notice => notice.event),
    })
  }
  return snapshots
}

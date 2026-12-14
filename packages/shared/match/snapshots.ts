import { rivalries } from '../../content/match/ffa'
import { hospitalState } from './hospital'
import { treatment } from './services'
import { objective } from './objectives'
import { finalState } from './final'
import { fieldFog } from './field-events'
import { operators, pickups, deliveries } from './world'
import { combatEntitySnapshotView, snapshotCombatEntities } from '../combat/entity-snapshot'
import { pilotPoseView } from '../combat/presentation'
import type { Match } from './world'
import type { FfaState } from './ffa'
import { seconds, ticks } from '../combat/rules'
import { ranking } from './round'
import { supplyStates } from './loot'
import { prismState, strikeStates } from './prism'
import { barrage } from '../combat/orbital'
import { damagePercent } from '../combat/percent'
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
  const fog = fieldFog(match)
  const hospital = hospitalState(match)
  const events = match.status === 'live' && match.schedule?.runs.flatMap(run => {
    const definition = match.rules.fieldEvents[run.event]
    if (!run.site || !definition.announce || (run.phase !== 'warned' && run.phase !== 'running')) return []
    return [{ name: definition.name, position: { ...run.site.position }, warning: run.phase === 'warned' }]
  })
  const ffa: FfaState = {
    ...(!match.solo && (match.status === 'lobby' || match.status === 'countdown' || match.status === 'finished') && { capacity: match.map.seats.length }),
    ...(events && events.length && { events }),
    round: match.round, status: match.status,
    remaining: match.status === 'lobby' ? 0 : seconds(match.endAt - match.tick),
    ready: [...match.votes], ranking: ranking(match),
    ...((match.status === 'live' && match.tick >= match.revealAt || match.status === 'finalIntro' || match.status === 'final' || match.result)
      && { final: finalState(match) }),
    ...(match.result && { result: match.result }),
    pickups: pickups(match),
    supplies: supplyStates(match),
    deliveries: deliveries(match).map(({ id, release, releaseAt, approach, released }) => ({
      id, release, approach, time: (match.tick - releaseAt) * TICK, released,
    })),
    ...(hospital && { hospital }),
    ...(match.map.objectives && { objectives: structuredClone(match.entities.values(objective)) }),
    meteor: match.meteor && structuredClone(match.meteor),
    ...(fog && { fog }),
    prism: prismState(match),
    strikes: strikeStates(match),
    ...(match.debugBots && { bots: roster.flatMap(pilot => pilot.brain ? [botReport(pilot.brain, pilot)] : []) }),
  }
  const snapshots = buildSnapshots(match, ffa, roster, detach)
  match.notices.length = 0
  return snapshots
}

function buildSnapshots(match: Match, ffa: FfaState, roster: ReturnType<typeof operators>, detach: boolean): Map<string, MatchSnapshot> {
  const actorViews: OperatorState[] = roster.map(pilot => {
    const { id, ...view } = pilotPoseView(pilot)
    const held = match.entities.get(id, barrage)
    const percent = match.entities.get(id, damagePercent)
    return { id, seat: pilot.seat, ...view, patches: { ...pilot.patches }, armor: pilot.armor.value,
      ...(match.entities.get(id, treatment) && { treated: true }),
      ...(held && { barrage: held.charges, power: held.power }),
      ...(percent && { percent: Math.round(percent.value) }),
      ...(pilot.life.spawnProtectedUntil > match.tick && { spawnProtectedUntil: pilot.life.spawnProtectedUntil }) }
  })
  const actors = detach ? structuredClone(actorViews) : actorViews
  const entities = detach ? snapshotCombatEntities(match) : combatEntitySnapshotView(match)
  const fractures = detach ? match.fractures?.map(part => ({ ...part })) : match.fractures
  const events = match.events.splice(0)
  const snapshots = new Map<string, MatchSnapshot>()
  const feed = match.feed.filter(row => match.tick - row.tick < ticks(rivalries.feedSeconds))
  const pickupCues = match.notices.flatMap(notice => notice.pickup ? [notice.pickup] : [])
  for (const player of roster) {
    const { id } = player
    if (player.brain) continue
    snapshots.set(id, {
      tick: match.tick, ack: player.ack, self: detach ? snapshotPilot(player) : pilotSnapshotView(player), operators: actors,
      entities, fractures, holes: detach ? match.holes.map(hole => ({ ...hole })) : match.holes, events: events.filter(({ owner, event }) => owner === id || event.type !== 'hurt'),
      ffa,
      ...(feed.length && { feed }),
      ...(match.awards.length && { awards: match.awards }),
      ...(pickupCues.length && { pickupCues }),
      progression: match.notices.filter(notice => !notice.owner || notice.owner === id).map(notice => notice.event),
    })
  }
  return snapshots
}

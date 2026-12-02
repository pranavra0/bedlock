import { pilotView } from '../combat/presentation'
import type { Match } from './world'
import type { FfaState } from './ffa'
import { seconds } from '../combat/rules'
import { ranking } from './round'
import { supplyStates } from './loot'
import { TICK } from '../movement/tuning'
import { botReport } from './bot'
import type { MatchSnapshot, OperatorState } from './protocol'
import { snapshotPilot } from '../combat/combat-snapshot'

export function matchSnapshots(match: Match) {
  const { heat, volleyAt, boostAt, closeAt } = match.mechAttacks
  const ffa: FfaState = {
    round: match.round, status: match.status,
    remaining: match.status === 'lobby' ? 0 : seconds(match.endAt - match.tick),
    ready: [...match.votes], candidate: match.candidate, ranking: ranking(match),
    bossHealth: match.bossHealth, bossMaxHealth: match.bossMaxHealth, bossDamage: { ...match.bossDamage },
    mechHeat: heat,
    mechVolleyReady: Math.max(0, (volleyAt - match.tick) / 60),
    mechBoostReady: Math.max(0, (boostAt - match.tick) / 60),
    mechCloseReady: Math.max(0, (closeAt - match.tick) / 60),
    ...(match.bossResult && { result: match.bossResult }),
    experimentalAbilities: match.solo?.experimentalAbilities,
    pickups: [...match.loot.values()].map(({ expires: _expires, owner: _owner, lockedUntil: _lock, ...pickup }) => pickup),
    supplies: supplyStates(match),
    deliveries: match.deliveries.map(({ id, release, releaseAt, approach, released }) => ({
      id, release, approach, time: (match.tick - releaseAt) * TICK, released,
    })),
    ...(match.debugBots && { bots: [...match.pilots.values()].flatMap(pilot => pilot.brain ? [botReport(pilot.brain, pilot)] : []) }),
  }
  const snapshots = buildSnapshots(match, ffa)
  match.notices.length = 0
  return snapshots
}

function buildSnapshots(match: Match, ffa: FfaState): Map<string, MatchSnapshot> {
  const operators: OperatorState[] = [...match.pilots.values()].map(pilot => {
    const { id, ...view } = pilotView(pilot)
    return { id, seat: pilot.seat, ...view }
  })
  const fractures = match.fractures?.map(part => ({ ...part }))
  const events = match.events.splice(0)
  const snapshots = new Map<string, MatchSnapshot>()
  for (const [id, player] of match.pilots) {
    const shop = player.replies.splice(0)
    if (player.brain) continue
    snapshots.set(id, {
      tick: match.tick, ack: player.ack, self: snapshotPilot(player), operators,
      fractures, events: events.filter(({ owner, event }) => owner === id || event.type !== 'hurt' && event.type !== 'hit'), shop,
      ffa, credits: player.progress.credits,
      progression: match.notices.filter(notice => !notice.owner || notice.owner === id).map(notice => notice.event),
    })
  }
  return snapshots
}

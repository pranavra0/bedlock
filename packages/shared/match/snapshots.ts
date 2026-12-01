import { isDead } from "../combat/rules"
import { projectilesFor } from '../combat/world'
import type { Match } from './world'
import type { FfaState } from './ffa'
import { seconds } from '../combat/rules'
import { ranking } from './round'
import { supplyStates } from './loot'
import { TICK } from '../movement/tuning'
import { botReport } from './bot'
import type { MatchSnapshot, OperatorState } from './protocol'
import { chargingMelee, reloadRemaining } from '../combat/weapons'
import { activeSlot } from '../combat/pilot'
import { mirrorBarrier } from '../combat/casting'
import { guarding, recovering, knockedDown, knockdownAvailableAt } from '../combat/status'
import { snapshotPilot } from '../combat/combat-snapshot'

export function matchSnapshots(match: Match) {
  const ffa: FfaState = {
    round: match.round, status: match.status,
    remaining: match.status === 'lobby' ? 0 : seconds(match.endAt - match.tick),
    ready: [...match.votes], candidate: match.candidate, ranking: ranking(match),
    bossHealth: match.bossHealth, bossMaxHealth: match.bossMaxHealth, bossDamage: { ...match.bossDamage },
    mechHeat: match.mechHeat,
    mechVolleyReady: Math.max(0, (match.volleyAt - match.tick) / 60),
    mechBoostReady: Math.max(0, (match.boostAt - match.tick) / 60),
    mechCloseReady: Math.max(0, (match.closeAt - match.tick) / 60),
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
  const operators = [...match.pilots.values()].map((arena): OperatorState => ({
    id: arena.id, seat: arena.seat, position: arena.movement.position, velocity: arena.movement.velocity,
    height: arena.movement.height, grounded: arena.movement.grounded,
    aim: arena.aim.input, charging: chargingMelee(arena), reloading: reloadRemaining(arena) > 0,
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.life.revision,
    weapon: activeSlot(arena.weapon.arsenal).weapon, role: arena.role,
    rockets: projectilesFor(arena).launcher.map(rocket => ({ ...rocket })),
    abilities: projectilesFor(arena).ability.map(({ struck: _struck, ...projectile }) => projectile),
    mechRockets: projectilesFor(arena).mech.map(({ id, position, direction, distance, owner }) => ({ id, position, direction, distance, owner })),
    pad: arena.abilities.pad, gravity: arena.abilities.field, rail: isDead(arena.vitals) ? undefined : arena.abilities.rail,
    mirror: mirrorBarrier(arena), guarding: guarding(arena), recovering: recovering(arena), mark: arena.abilities.mark,
    landing: arena.abilities.landing, knockedDown: knockedDown(arena) && !isDead(arena.vitals), warps: arena.abilities.warps,
    knockdownAvailableAt: knockdownAvailableAt(arena),
  }))
  const events = match.events.splice(0)
  const snapshots = new Map<string, MatchSnapshot>()
  for (const [id, player] of match.pilots) {
    const shop = player.replies.splice(0)
    if (player.brain) continue
    snapshots.set(id, {
      tick: match.tick, ack: player.ack, self: snapshotPilot(player), operators,
      events: events.filter(({ owner, event }) => owner === id || event.type !== 'hurt' && event.type !== 'hit'), shop,
      ffa, credits: player.progress.credits,
      progression: match.notices.filter(notice => !notice.owner || notice.owner === id).map(notice => notice.event),
    })
  }
  return snapshots
}

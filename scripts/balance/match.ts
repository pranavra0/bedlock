import { ffaRules } from '../../packages/content/match/ffa'
import { finalIds, finals, type FinalId } from '../../packages/content/match/finals'
import { formOf } from '../../packages/content/weapons/pilot'
import { patchCap, patchIds, spillable } from '../../packages/content/patches/pilot'
import { rigIds } from '../../packages/content/rigs/pilot'
import { addPatches } from '../../packages/shared/combat/patches'
import { equipRig } from '../../packages/shared/combat/rig'
import { lifetime } from '../../packages/shared/combat/components'
import { ticks } from '../../packages/shared/combat/rules'
import { createBot } from '../../packages/shared/match/bot'
import type { BotDifficulty } from '../../packages/shared/match/ffa'
import type { SpillVerb } from '../../packages/shared/match/loot'
import { beginRound, ranking } from '../../packages/shared/match/round'
import { createMatch, disposeMatch, getOperator, joinMatch, operators, pickup, stepMatch, type Match } from '../../packages/shared/match/world'

export type BalanceMatch = ReturnType<typeof runMatch>

/**
 * Runs one seeded match, forcing `final` by zeroing the other finals' weights. With `deal`, the tick before the final
 * every pilot is given a rig in rotation (no rig counts as one), so each rig plays each final on comparable builds.
 * Patches over the dealt rig's caps are dropped without spilling.
 */
export function runMatch(seed: number, difficulty: BotDifficulty, round = 1, final: FinalId = 'sumo', deal = false,
  observeScramble?: (match: Match) => void) {
  const spills: Record<SpillVerb, number> = {
    damage: 0, launch: 0, spike: 0, parry: 0, death: 0, 'bounty death': 0, 'rig overflow': 0,
  }
  const finalWeights = Object.fromEntries(finalIds.map(id => [id, id === final ? 1 : 0])) as Record<FinalId, number>
  const damage = { melee: 0, weapon: 0, ability: 0, environment: 0 } as Record<string, number>
  const match = createMatch({ ...ffaRules, finalWeights }, undefined, round, seed, 'paradiso', verb => {
    if (match.status === 'live') spills[verb]++
  })
  try {
    if (match.map.seats.length !== 8) throw new Error('Balance harness requires eight Paradiso seats.')
    for (let seat = 0; seat < match.map.seats.length; seat++) {
      const id = `bot-${seat}`
      if (!joinMatch(match, id, seat)) throw new Error(`Could not seat ${id}.`)
      getOperator(match, id)!.brain = createBot(seat, seed, difficulty)
    }
    beginRound(match)
    const roster = operators(match)
    const scrambleEnd = match.endAt
    const revealTick = match.revealAt
    if (match.finalId !== final) throw new Error(`Seed ${seed} drew ${match.finalId}, not ${final}.`)
    const timeLimit = scrambleEnd + ticks(match.rules.finalIntro) + ticks(finals[final].duration) + 1
    const samples = []
    const firstGun = roster.map(() => 0)
    const pickCounts = Object.fromEntries(patchIds.map(kind => [kind, 0]))
    const rigPicks = Object.fromEntries(rigIds.map(rig => [rig, 0]))
    const expired = { positive: 0, down: 0, other: 0 }
    let leaderTicks = 0
    let liveDamage = 0
    let stolen = 0
    let reveal: ReturnType<typeof ranking> | undefined
    let builds: ReturnType<typeof captureBuilds> | undefined
    let nextExpiry = 1
    while (match.tick < timeLimit && match.status !== 'finished') {
      const live = match.status === 'live'
      // Combat expires these before collection. New pickups have later deadlines and advance nextId.
      if (live && match.tick + 1 >= nextExpiry) {
        nextExpiry = Infinity
        for (const [, item, life] of match.entities.query(pickup, lifetime)) {
          if (life.until <= match.tick + 1) expired[item.kind === 'allPatch' ? 'positive' : item.kind !== 'patch' ? 'other' : item.down ? 'down' : 'positive']++
          else nextExpiry = Math.min(nextExpiry, life.until)
        }
      }
      const nextId = match.nextId
      if (deal && live && match.tick + 1 === scrambleEnd) dealRigs()
      stepMatch(match)
      if (match.nextId !== nextId) nextExpiry = match.tick + 1
      if (live) {
        observeScramble?.(match)
        for (const [seat, pilot] of roster.entries()) {
          if (!firstGun[seat] && pilot.weaponControl.arsenal.slots.length > 1) firstGun[seat] = match.tick
        }
        for (const { event } of match.notices) {
          if (event.type === 'steal') stolen++
          if (event.type === 'pickup' && event.kind === 'patch' && !event.down) pickCounts[event.patch]++
          if (event.type === 'pickup' && event.kind === 'allPatch') for (const kind of patchIds) pickCounts[kind]++
          if (event.type === 'pickup' && event.kind === 'rig') rigPicks[event.rig]++
        }
        for (const { event } of match.events) {
          if (event.type === 'hit' && roster.some(pilot => pilot.id === event.target)) {
            liveDamage += event.amount
            damage[event.delivery ?? 'weapon'] = (damage[event.delivery ?? 'weapon'] ?? 0) + event.amount
          }
        }
        if (match.tick === revealTick) reveal = ranking(match)
        if (match.tick > revealTick && reveal && ranking(match)[0].id === reveal[0].id) leaderTicks++
        if (match.tick % ticks(30) === 0 || match.tick === scrambleEnd) {
          samples.push({ seconds: match.tick / ticks(1), totals: roster.map(pilot => spillable(pilot.patches)) })
        }
        if (match.tick === scrambleEnd) builds = captureBuilds()
      }
      // Live snapshot delivery drains both buffers. There are no snapshot clients in the harness.
      match.events.length = 0
      match.notices.length = 0
    }
    if (!reveal || !builds || !match.result) throw new Error(`Seed ${seed} did not finish the full match.`)
    return { seed, round, final, samples, firstGun, reveal, builds, leaderTicks, liveDamage, damage, spills, stolen, pickCounts, rigPicks, expired,
      result: match.result }

    function dealRigs() {
      const options = [undefined, ...rigIds]
      roster.forEach((pilot, seat) => {
        equipRig(pilot, options[(seat + seed + round) % options.length])
        for (const kind of patchIds) {
          const over = pilot.patches[kind] - patchCap(pilot.rig.id, kind)
          if (over > 0) addPatches(pilot, kind, -over)
        }
      })
    }

    function captureBuilds() {
      return roster.map(pilot => ({
        id: pilot.id, rig: pilot.rig.id ?? 'standard', patches: { ...pilot.patches }, positive: spillable(pilot.patches),
        capped: patchIds.filter(kind => pilot.patches[kind] >= patchCap(pilot.rig.id, kind)),
        kills: pilot.life.kills, deaths: pilot.life.deaths, recoveries: pilot.brain!.recoveries,
        weapons: pilot.weaponControl.arsenal.slots.map(slot => slot.weapon), form: formOf(Math.min(pilot.patches.drone, patchCap(pilot.rig.id, 'drone'))),
      }))
    }
  } finally {
    disposeMatch(match)
  }
}

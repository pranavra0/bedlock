import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { RelayMatch } from './match'
import { matchRules, type BotDifficulty } from '../../packages/shared/match/protocol'
import { ticks } from '../../packages/shared/combat/rules'

beforeAll(async () => { await RAPIER.init() })

class TestSolo extends RelayMatch {
  wallet(seat: number) { return [...this.operators.values()].find(player => player.seat === seat)!.arena.loadout.wallet }
}

function solo(seed: number, difficulty: BotDifficulty = 'Normal', bots = 7) {
  const match = new TestSolo(matchRules, { seed, bots, difficulty })
  match.startSolo('human')
  match.debugBots = true
  return match
}

describe('solo match', () => {
  it('starts live with the configured seats and reproduces a fixed sequence from the same seed', () => {
    const sample = (seed: number) => {
      const match = solo(seed, 'Easy', 3)
      try {
        const start = match.snapshots()
        expect([...start.keys()]).toEqual(['human'])
        expect(start.get('human')!.match!.status).toBe('live')
        expect(start.get('human')!.match!.seats.map(seat => seat.seat)).toEqual([0, 2, 4, 6])
        for (let i = 0; i < ticks(24); i++) {
          match.step()
          if (i % 12 === 0) match.snapshots()
        }
        return match.snapshots().get('human')!
      } finally { match.dispose() }
    }
    const first = sample(71)
    expect(sample(71)).toEqual(first)
    expect(sample(305).operators).not.toEqual(first.operators)
    expect(first.match!.seats.slice(1).every(seat => seat.bot && seat.equipment.length > 0)).toBe(true)
  })

  it.each([[37, 'Normal'], [528, 'Hard']] as const)(
    'completes seed %i on %s with independent combat, item builds and objective play', (seed, difficulty) => {
      const match = solo(seed, difficulty)
      try {
        const goals = new Set<string>()
        const movement = new Set<string>()
        const currencies = new Set<string>()
        const builds = new Set<string>()
        let sieges = 0
        let botKills = 0
        let falls = 0
        while (match.status === 'live' && match.tick <= ticks(matchRules.hardLimit)) {
          match.step()
          if (match.tick % 6) continue
          const snapshot = match.snapshots().get('human')!
          for (const player of snapshot.operators.slice(1)) {
            movement.add(player.mode)
            if (player.equipment.length > 1) builds.add(player.equipment.join(','))
            for (const [currency, amount] of Object.entries(match.wallet(player.seat))) {
              if (amount > 0) currencies.add(currency)
            }
          }
          for (const report of snapshot.match!.bots!) goals.add(report.intent)
          for (const event of snapshot.match!.events) {
            if (event.type === 'patronLost' && event.attacker) sieges++
          }
          for (const { event } of snapshot.events) {
            if (event.type === 'death' && event.point.y < -9) falls++
          }
          botKills = snapshot.match!.seats.slice(1).reduce((sum, seat) => sum + seat.kills, 0)
        }
        const final = match.snapshots().get('human')!.match!
        expect(final.status).toBe('finished')
        expect(final.winner).toBeGreaterThan(0)
        expect(final.elapsed).toBeLessThanOrEqual(matchRules.hardLimit)
        expect([...goals]).toEqual(expect.arrayContaining(['Shop', 'Collect', 'Hunt', 'Siege', 'Heal', 'Defend']))
        expect([...movement]).toEqual(expect.arrayContaining(['Launch', 'Grind', 'Dash', 'Slide']))
        expect(currencies).toEqual(new Set(['souls', 'essence', 'relics']))
        expect(builds.size).toBeGreaterThan(4)
        expect(sieges).toBeGreaterThan(0)
        expect(botKills).toBeGreaterThan(15)
        expect(falls).toBeLessThan(botKills)
      } finally { match.dispose() }
    }, 90000,
  )
})

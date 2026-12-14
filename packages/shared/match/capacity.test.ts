import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { arenaMaps, withCapacity } from '../../content/maps'
import { finalIds } from '../../content/match/finals'
import { plus, vec } from '../movement/math'
import { canPlace, stageSurface } from '../physics/stage'
import { finalSeat } from './final'
import { matchSnapshots } from './snapshots'
import { createMatch, disposeMatch, operators, startSolo, stepMatch } from './world'

beforeAll(async () => { await RAPIER.init() })

it('keeps expanded starts local to the requested match and separates pilots in every final', () => {
  const map = arenaMaps.paradiso
  expect(withCapacity(map, 16).seats).toHaveLength(16)
  expect(withCapacity(arenaMaps.sluice, 24)).toBe(arenaMaps.sluice)
  const match = createMatch(undefined, { bots: 23, difficulty: 'Hard', seed: 147 }, 1, undefined, 'paradiso')
  try {
    startSolo(match, 'player')
    expect(map.seats).toHaveLength(8)
    const pilots = operators(match)
    expect(pilots).toHaveLength(24)
    for (const { spawn } of map.extraSeats!) {
      const floor = stageSurface(match.terrain, plus(spawn, vec(0, 1)), vec(0, -1), 2)
      expect(floor?.timeOfImpact).toBeGreaterThanOrEqual(1)
      expect(floor?.timeOfImpact).toBeLessThan(1.05)
      expect(canPlace(match.terrain, plus(spawn, vec(0, 0.9)), 0.73)).toBe(true)
    }
    for (let tick = 0; tick < 10; tick++) stepMatch(match)
    expect(matchSnapshots(match).get('player')?.operators).toHaveLength(24)
    for (const id of finalIds) {
      match.finalId = id
      const starts = pilots.map(pilot => finalSeat(match, pilot).spawn)
      for (const [i, a] of starts.entries()) for (const b of starts.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.z - b.z), id).toBeGreaterThan(0.9)
      }
    }
  } finally { disposeMatch(match) }
})

import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { createMatch, disposeMatch, joinMatch, operators } from '../../shared/match/world'
import { length, minus } from '../../shared/movement/math'
import { groundPosition } from '../../shared/physics/stage'
import { arenaMaps, mapIds } from '.'

beforeAll(async () => { await RAPIER.init() })

it.each(mapIds)('seats a full %s match on distinct grounded seats', id => {
  const match = createMatch(undefined, undefined, 1, 5, id)
  try {
    expect(match.map).toBe(arenaMaps[id])
    const { seats } = match.map
    for (let seat = 0; seat < seats.length; seat++) expect(joinMatch(match, 'pilot-' + seat)).toBe(true)
    expect(joinMatch(match, 'extra')).toBe(false)
    expect(operators(match).map(pilot => pilot.seat)).toEqual(seats.map((_, index) => index))
    for (const [index, { spawn }] of seats.entries()) {
      const ground = groundPosition(match.terrain, spawn, 2)
      expect(ground, `seat ${index}`).toBeDefined()
      expect(Math.abs(ground!.y - spawn.y), `seat ${index}`).toBeLessThan(0.25)
      expect(match.map.contains(spawn)).toBe(true)
      for (const other of seats.slice(index + 1)) expect(length(minus(spawn, other.spawn))).toBeGreaterThan(4)
    }
    expect(match.fractures).toHaveLength(match.map.failures.length)
  } finally { disposeMatch(match) }
})

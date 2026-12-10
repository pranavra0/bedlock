import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { ffaRules } from '../../match/ffa'
import { ownership, transform } from '../../../shared/combat/components'
import { deflectFlight } from '../../../shared/combat/projectiles'
import { ticks } from '../../../shared/combat/rules'
import { beginRound } from '../../../shared/match/round'
import { matchSnapshots } from '../../../shared/match/snapshots'
import { createMatch, disposeMatch, joinMatch, stepMatch } from '../../../shared/match/world'
import { vec } from '../../../shared/movement/math'
import { colosseum } from './island'

beforeAll(async () => { await RAPIER.init() })

it('warns the lobby and sends a neutral, sword-battable field ball through the bowl', () => {
  const match = createMatch({ ...ffaRules, supplyInterval: 1000 }, undefined, 1, 24, 'paradiso')
  try {
    joinMatch(match, 'pilot-a')
    joinMatch(match, 'pilot-b')
    beginRound(match)
    match.prismAt = match.endAt
    const beat = match.map.fieldEvents![0]
    const start = match.endAt - Math.floor(ticks(ffaRules.duration) * (1 - beat.at))
    match.tick = start - ticks(5) - 1
    stepMatch(match)
    expect(matchSnapshots(match).get('pilot-a')!.progression).toContainEqual(expect.objectContaining({ type: 'fieldEvent', warning: true }))
    const ball = 'field-ball-0'
    expect(match.entities.has(ball)).toBe(false)

    match.tick = start - 1
    stepMatch(match)
    const snapshot = matchSnapshots(match).get('pilot-a')!
    expect(snapshot.progression).toContainEqual(expect.objectContaining({ type: 'fieldEvent', warning: false }))
    expect(snapshot.entities).toContainEqual(expect.objectContaining({ id: ball, flight: expect.anything() }))
    expect(match.entities.get(ball, ownership)).toEqual({})
    let reachedBowl = false
    for (let i = 0; i < ticks(3); i++) {
      stepMatch(match)
      const { x, y, z } = match.entities.get(ball, transform)!.position
      if (y < 3 && Math.hypot(x - colosseum.x, z - colosseum.z) < colosseum.inner) {
        reachedBowl = true
        break
      }
    }
    expect(reachedBowl).toBe(true)
    expect(deflectFlight(match, ball, 'pilot-b', vec(1))).toBe(true)
    expect(match.entities.get(ball, ownership)?.credit).toBe('pilot-b')
  } finally {
    disposeMatch(match)
  }
})

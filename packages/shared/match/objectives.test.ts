import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { patchIds } from '../../content/patches/pilot'
import { ticks } from '../combat/rules'
import { vec } from '../movement/math'
import { groundPosition } from '../physics/stage'
import { beginFinal } from './final'
import { advanceObjectives, objective } from './objectives'
import { beginRound } from './round'
import { matchSnapshots } from './snapshots'
import { createMatch, disposeMatch, joinMatch, operators } from './world'

beforeAll(async () => { await RAPIER.init() })

it('puts every objective and finish on the saved map and broadcasts steals and captures', () => {
  const match = createMatch(undefined, undefined, 1, 42, 'paradiso')
  try {
    joinMatch(match, 'a')
    joinMatch(match, 'b')
    beginRound(match)
    const sites = match.map.objectives!
    for (const { position, action } of sites) {
      for (const at of action.kind === 'carry' ? [position, action.goal] : [position]) {
        expect(groundPosition(match.terrain, at, 1)?.y, JSON.stringify(at)).toBeCloseTo(at.y + .12, 1)
      }
    }
    const [a, b] = operators(match)
    const { position, action, reward } = sites[0]
    if (action.kind !== 'carry') throw new Error('Missing flag')
    a.movement.position = b.movement.position = position
    advanceObjectives(match)
    const snap = matchSnapshots(match).get('b')!
    expect(snap.ffa.objectives![0].owner).toBe(a.id)
    expect(snap.progression).toContainEqual(expect.objectContaining({ type: 'objective', owner: a.id }))
    a.progress.lastGround = vec(0, 10)
    a.vitals.value = 0
    advanceObjectives(match)
    b.movement.position = a.progress.lastGround
    advanceObjectives(match)
    b.movement.position = action.goal
    advanceObjectives(match)
    advanceObjectives(match)
    expect(b.patches[patchIds[0]]).toBe(reward)
    expect(snap.ffa.objectives![0].owner).toBe(a.id)
    const flag = match.entities.values(objective)[0]
    match.tick = flag.readyAt!
    b.movement.position = position
    advanceObjectives(match)
    expect(flag.owner).toBe(b.id)
    b.progress.lastGround = vec(10, 20)
    b.vitals.value = 0
    advanceObjectives(match)
    expect(flag.dropped).toEqual(b.progress.lastGround)
    match.tick += ticks(action.returnAfter)
    advanceObjectives(match)
    expect(flag.dropped).toBeUndefined()
    beginFinal(match)
    expect(match.entities.values(objective)).toHaveLength(0)
  } finally { disposeMatch(match) }
})

it('pauses a contested hold, clears lost progress and pays only the sole occupant', () => {
  const match = createMatch(undefined, undefined, 1, 42, 'paradiso')
  try {
    joinMatch(match, 'a')
    joinMatch(match, 'b')
    beginRound(match)
    const [a, b] = operators(match)
    for (const state of match.entities.values(objective)) {
      const { position, action } = match.map.objectives![state.site]
      if (action.kind !== 'hold') continue
      a.movement.position = position
      advanceObjectives(match)
      b.movement.position = position
      advanceObjectives(match)
      expect(state.contested).toBe(true)
      expect(state.progress).toBe(1)
      a.movement.position = vec()
      for (let i = 1; i < ticks(action.seconds); i++) advanceObjectives(match)
      expect(state.readyAt).toBeUndefined()
      advanceObjectives(match)
      expect(state.readyAt).toBeGreaterThan(match.tick)
    }
    expect(a.patches[patchIds[0]]).toBe(0)
    expect(b.patches[patchIds[0]]).toBe(1)
  } finally { disposeMatch(match) }
})

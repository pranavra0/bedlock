import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { ffaRules } from '../../match/ffa'
import { fieldEventCatalog, tuneEvents } from '../../match/events'
import { triggerFieldEvent } from '../../../shared/match/field-events'
import { ownership, transform } from '../../../shared/combat/components'
import { deflectFlight } from '../../../shared/combat/projectiles'
import { ticks } from '../../../shared/combat/rules'
import { beginRound } from '../../../shared/match/round'
import { matchSnapshots } from '../../../shared/match/snapshots'
import { createMatch, deliveries, disposeMatch, joinMatch, stepMatch } from '../../../shared/match/world'
import { supplyStates } from '../../../shared/match/loot'
import { vec } from '../../../shared/movement/math'
import { colosseum } from './island'

beforeAll(async () => { await RAPIER.init() })

it('warns the lobby and sends a neutral, sword-battable field ball through the bowl', () => {
  const match = createMatch({ ...ffaRules, eventDraws: 0, fieldEvents: tuneEvents({ supplyDrop: { every: 1000 }, prism: { weight: 0 } }) },
    undefined, 1, 24, 'paradiso')
  try {
    joinMatch(match, 'pilot-a')
    joinMatch(match, 'pilot-b')
    beginRound(match)
    const run = triggerFieldEvent(match, 'dodgeballRun', match.tick + 1)
    stepMatch(match)
    expect(matchSnapshots(match).get('pilot-a')!.progression).toContainEqual(expect.objectContaining({ type: 'fieldEvent',
      name: 'Dodgeball Run: Colosseum', warning: true, seconds: fieldEventCatalog.dodgeballRun.lead }))
    expect(matchSnapshots(match).get('pilot-a')!.ffa.events).toContainEqual({
      name: 'Dodgeball Run', warning: true, position: run.site!.position,
    })
    const ball = 'field-ball-' + run.id
    expect(match.entities.has(ball)).toBe(false)

    match.tick = run.startAt - 1
    stepMatch(match)
    const snapshot = matchSnapshots(match).get('pilot-a')!
    expect(snapshot.progression).toContainEqual(expect.objectContaining({ type: 'fieldEvent', warning: false }))
    expect(snapshot.ffa.events).toContainEqual({ name: 'Dodgeball Run', warning: false, position: run.site!.position })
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

function paradisoMatch(rules: Partial<typeof ffaRules> = {}, seed = 24) {
  const match = createMatch({ ...ffaRules, ...rules }, undefined, 1, seed, 'paradiso')
  joinMatch(match, 'pilot-a')
  joinMatch(match, 'pilot-b')
  beginRound(match)
  return match
}

it('plans the same seeded scramble twice: every always-on event plus the drawn ones, each inside its window', () => {
  const plans = [0, 1].map(() => {
    const match = paradisoMatch({ eventDraws: 2 })
    try {
      return match.schedule!.runs.map(({ event, startAt, site }) => ({ event, startAt, site: site?.name }))
    } finally { disposeMatch(match) }
  })
  expect(plans[0]).toEqual(plans[1])
  const events = plans[0].map(run => run.event)
  expect(events.slice(0, 3)).toEqual(['supplyDrop', 'prism', 'heavensBell'])
  expect(new Set(events).size).toBe(5)
  expect(plans[0][2].startAt).toBe(ticks(fieldEventCatalog.heavensBell.first!))
  for (const run of plans[0].slice(3)) {
    const window = fieldEventCatalog[run.event].window!
    expect(run.startAt / ticks(ffaRules.duration)).toBeGreaterThanOrEqual(window[0] - 0.01)
    expect(run.startAt / ticks(ffaRules.duration)).toBeLessThanOrEqual(window[1] + 0.01)
  }
})

it('runs the meteor shower and the Prism at once, neither holding the other back', () => {
  const match = paradisoMatch({ eventDraws: 0, fieldEvents: tuneEvents({ supplyDrop: { every: 1000 }, prism: { weight: 0 } }) })
  try {
    const meteor = triggerFieldEvent(match, 'meteorShower', match.tick + 1)
    const prism = triggerFieldEvent(match, 'prism', match.tick + 1)
    for (let index = 0; index < ticks(fieldEventCatalog.meteorShower.lead) + 2; index++) stepMatch(match)
    expect([meteor.phase, prism.phase]).toEqual(['running', 'running'])
    expect(match.meteor).toBeDefined()
    expect(matchSnapshots(match).get('pilot-a')!.ffa.prism).toBeDefined()
  } finally { disposeMatch(match) }
})

it('replicates Fog Bank from the first active tick through the last, and clears it for the final', () => {
  const match = paradisoMatch({ eventDraws: 0 })
  try {
    const { duration, lead } = fieldEventCatalog.fogBank
    const run = triggerFieldEvent(match, 'fogBank', match.tick + 1)
    const fogAt = (tick: number) => {
      match.tick = tick - 1
      stepMatch(match)
      return matchSnapshots(match)
    }
    const warning = fogAt(run.warnAt).get('pilot-a')!
    expect(warning.progression).toContainEqual(expect.objectContaining({ type: 'fieldEvent', name: 'Fog Bank', warning: true, seconds: lead }))
    expect(warning.ffa.fog).toBeUndefined()

    const start = fogAt(run.startAt)
    const fog = start.get('pilot-a')!.ffa.fog!
    expect(fog).toMatchObject({ start: run.startAt, end: run.startAt + ticks(duration), fadeTicks: ticks(2) })
    expect(start.get('pilot-b')!.ffa.fog).toEqual(fog)
    expect(start.get('pilot-a')!.progression).toContainEqual(expect.objectContaining({ type: 'fieldEvent', name: 'Fog Bank', warning: false }))
    expect(fogAt(fog.end - 1).get('pilot-a')!.ffa.fog).toEqual(fog)
    expect(fogAt(fog.end).get('pilot-a')!.ffa.fog).toBeUndefined()

    const finalAt = match.endAt
    const late = triggerFieldEvent(match, 'fogBank', finalAt - ticks(8))
    fogAt(late.warnAt)
    expect(fogAt(late.startAt).get('pilot-a')!.ffa.fog?.end).toBe(finalAt)
    const intro = fogAt(finalAt).get('pilot-a')!.ffa
    expect(intro.status).toBe('finalIntro')
    expect(intro.fog).toBeUndefined()
    const final = fogAt(match.endAt).get('pilot-a')!.ffa
    expect(final.status).toBe('final')
    expect(final.fog).toBeUndefined()
  } finally { disposeMatch(match) }
})

it('sends a Supply Convoy: three dropships over one district, announced, from one content entry', () => {
  const match = paradisoMatch({ eventDraws: 0, fieldEvents: tuneEvents({ supplyDrop: { every: 1000 }, prism: { weight: 0 } }) })
  try {
    const run = triggerFieldEvent(match, 'supplyConvoy', match.tick + 1)
    stepMatch(match)
    expect(matchSnapshots(match).get('pilot-a')!.progression).toContainEqual(expect.objectContaining({
      type: 'fieldEvent', name: `Supply Convoy: ${run.site!.name}`, warning: true }))
    const convoy = deliveries(match)
    expect(convoy).toHaveLength(3)
    for (const delivery of convoy) {
      expect(delivery.releaseAt).toBe(run.startAt)
      expect(Math.hypot(delivery.ground.x - run.site!.position.x, delivery.ground.z - run.site!.position.z)).toBeLessThan(10)
    }
    match.tick = run.startAt - 1
    stepMatch(match)
    expect(supplyStates(match).filter(capsule => !capsule.crate)).toHaveLength(3)
  } finally { disposeMatch(match) }
})

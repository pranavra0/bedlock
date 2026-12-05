import { expect, it } from 'vitest'
import type { EntitySnapshot } from '../../packages/shared/combat/entity-snapshot'
import { spatialView } from '../../packages/shared/combat/presentation'
import { vec } from '../../packages/shared/movement/math'
import { captureEntityPresentation, interpolateEntities } from './entity-presentation'

it('holds detached render state in row order and steps across reflection discontinuities', () => {
  const origin = 'pilot'
  const owner = { origin, credit: origin }
  const rows: EntitySnapshot[] = [
    { id: 'field', ownership: owner, transform: { position: vec(1) }, lifetime: { until: 100 },
      radialForce: { radius: 5, strength: 2 } },
    { id: 'pad', ownership: owner, transform: { position: vec(2) }, lifetime: { until: 100 },
      redirectSurface: { direction: vec(0, 1), normal: vec(0, 1), radius: 2, speed: 5, reuse: 2, cue: 'bouncePad' } },
    { id: 'mirror', ownership: owner, transform: { position: vec(3) }, lifetime: { until: 100 },
      reflectSurface: { direction: vec(0, 0, -1), radius: 4, cue: 'mirror' } },
    ...['reflected', 'moving'].map((id): EntitySnapshot => ({
      id, ownership: owner, transform: { position: vec(0, 2) }, motion: { velocity: vec(10) },
      flight: { style: { kind: 'launcher' }, distance: 0, direction: vec(1) },
    })),
  ]
  const expected = structuredClone(spatialView(origin, rows))
  const captured = captureEntityPresentation(rows)
  rows[0].transform!.position.x = 9
  rows[1].redirectSurface!.direction.y = -1
  rows[2].reflectSurface!.direction.z = 1
  rows[3].flight!.discontinuity = { index: 1, point: vec(1, 2), distance: 1 }
  rows[3].ownership = { origin, credit: 'opponent' }
  for (const row of rows.slice(3)) {
    row.transform!.position.x = 2
    row.flight!.distance = 2
  }

  const start = captured.byOwner.get(origin)!
  expect(spatialView(origin, start)).toEqual(expected)
  const end = captureEntityPresentation(rows)
  const views = spatialView(origin, interpolateEntities(start, end.byId, 0.5))
  expect(views.rockets.map(({ id, position, distance }) => [id, position.x, distance])).toEqual([
    ['reflected', 0, 0], ['moving', 1, 1],
  ])
})

it('preserves a projectile expiry tick in remote presentation', () => {
  const rows: EntitySnapshot[] = [{ id: 'ball', ownership: { origin: 'pilot' }, transform: { position: vec() },
    lifetime: { until: 540 }, flight: { style: { kind: 'ability', ability: 'dodgeball' }, direction: vec(1), distance: 0 } }]
  const captured = captureEntityPresentation(rows)
  expect(spatialView('pilot', captured.byOwner.get('pilot')!).abilities[0].until).toBe(540)
})

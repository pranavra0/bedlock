import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { groundLoot } from '../../../shared/match/field-loot'
import { length, minus } from '../../../shared/movement/math'
import { rigIds } from '../../rigs/pilot'
import { arenaMaps } from '..'

let stage: RAPIER.World
const map = () => arenaMaps.paradiso
beforeAll(async () => {
  await RAPIER.init()
  stage = map().createStage()
})
afterAll(() => stage.free())

const layout = () => map().loot!
const grounds = (point: Parameters<typeof groundLoot>[2]) => Boolean(groundLoot(stage, map().contains, point))

it('lays its trails and crates on floors', () => {
  const points = layout().trails.flatMap(trail => trail.points)
  expect(points.filter(grounds).length / points.length).toBeGreaterThan(0.93)
  expect(layout().crates.filter(grounds).length / layout().crates.length).toBeGreaterThan(0.9)
})

it('grounds every rig, ability and healing site, with a stand for each rig', () => {
  for (const { position, rigs } of layout().rigStands) expect(grounds(position), rigs.join()).toBe(true)
  for (const { position } of layout().abilitySites) expect(grounds(position), JSON.stringify(position)).toBe(true)
  for (const site of layout().healing!.sites) expect(grounds(site), JSON.stringify(site)).toBe(true)
  for (const rig of rigIds) expect(layout().rigStands.filter(stand => stand.rigs.includes(rig)).length, rig).toBeGreaterThan(1)
})

it('puts a patch a few seconds from every start', () => {
  const points = layout().trails.flatMap(trail => trail.points).filter(grounds)
  for (const [index, { spawn }] of map().seats.entries()) {
    expect(Math.min(...points.map(point => length(minus(point, spawn)))), 'seat ' + index).toBeLessThan(32)
  }
})

it('supports the Skyline practice start, climbing trail and high crossing in the saved city', () => {
  const start = map().practice.excursions!['Sunburst Skyline'].spawn
  expect(grounds({ ...start, y: start.y + 0.6 })).toBe(true)
  const trails = layout().trails.filter(t => t.name.startsWith('Skyline') || ['West loft', 'East gallery'].includes(t.name))
  expect(trails).toHaveLength(4)
  for (const trail of trails) for (const point of trail.points) expect(grounds(point), trail.name).toBe(true)
})

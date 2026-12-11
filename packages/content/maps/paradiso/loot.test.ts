import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { groundLoot } from '../../../shared/match/field-loot'
import { length, minus } from '../../../shared/movement/math'
import { rigIds } from '../../rigs/pilot'
import { paradiso } from './island'

let stage: RAPIER.World
beforeAll(async () => {
  await RAPIER.init()
  stage = paradiso().map.createStage()
})
afterAll(() => stage.free())

const layout = () => paradiso().map.loot!
const grounds = (point: Parameters<typeof groundLoot>[2]) => Boolean(groundLoot(stage, paradiso().map.contains, point))

it('lays its trails and crates on floors', () => {
  const points = layout().trails.flatMap(trail => trail.points)
  expect(points.length).toBeGreaterThan(150)
  expect(points.filter(grounds).length / points.length).toBeGreaterThan(0.93)
  expect(layout().crates.filter(grounds).length / layout().crates.length).toBeGreaterThan(0.9)
})

it('grounds every rig stand and ability site, with a stand for each rig', () => {
  for (const { position, rigs } of layout().rigStands) expect(grounds(position), rigs.join()).toBe(true)
  for (const site of layout().abilitySites) expect(grounds(site), JSON.stringify(site)).toBe(true)
  for (const rig of rigIds) expect(layout().rigStands.filter(stand => stand.rigs.includes(rig)).length, rig).toBeGreaterThan(1)
})

it('puts a patch a few seconds from every start', () => {
  const points = layout().trails.flatMap(trail => trail.points).filter(grounds)
  for (const [index, { spawn }] of paradiso().map.seats.entries()) {
    expect(Math.min(...points.map(point => length(minus(point, spawn)))), 'seat ' + index).toBeLessThan(32)
  }
})

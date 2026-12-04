import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import { stageShapeSweeps, terrainQueries, upright } from '../../packages/shared/physics/stage-queries'
import { capacity } from './server'
import { distribution } from './statistics'

await RAPIER.init()
const reused = stageShapeSweeps.cast
const stock: typeof reused = (world, origin, direction, shape, margin, distance, stop, exclude) =>
  world.castShape(origin, upright, direction, shape, margin, distance, stop, undefined, terrainQueries, exclude)

let checked = 0
stageShapeSweeps.cast = (...args) => {
  const candidate = reused(...args)
  assert.deepEqual(candidate, stock(...args))
  checked++
  return candidate
}
const samples = { stock: [] as number[], reused: [] as number[] }
const modes = { stock, reused }
try {
  capacity(1200)
  for (const mode of Object.values(modes)) {
    stageShapeSweeps.cast = mode
    capacity(600)
  }
  for (let trial = 0; trial < 10; trial++) {
    const order = trial % 2 ? ['reused', 'stock'] as const : ['stock', 'reused'] as const
    for (const mode of order) {
      stageShapeSweeps.cast = modes[mode]
      samples[mode].push(...capacity(900).map(run => run.singleCoreCpuTicksPerSecond))
    }
  }
} finally {
  stageShapeSweeps.cast = reused
}
console.log(JSON.stringify({ checked, stock: distribution(samples.stock), reused: distribution(samples.reused), samples }, null, 2))

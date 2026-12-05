import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import { stageRays, stageShapeSweeps, terrainQueries, upright } from '../../packages/shared/physics/stage-queries'
import { capacity } from './server'
import { distribution } from './statistics'

await RAPIER.init()
const reused = { shape: stageShapeSweeps.cast, ray: stageRays.cast, normal: stageRays.castAndGetNormal }
const stock: typeof reused = {
  shape: (world, origin, direction, shape, margin, distance, stop, exclude) =>
    world.castShape(origin, upright, direction, shape, margin, distance, stop, undefined, terrainQueries, exclude),
  ray: (world, origin, direction, distance, solid = true) =>
    world.castRay(new RAPIER.Ray(origin, direction), distance, solid, undefined, terrainQueries),
  normal: (world, origin, direction, distance, solid, exclude) =>
    world.castRayAndGetNormal(new RAPIER.Ray(origin, direction), distance, solid, undefined, terrainQueries, exclude),
}
function activate(methods: typeof reused) {
  stageShapeSweeps.cast = methods.shape
  stageRays.cast = methods.ray
  stageRays.castAndGetNormal = methods.normal
}

const checked = { shape: 0, ray: 0, normal: 0 }
activate({
  shape: (...args) => {
    const candidate = reused.shape(...args)
    assert.deepEqual(candidate, stock.shape(...args))
    checked.shape++
    return candidate
  },
  ray: (...args) => {
    const candidate = reused.ray(...args)
    assert.deepEqual(candidate, stock.ray(...args))
    checked.ray++
    return candidate
  },
  normal: (...args) => {
    const candidate = reused.normal(...args)
    assert.deepEqual(candidate, stock.normal(...args))
    checked.normal++
    return candidate
  },
})
const samples = { stock: [] as number[], reused: [] as number[] }
const modes = { stock, reused }
try {
  capacity(1200)
  for (const mode of Object.values(modes)) {
    activate(mode)
    capacity(600)
  }
  for (let trial = 0; trial < 10; trial++) {
    const order = trial % 2 ? ['reused', 'stock'] as const : ['stock', 'reused'] as const
    for (const mode of order) {
      activate(modes[mode])
      samples[mode].push(...capacity(900).map(run => run.singleCoreCpuTicksPerSecond))
    }
  }
} finally {
  activate(reused)
}
console.log(JSON.stringify({ checked, stock: distribution(samples.stock), reused: distribution(samples.reused), samples }, null, 2))

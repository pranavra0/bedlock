import RAPIER from '@dimforge/rapier3d-compat'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { createStage, stageTemplate } from '../../packages/shared/physics/stage'
import { distribution } from './statistics'

await RAPIER.init()
const buildsPerTrial = 40
const restore = stageTemplate(sluiceSolids)
const rebuild = () => createStage(sluiceSolids)
const samples = { rebuild: [] as number[], restore: [] as number[] }
const builders = { rebuild, restore }

function measure(create: () => RAPIER.World) {
  const start = performance.now()
  for (let index = 0; index < buildsPerTrial; index++) create().free()
  return (performance.now() - start) / buildsPerTrial
}

measure(rebuild)
measure(restore)
for (let trial = 0; trial < 12; trial++) {
  for (const mode of trial % 2 ? ['restore', 'rebuild'] as const : ['rebuild', 'restore'] as const) {
    samples[mode].push(measure(builders[mode]))
  }
}
console.log(JSON.stringify({ millisecondsPerWorld: {
  rebuild: distribution(samples.rebuild), restore: distribution(samples.restore),
}, samples }, null, 2))

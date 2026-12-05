import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import RAPIER from '@dimforge/rapier3d-compat'
import { Entities } from '../../packages/shared/ecs/world'
import { capacity } from './server'
import { distribution } from './statistics'

const revision = process.argv[2] ?? '3173ace'
const temporary = await mkdtemp(fileURLToPath(new URL('.registry-reference-', import.meta.url)))
const current = Entities.prototype.query
try {
  const path = join(temporary, 'world.ts')
  await writeFile(path, execFileSync('git', ['show', revision + ':packages/shared/ecs/world.ts']))
  const { Entities: Reference } = await import(pathToFileURL(path).href) as typeof import('../../packages/shared/ecs/world')
  const methods = { reference: Reference.prototype.query as typeof current, current }
  const samples = { reference: [] as number[], current: [] as number[] }
  await RAPIER.init()
  for (const method of Object.values(methods)) {
    Entities.prototype.query = method
    capacity(360)
  }
  for (let trial = 0; trial < 4; trial++) {
    for (const name of trial % 2 ? ['current', 'reference'] as const : ['reference', 'current'] as const) {
      Entities.prototype.query = methods[name]
      samples[name].push(...capacity(600).map(run => run.singleCoreCpuTicksPerSecond))
    }
  }
  console.log(JSON.stringify({ reference: distribution(samples.reference), current: distribution(samples.current), samples }, null, 2))
} finally {
  Entities.prototype.query = current
  await rm(temporary, { recursive: true, force: true })
}

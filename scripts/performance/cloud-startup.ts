import { deepStrictEqual } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeCloudBanks } from '../../apps/client/environment/clouds'
import { distribution } from './statistics'

const revision = process.argv[2] ?? '3173ace'
const directory = await mkdtemp(fileURLToPath(new URL('.cloud-reference-', import.meta.url)))
try {
  for (const filename of ['clouds.ts', 'palette.ts']) {
    const original = execFileSync('git', ['show', revision + ':apps/client/environment/' + filename])
    await writeFile(join(directory, filename), original)
  }
  const { makeCloudBanks: reference } = await import(pathToFileURL(join(directory, 'clouds.ts')).href) as
    typeof import('../../apps/client/environment/clouds')
  const before = reference()
  const after = makeCloudBanks()
  deepStrictEqual(after.index?.array, before.index?.array)
  deepStrictEqual(Object.keys(after.attributes), Object.keys(before.attributes))
  for (const name of Object.keys(before.attributes)) {
    deepStrictEqual(after.getAttribute(name).array, before.getAttribute(name).array, name)
  }
  console.log('Identical cloud indices and attributes for', (before.index?.count ?? 0) / 3, 'triangles')
  before.dispose()
  after.dispose()

  const methods = [reference, makeCloudBanks]
  const samples: [number[], number[]] = [[], []]
  for (let trial = -4; trial < 30; trial++) {
    const first = Math.abs(trial % 2)
    for (const index of [first, 1 - first]) {
      const start = performance.now()
      const geometry = methods[index]()
      if (trial >= 0) samples[index].push(performance.now() - start)
      geometry.dispose()
    }
  }
  console.log(JSON.stringify({ revision, referenceMs: distribution(samples[0]), candidateMs: distribution(samples[1]) }, null, 2))
} finally {
  await rm(directory, { recursive: true, force: true })
}

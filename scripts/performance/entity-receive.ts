import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import { captureEntityPresentation } from '../../apps/client/entity-presentation'
import { launcherFlight } from '../../packages/content/weapons/pilot'
import { transform } from '../../packages/shared/combat/components'
import { installCombatEntities, restoreCombatEntities, snapshotCombatEntities } from '../../packages/shared/combat/entity-snapshot'
import { spatialView } from '../../packages/shared/combat/presentation'
import { spawnFlight } from '../../packages/shared/combat/projectiles'
import { createCombatWorld, disposeCombatWorld } from '../../packages/shared/combat/world'
import { vec } from '../../packages/shared/movement/math'
import { distribution } from './statistics'

await RAPIER.init()
for (const count of [0, 32, 128]) {
  const source = createCombatWorld([])
  const target = createCombatWorld([])
  try {
    for (let index = 0; index < count; index++) {
      spawnFlight(source, 'probe-' + index, vec(index % 8, 5, Math.floor(index / 8)), vec(0, 0, -1),
        launcherFlight, { kind: 'launcher' }, { origin: 'peer', credit: 'peer' })
    }
    const rows = snapshotCombatEntities(source)
    const expected = spatialView('peer', rows)
    const view = captureEntityPresentation(rows)
    assert.deepEqual(spatialView('peer', view.byOwner.get('peer') ?? []), expected)
    installCombatEntities(target, rows, 'peer')
    assert.deepEqual(snapshotCombatEntities(target), rows)

    if (count) {
      const savedView = JSON.stringify(expected)
      const first = target.entities.get(rows[0].id, transform)!
      first.position.x++
      assert.equal(JSON.stringify(spatialView('peer', view.byOwner.get('peer')!)), savedView)
    }

    const measurements = { reference: [] as number[], indexed: [] as number[] }
    const receive = {
      reference: () => {
        restoreCombatEntities(target, rows, 'peer')
      },
      indexed: () => {
        const presentation = captureEntityPresentation(rows)
        installCombatEntities(target, rows, 'peer')
        return presentation
      },
    }
    for (const run of Object.values(receive)) for (let index = 0; index < 120; index++) run()
    for (let trial = 0; trial < 12; trial++) {
      const order = trial % 2 ? ['indexed', 'reference'] as const : ['reference', 'indexed'] as const
      for (const mode of order) {
        const start = performance.now()
        for (let index = 0; index < 180; index++) receive[mode]()
        measurements[mode].push((performance.now() - start) * 1000 / 180)
      }
    }
    console.log(JSON.stringify({ count, referenceMicroseconds: distribution(measurements.reference),
      indexedMicroseconds: distribution(measurements.indexed), originalRowsBytes: Buffer.byteLength(JSON.stringify(rows)),
      indexedRowsBytes: Buffer.byteLength(JSON.stringify([...view.byId.values()])), measurements }))
  } finally {
    disposeCombatWorld(source)
    disposeCombatWorld(target)
  }
}

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { getMessageBytes, Protocol } from '@colyseus/core'
import RAPIER from '@dimforge/rapier3d-compat'
import { matchSnapshots, withMatchSnapshotViews } from '../../packages/shared/match/snapshots'
import type { MatchSnapshot } from '../../packages/shared/match/protocol'
import { launcherFlight } from '../../packages/content/weapons/pilot'
import { spawnFlight } from '../../packages/shared/combat/projectiles'
import { createMatch, disposeMatch, joinMatch, type Match } from '../../packages/shared/match/world'
import { vec } from '../../packages/shared/movement/math'
import { capacity } from './server'
import { distribution } from './statistics'

await RAPIER.init()
type Encode = (snapshots: ReadonlyMap<string, MatchSnapshot>) => undefined
const capture = {
  reference: (match: Match, encode: Encode) => encode(matchSnapshots(match)),
  liveView: withMatchSnapshotViews,
}
let digest: ReturnType<typeof createHash> | undefined
let snapshotWork = 0
let snapshotCount = 0
function encode(snapshots: ReadonlyMap<string, MatchSnapshot>) {
  for (const snapshot of snapshots.values()) {
    const bytes = getMessageBytes.raw(Protocol.ROOM_DATA, 'snapshot', snapshot)
    digest?.update(bytes)
  }
  return undefined
}
const modes = ['reference', 'liveView'] as const
const hashes = modes.map(mode => {
  digest = createHash('sha256')
  capacity(900, match => capture[mode](match, encode))
  return digest.digest('hex')
})
assert.equal(hashes[0], hashes[1])
digest = undefined

const samples = {
  reference: { ticksPerSecond: [] as number[], snapshotAndEncodeMs: [] as number[] },
  liveView: { ticksPerSecond: [] as number[], snapshotAndEncodeMs: [] as number[] },
}
for (let trial = 0; trial < 8; trial++) {
  for (const mode of trial % 2 ? ['liveView', 'reference'] as const : modes) {
    snapshotWork = snapshotCount = 0
    const results = capacity(900, match => {
      const start = performance.now()
      capture[mode](match, encode)
      snapshotWork += performance.now() - start
      snapshotCount++
    })
    samples[mode].ticksPerSecond.push(...results.map(run => run.singleCoreCpuTicksPerSecond))
    samples[mode].snapshotAndEncodeMs.push(snapshotWork / snapshotCount)
  }
}
const dense = createMatch()
const denseCapture = { reference: [] as number[], liveView: [] as number[] }
try {
  for (let seat = 0; seat < 8; seat++) joinMatch(dense, 'peer-' + seat, seat)
  for (let index = 0; index < 128; index++) {
    const owner = 'peer-' + index % 8
    spawnFlight(dense, 'flight-' + index, vec(index % 8, 5, Math.floor(index / 8)), vec(0, 0, -1),
      launcherFlight, { kind: 'launcher' }, { origin: owner, credit: owner })
  }
  const hashes = modes.map(mode => {
    digest = createHash('sha256')
    capture[mode](dense, encode)
    return digest.digest('hex')
  })
  assert.equal(hashes[0], hashes[1])
  digest = undefined
  for (let trial = 0; trial < 12; trial++) {
    for (const mode of trial % 2 ? ['liveView', 'reference'] as const : modes) {
      const start = performance.now()
      for (let index = 0; index < 120; index++) capture[mode](dense, () => undefined)
      denseCapture[mode].push((performance.now() - start) / 120)
    }
  }
} finally {
  disposeMatch(dense)
}

console.log(JSON.stringify({
  wireHash: hashes[0], samples,
  denseCaptureMs: { reference: distribution(denseCapture.reference), liveView: distribution(denseCapture.liveView) },
  referenceTicks: distribution(samples.reference.ticksPerSecond), liveViewTicks: distribution(samples.liveView.ticksPerSecond),
  referenceSnapshotMs: distribution(samples.reference.snapshotAndEncodeMs), liveViewSnapshotMs: distribution(samples.liveView.snapshotAndEncodeMs),
}, null, 2))

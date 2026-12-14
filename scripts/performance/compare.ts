import { readFile } from 'node:fs/promises'

type Samples = { p50: number; p95: number; mean: number }
interface Replay {
  fps: number
  frameMs: Samples
  cpuFrameMs: Samples
  presentationFrameMs: Samples
  gpuFrameMs: Samples | null
  trace: string
}

interface Report {
  hardware: unknown
  device: unknown
  configuration: Record<string, unknown>
  scenarios: Record<string, Replay[]>
}

const [beforePath = 'PERF_BASELINE.json', afterPath = 'PERF_BEST.json'] = process.argv.slice(2)
const [before, after] = await Promise.all([beforePath, afterPath].map(async path =>
  JSON.parse(await readFile(path, 'utf8')) as Report))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
for (const field of ['map', 'viewport', 'quality', 'count', 'warmup', 'throttle', 'nominalReplayHz']) {
  if (!same(before.configuration[field], after.configuration[field])) throw new Error('Different configuration for ' + field)
}
if (!same(before.device, after.device) || !same(before.hardware, after.hardware)) {
  throw new Error('Reports were collected on different hardware or browser settings.')
}
function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2
}
function summary(replays: readonly Replay[], value: (n: Replay) => number | undefined) {
  const samples = replays.flatMap(replay => value(replay) ?? [])
  if (!samples.length) return '—'
  const range = [Math.min(...samples), Math.max(...samples)].map(number => number.toFixed(2)).join('–')
  return median(samples).toFixed(2) + ' [' + range + ']'
}
let divergence = false
const rows = Object.entries(after.scenarios).flatMap(([name, candidate]) => {
  const reference = before.scenarios[name]
  if (!reference) return []
  const traces = new Set([...reference, ...candidate].map(replay => replay.trace))
  if (traces.size !== 1) divergence = true
  const fps = (trial: Replay) => trial.fps
  const cpu = (trial: Replay) => trial.cpuFrameMs.mean
  const gpu = (trial: Replay) => trial.gpuFrameMs?.mean
  const p95 = (trial: Replay) => trial.frameMs.p95
  return [{ scenario: name, traces: traces.size === 1 ? 'match' : 'differ',
    'FPS before': summary(reference, fps), 'FPS after': summary(candidate, fps),
    'CPU ms before': summary(reference, cpu), 'CPU ms after': summary(candidate, cpu),
    'GPU ms before': summary(reference, gpu), 'GPU ms after': summary(candidate, gpu),
    'P95 ms before': summary(reference, p95), 'P95 ms after': summary(candidate, p95) }]
})
if (!rows.length) throw new Error('The reports have no overlapping scenarios.')
console.table(rows)
if (divergence) process.exitCode = 1

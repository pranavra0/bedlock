import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { cpus, platform, release, tmpdir, totalmem } from 'node:os'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { Server } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import RAPIER from '@dimforge/rapier3d-compat'
import { staticAssets } from '../../apps/server/static-assets'
import { chromium, type CDPSession, type Page } from 'playwright'
import { build } from 'vite'
import { browserLaunch } from '../browser-launch'
import { arenaMaps } from '../../packages/content/maps'
import { islandScenarios, scenarios } from './scenarios'
import { BenchmarkRoom, capacity, downlinkJitter, FFA_ROOM, joinPeers, simulationWork, tickWork } from './server'
import { distribution } from './statistics'

const { values: flags } = parseArgs({ options: {
  map: { type: 'string', default: 'paradiso' },
  out: { type: 'string', default: 'PERF_BEST.json' },
  trials: { type: 'string', default: '3' },
  frames: { type: 'string', default: '240' },
  warmup: { type: 'string', default: '90' },
  quality: { type: 'string', default: 'high' },
  width: { type: 'string', default: '960' },
  scenes: { type: 'string' },
  software: { type: 'boolean' },
  headless: { type: 'boolean' },
  network: { type: 'boolean', default: true, negative: true },
  cpu: { type: 'string', default: '1' },
  artifacts: { type: 'string' },
  profile: { type: 'boolean' },
  'trace-state': { type: 'boolean' },
  'retained-heap': { type: 'boolean' },
}, allowNegative: true })
const trials = Number(flags.trials)
const count = Number(flags.frames)
const warmup = Number(flags.warmup)
const width = Number(flags.width)
const throttle = Number(flags.cpu)
const viewport = { width, height: Math.round(width * 0.5625) }
if (flags.map !== 'sluice' && flags.map !== 'paradiso') throw new Error('Unknown map.')
const map = flags.map
const suite = map === 'paradiso' ? islandScenarios(arenaMaps.paradiso.seats) : scenarios
const selected = suite.filter(scene => !flags.scenes || flags.scenes.split(',').includes(scene.name))
if (![trials, count, width, throttle].every(value => Number.isInteger(value) && value > 0)
  || !Number.isInteger(warmup) || warmup < 0 || !['low', 'medium', 'high'].includes(flags.quality!)) {
  throw new Error('Invalid trial count, frame count, warmup, width, throttle, or quality.')
}
if (flags.scenes && selected.length !== new Set(flags.scenes.split(',')).size) throw new Error('Unknown benchmark scenario.')
if ((flags.profile || flags['trace-state']) && !flags.artifacts) {
  throw new Error('--profile and --trace-state require --artifacts.')
}

const output = resolve(flags.out!)
const dist = await mkdtemp(join(tmpdir(), 'bedlock-perf-'))
await build({ mode: 'benchmark', build: { outDir: dist, emptyOutDir: true } })
await RAPIER.init()
const transport = new WebSocketTransport({ maxPayload: 4096 })
const server = new Server({ transport, greet: false, gracefullyShutdown: false,
  express: app => { app.use(staticAssets(dist, { etag: true, maxAge: 3600000 })) } })
server.define(FFA_ROOM, BenchmarkRoom)
await server.listen(0, '127.0.0.1')
const origin = 'http://127.0.0.1:' + (transport.server!.address() as AddressInfo).port
if (flags.artifacts) await mkdir(flags.artifacts, { recursive: true })
const launch = browserLaunch(Boolean(flags.software))
const browser = await chromium.launch({ ...launch, headless: Boolean(flags.headless) })
const errors: string[] = []
const profileDir = flags.artifacts
type Reading = ReturnType<NonNullable<Window['bedlockBenchmark']>['stop']>

function readingsPerSecond(reading: Reading) {
  const intervals = reading.frames.slice(1)
  const duration = intervals.reduce((sum, frame) => sum + frame.interval, 0)
  return duration ? (1000 * intervals.length / duration).toFixed(1) : 'unavailable'
}

function summarize(reading: Reading) {
  const interval = distribution(reading.frames.map(frame => frame.interval).filter(Boolean))
  return {
    fps: interval ? 1000 / interval.mean : null, frameMs: interval,
    cpuFrameMs: distribution(reading.frames.map(frame => frame.cpu)),
    simulationFrameMs: distribution(reading.frames.map(frame => frame.simulation)),
    presentationFrameMs: distribution(reading.frames.map(frame => frame.presentation)),
    renderCpuMs: distribution(reading.frames.map(frame => frame.render)),
    gpuFrameMs: distribution(reading.gpu),
    drawCalls: distribution(reading.frames.map(frame => frame.draws)),
    triangles: distribution(reading.frames.map(frame => frame.triangles)),
    shaderSwitches: distribution(reading.frames.map(frame => frame.shaderSwitches)),
    workMs: Object.fromEntries(Object.entries(reading.work).map(([name, data]) => [name, distribution(data)])),
    resources: reading.resources,
  }
}

async function metrics(cdp: CDPSession) {
  const response = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(response.metrics.map(({ name, value }) => [name, value]))
}

async function retainedHeap(cdp: CDPSession) {
  if (!flags['retained-heap']) return undefined
  await cdp.send('HeapProfiler.collectGarbage')
  return (await cdp.send('Runtime.getHeapUsage')).usedSize
}

function usage(before: Record<string, number>, after: Record<string, number>) {
  return {
    mainThreadUtilization: (after.TaskDuration - before.TaskDuration) / (after.Timestamp - before.Timestamp),
    heapBeforeBytes: before.JSHeapUsedSize, heapAfterBytes: after.JSHeapUsedSize,
  }
}

async function open(capture: boolean) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: 'no-preference' })
  try {
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.addInitScript(() => {
      let seed = 147
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 4294967296
      }
    })
    const start = performance.now()
    await page.goto(origin + '/?map=' + map + '&quality=' + flags.quality + (capture ? '&capture' : ''), { waitUntil: 'load' })
    await page.waitForFunction(() => Boolean(window.bedlockBenchmark), undefined, { timeout: 120000 })
    const readyMs = performance.now() - start
    const navigation = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
      const assets = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
      return { domContentLoadedMs: nav.domContentLoadedEventEnd, loadMs: nav.loadEventEnd,
        assetCount: assets.length, assetEndMs: Math.max(0, ...assets.map(asset => asset.responseEnd)),
        assetTransferBytes: assets.reduce((sum, asset) => sum + asset.transferSize, 0) }
    })
    return { context, page, cdp, startup: { readyMs, ...navigation } }
  } catch (error) {
    await context.close()
    throw error
  }
}

async function optionalProfile(cdp: CDPSession, action: () => Promise<void>, path: string) {
  if (!flags.profile) return null
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 32768,
    includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true })
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
  await cdp.send('Profiler.start')
  const events: { name: string; ph?: string; ts?: number; dur?: number; tid?: number; args?: unknown }[] = []
  const collect = (batch: { value: unknown[] }) => { events.push(...batch.value as typeof events) }
  cdp.on('Tracing.dataCollected', collect)
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,v8,disabled-by-default-v8.gc' })
  await action()
  const traceDone = new Promise<void>(resolve => cdp.once('Tracing.tracingComplete', () => resolve()))
  await cdp.send('Tracing.end')
  await traceDone
  cdp.off('Tracing.dataCollected', collect)
  const { profile: cpuProfile } = await cdp.send('Profiler.stop')
  const { profile: heapProfile } = await cdp.send('HeapProfiler.stopSampling')
  await writeFile(path + '.cpuprofile', JSON.stringify(cpuProfile))
  await writeFile(path + '.heapprofile', JSON.stringify(heapProfile))
  await writeFile(path + '.trace.json', JSON.stringify({ traceEvents: events }))
  const gc = events.filter(event => event.ph === 'X' && ['MinorGC', 'MajorGC'].includes(event.name))
  return { sampledAllocationBytes: heapProfile.samples.reduce((sum, sample) => sum + sample.size, 0),
    gcCount: gc.length, gcMs: distribution(gc.map(event => (event.dur ?? 0) / 1000)) }
}

async function replay(page: Page, scene: typeof scenarios[number], measured: boolean, frameCount = count) {
  return page.evaluate(async ({ frames, setup, warmup, rematchEvery, measured }) => {
    const capture = window.bedlockCapture!
    capture.start(setup)
    const reports: unknown[] = []
    for (let index = -warmup; index < frames.length; index++) {
      if (index === 0 && measured) window.bedlockBenchmark!.start()
      if (rematchEvery && index > 0 && index % rematchEvery === 0) capture.start(setup)
      const report = await new Promise<ReturnType<typeof capture.frame>>(resolve =>
        requestAnimationFrame(() => resolve(capture.frame(frames[index] ?? frames[0]))))
      if (index >= 0 && measured) reports.push([report.tick, report.actors, report.fractures, report.events])
    }
    return { reports, reading: measured ? window.bedlockBenchmark!.stop() : undefined }
  }, { frames: Array.from({ length: frameCount }, (_, index) => scene.frame(index)), setup: scene.setup,
    warmup, rematchEvery: scene.rematchEvery, measured })
}

const shortRevision = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const results = {
  schema: 1, revision: shortRevision(), dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
  hardware: { cpu: cpus()[0].model, logicalCpus: cpus().length, ramBytes: totalmem(), platform: platform(),
    kernel: release(), browser: browser.version(), args: launch.args, headless: Boolean(flags.headless) },
  configuration: { map, viewport, quality: flags.quality, trials, count, warmup, throttle, network: flags.network, nominalReplayHz: 60 },
  startup: [] as unknown[], scenarios: {} as Record<string, unknown[]>, variance: {} as Record<string, unknown>, network: [] as unknown[],
  serverCapacity: [] as unknown[], device: undefined as Reading['device'] | undefined,
}
const variance: Record<string, ReturnType<typeof summarize>[]> = {}
const save = async () => writeFile(output, JSON.stringify(results, null, 2) + '\n')

try {
  for (let trial = 0; trial < trials; trial++) {
    const { context, page, cdp, startup } = await open(true)
    try {
      results.startup.push(startup)
      const reloadStart = performance.now()
      await page.reload()
      await page.waitForFunction(() => Boolean(window.bedlockBenchmark), undefined, { timeout: 120000 })
      Object.assign(startup, { warmReloadReadyMs: performance.now() - reloadStart })
      for (const scene of selected) {
        if (flags['retained-heap'] && scene.rematchEvery) await replay(page, scene, false, scene.rematchEvery + 1)
        const retainedBeforeBytes = await retainedHeap(cdp)
        const before = await metrics(cdp)
        const { reports, reading } = await replay(page, scene, true)
        const after = await metrics(cdp)
        const retainedAfterBytes = await retainedHeap(cdp)
        if (!reading?.frames.length) throw new Error('No benchmark frames for ' + scene.name)
        if (!flags.software && /swiftshader|llvmpipe|software/i.test(reading.device.renderer)) {
          throw new Error('Hardware acceleration unavailable. Use --software for software-rendered runs.')
        }
        results.device = reading.device
        const digest = createHash('sha256')
        const events: Record<string, number> = {}
        let fallen = 0
        let simultaneousDeaths = 0
        for (const report of reports as [number, { health: number }[], { fallen: boolean }[], { type: string; cue?: string; ability?: string }[]][]) {
          digest.update(JSON.stringify(report))
          simultaneousDeaths = Math.max(simultaneousDeaths, report[1].filter(actor => actor.health <= 0).length)
          fallen = Math.max(fallen, report[2].filter(part => part.fallen).length)
          for (const { type, ability, cue } of report[3]) {
            const key = ability && cue ? [type, ability, cue].join('/') : type
            events[key] = (events[key] ?? 0) + 1
          }
        }
        const measured = summarize(reading)
        const profilePrefix = profileDir && join(profileDir, scene.name + '-' + trial)
        if (profilePrefix) await page.screenshot({ path: profilePrefix + '.png' })
        if (profilePrefix && flags['trace-state']) {
          await writeFile(profilePrefix + '.states.json.gz', gzipSync(JSON.stringify(reports)))
        }
        const profile = profilePrefix && trial === 0
          ? await optionalProfile(cdp, async () => { await replay(page, scene, false) }, profilePrefix) : null
        ;(variance[scene.name] ??= []).push(measured)
        ;(results.scenarios[scene.name] ??= []).push({ ...measured, ...usage(before, after),
          trace: digest.digest('hex'), events, fallen, simultaneousDeaths,
          retainedBeforeBytes, retainedAfterBytes,
          rematches: scene.rematchEvery ? Math.floor((count - 1) / scene.rematchEvery) : undefined,
          profile: profile && { ...profile, sampledAllocationBytesPerFrame: profile.sampledAllocationBytes / (count + warmup) },
        })
        results.variance[scene.name] = {
          fps: distribution(variance[scene.name].flatMap(report => report.fps ?? [])),
          p95FrameMs: distribution(variance[scene.name].flatMap(report => report.frameMs?.p95 ?? [])),
          meanCpuFrameMs: distribution(variance[scene.name].flatMap(report => report.cpuFrameMs?.mean ?? [])),
          meanGpuFrameMs: distribution(variance[scene.name].flatMap(report => report.gpuFrameMs?.mean ?? [])),
        }
        if (errors.length) throw new Error(errors.join('\n'))
        await save()
        console.log(trial + 1, scene.name, measured.fps?.toFixed(1), 'FPS', measured.drawCalls?.mean.toFixed(1), 'draws')
      }
    } finally { await context.close() }
    if (!flags.network) continue
    const restore = downlinkJitter()
    const live = await open(false)
    let peers: Awaited<ReturnType<typeof joinPeers>> = []
    try {
      const { page, cdp } = live
      let rx = 0, tx = 0, sampling = false
      await cdp.send('Network.enable')
      cdp.on('Network.webSocketFrameReceived', ({ response }) => {
        if (sampling) rx += Buffer.byteLength(response.payloadData, response.opcode === 2 ? 'base64' : 'utf8')
      })
      cdp.on('Network.webSocketFrameSent', ({ response }) => {
        if (sampling) tx += Buffer.byteLength(response.payloadData, response.opcode === 2 ? 'base64' : 'utf8')
      })
      await page.locator('#open-play').click()
      await page.locator('#join-match').click()
      await page.waitForFunction(() => document.getElementById('network-population')?.textContent?.startsWith('1 / 8'))
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
      await page.locator('#invite-match').click()
      const code = new URL(await page.locator('#invite-link').inputValue()).searchParams.get('ffa')
      if (!code) throw new Error('Missing room invite.')
      peers = await joinPeers(origin, code, map)
      await page.waitForFunction(() => document.getElementById('network-population')?.textContent?.startsWith('8 / 8'))
      await page.locator('#round-ready').click()
      await page.locator('#play').click()
      await page.waitForFunction(() => document.pointerLockElement?.id === 'view')
      await page.waitForFunction(() => document.getElementById('network-population')?.textContent === 'Match in progress')
      await page.waitForTimeout(warmup * 1000 / 60)
      const before = await metrics(cdp)
      tickWork.length = simulationWork.length = 0
      sampling = true
      const start = performance.now()
      await page.evaluate(() => window.bedlockBenchmark!.start())
      await page.mouse.down()
      for (const key of ['w', 'a', 'd', 'w']) {
        await page.keyboard.down(key)
        await page.waitForTimeout(count * 1000 / 240)
        await page.keyboard.up(key)
      }
      await page.mouse.up()
      const reading = await page.evaluate(() => window.bedlockBenchmark!.stop())
      sampling = false
      const seconds = (performance.now() - start) / 1000
      const after = await metrics(cdp)
      if (errors.length) throw new Error(errors.join('\n'))
      results.network.push({ ...summarize(reading), ...usage(before, after), seconds, clients: 1 + peers.length,
        downlinkBytesPerSecond: rx / seconds, uplinkBytesPerSecond: tx / seconds,
        serverTickMs: distribution(tickWork), serverSimulationMs: distribution(simulationWork),
        serverRealTimeTicksPerSecond: tickWork.length / seconds })
      await save()
      console.log(trial + 1, 'network', readingsPerSecond(reading), 'FPS', Math.round(rx / seconds), 'downlink bytes/s')
    } finally {
      await live.context.close()
      await Promise.allSettled(peers.map(peer => peer.leave()))
      restore()
    }
  }
  results.serverCapacity = capacity(Math.max(240, count), undefined, map)
  await save()
} finally {
  await browser.close()
  await server.gracefullyShutdown(false)
  await rm(dist, { recursive: true, force: true })
}

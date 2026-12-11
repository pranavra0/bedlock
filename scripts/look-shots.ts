// Before/after captures for rendering look passes: character lookdev plus gameplay-distance arena views.
// npx tsx scripts/look-shots.ts <out dir> [shot name ...]
import { mkdir } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { createServer as createVite } from 'vite'
import { browserLaunch } from './browser-launch'

type V = [number, number, number]
const characterShots: Record<string, string> = {
  'relay-front': 'view=front&kit=apex-relay',
  'relay-three-quarter': 'view=three-quarter&kit=apex-relay',
  'relay-rear': 'view=rear&kit=apex-relay',
  'relay-side': 'view=side&kit=apex-relay',
  'relay-alt-body': 'view=three-quarter&kit=apex-relay&body=b',
  'pilot-three-quarter': 'view=three-quarter&seed=4',
  'pilot-front': 'view=front&seed=11',
  'pilot-gameplay': 'view=gameplay&seed=4&motion=run',
  'pilot-lineup': 'view=front&grid=5&seed=21',
  'face-front': 'view=face&seed=4',
  'face-side': 'view=face-side&seed=4',
  'face-ponytail': 'view=face-side&seed=11&hair=ponytail',
  'hair-bob': 'view=face-side&bare=1&hair=bob&dye=5,3',
  'hair-swept': 'view=face-profile&bare=1&hair=swept&dye=23,21',
  'hair-ponytail': 'view=face-back&bare=1&hair=ponytail&body=b&dye=11,6',
  'face-rear': 'view=face-rear&seed=4',
}
/** Frame sequences for judging temporal stability: the camera orbits a fixed step and the pose advances each frame. */
const sequenceShots: Record<string, { query: string; frames: number; seconds: number; degrees: number }> = {
  'relay-run': { query: 'view=three-quarter&kit=apex-relay&motion=run', frames: 8, seconds: 0.09, degrees: 42 },
  'relay-boost': { query: 'view=three-quarter&kit=apex-relay&motion=boost&rig=comet', frames: 8, seconds: 0.07, degrees: 42 },
  'relay-slash': { query: 'view=three-quarter&kit=apex-relay&motion=slash', frames: 8, seconds: 0.07, degrees: 42 },
  'orbit-face': { query: 'view=face&seed=4&motion=idle', frames: 8, seconds: 0, degrees: 0.35 },
  'orbit-body': { query: 'view=three-quarter&seed=11&motion=idle', frames: 8, seconds: 0, degrees: 0.35 },
  'run-gameplay': { query: 'view=gameplay&seed=4&motion=run', frames: 8, seconds: 1 / 60, degrees: 0 },
}
/** Eye and focus are offsets from the captured pilot, so the shots frame actors at gameplay distance. */
const arenaShots: Record<string, { map: string; spawn: V; yaw: number; eye: V; focus: V; seats: V[] }> = {
  'dunes-chase': { map: 'dunes', spawn: [0, 6, 20], yaw: 0, eye: [1.4, 2.4, 5.2], focus: [0, 1.2, -6],
    seats: [[-3, 6, 10], [4, 6, 6], [1, 6, -2]] },
  'dunes-wide': { map: 'dunes', spawn: [-20, 8, 30], yaw: 0.6, eye: [6, 9, 16], focus: [-6, 2, -14],
    seats: [[-26, 8, 22], [-18, 8, 18], [-30, 8, 14]] },
  'dunes-front': { map: 'dunes', spawn: [0, 6, 20], yaw: 0, eye: [-1.2, 1.5, -3.6], focus: [0, 1.0, 0],
    seats: [[-3, 6, 10], [4, 6, 6], [1, 6, -2]] },
  'paradiso-front': { map: 'paradiso', spawn: [2, 14, 31], yaw: 0, eye: [-1.2, 1.5, -3.6], focus: [0, 1.0, 0],
    seats: [[-2, 14, 24], [5, 14, 22], [0, 14, 16]] },
  'paradiso-plaza': { map: 'paradiso', spawn: [2, 14, 31], yaw: 0, eye: [1.4, 2.6, 5.4], focus: [0, 1.0, -8],
    seats: [[-2, 14, 24], [5, 14, 22], [0, 14, 16]] },
  'paradiso-wide': { map: 'paradiso', spawn: [2, 14, 31], yaw: 0, eye: [10, 14, 24], focus: [-4, 0, -18],
    seats: [[-2, 14, 24], [5, 14, 22], [0, 14, 16]] },
}

async function shootCharacters(page: Page, origin: string, out: string, only: string[]) {
  for (const [name, query] of Object.entries(characterShots)) {
    if (only.length && !only.includes(name)) continue
    await page.goto(origin + '/?lookdev=character&capture=1&' + query)
    await page.waitForFunction(() => document.body.dataset.ready === 'true', undefined, { timeout: 120000 })
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(out, name + '.png') })
    console.log('shot', name)
  }
}

async function shootSequences(page: Page, origin: string, out: string, only: string[]) {
  for (const [name, shot] of Object.entries(sequenceShots)) {
    if (only.length && !only.includes(name)) continue
    await page.goto(origin + '/?lookdev=character&capture=1&' + shot.query)
    await page.waitForFunction(() => document.body.dataset.ready === 'true', undefined, { timeout: 120000 })
    await page.waitForTimeout(400)
    for (let frame = 0; frame < shot.frames; frame++) {
      await page.evaluate(({ seconds, degrees }) => window.bedlockLookdev!.advance(seconds, degrees), shot)
      await page.screenshot({ path: join(out, `${name}-${frame}.png`) })
    }
    console.log('sequence', name)
  }
}

/** Runs the captured pilot forward under the follow camera, the way it is seen in play. */
async function shootMovement(page: Page, origin: string, out: string, only: string[]) {
  const name = 'dunes-run'
  if (only.length && !only.includes(name)) return
  await page.goto(origin + '/?map=dunes&capture&quality=high')
  await page.waitForFunction(() => Boolean(window.bedlockCapture), undefined, { timeout: 120000 })
  await page.evaluate(() => window.bedlockCapture!.start({ seed: 7, bots: 2, spawn: { x: 0, y: 6, z: 20 }, yaw: 0.4,
    seats: [{ x: -3, y: 6, z: 12 }, { x: 4, y: 6, z: 8 }] }))
  const run = (index: number) => {
    const yaw = 0.4 + Math.sin(index / 30) * 0.5
    const facing = { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) }
    return { input: {
      aim: { yaw, pitch: -0.08, ads: false, shoulder: 1 },
      movement: { facing, wish: facing, jump: false, crouch: false },
      combat: { fire: false, melee: false, meleePressed: false },
    } }
  }
  for (let index = 0; index < 50; index++) await page.evaluate(frame => { window.bedlockCapture!.frame(frame) }, run(index))
  for (let frame = 0; frame < 8; frame++) {
    await page.evaluate(input => { window.bedlockCapture!.frame(input) }, run(50 + frame))
    await page.screenshot({ path: join(out, `${name}-${frame}.png`) })
  }
  console.log('sequence', name)
}

async function shootArenas(page: Page, origin: string, out: string, only: string[]) {
  for (const [name, shot] of Object.entries(arenaShots)) {
    if (only.length && !only.includes(name)) continue
    await page.goto(origin + '/?map=' + shot.map + '&capture&quality=high')
    await page.waitForFunction(() => Boolean(window.bedlockCapture), undefined, { timeout: 120000 })
    const toVec = ([x, y, z]: V) => ({ x, y, z })
    await page.evaluate(({ spawn, yaw, seats }) => window.bedlockCapture!.start({ seed: 7, bots: seats.length, spawn, yaw, seats }),
      { spawn: toVec(shot.spawn), yaw: shot.yaw, seats: shot.seats.map(toVec) })
    // Let everyone settle onto the ground, then frame relative to the captured pilot.
    const pilot = await page.evaluate(() => {
      let report = window.bedlockCapture!.frame()
      for (let i = 0; i < 30; i++) report = window.bedlockCapture!.frame()
      const self = report.actors.find(actor => actor.seat === 0) ?? report.actors[0]
      return self.position
    })
    const offset = (local: V) => {
      const c = Math.cos(shot.yaw), s = Math.sin(shot.yaw)
      return { x: pilot.x + local[0] * c + local[2] * s, y: pilot.y + local[1], z: pilot.z - local[0] * s + local[2] * c }
    }
    const { draws, triangles } = await page.evaluate(frame => {
      let report = window.bedlockCapture!.frame(frame)
      for (let i = 0; i < 3; i++) report = window.bedlockCapture!.frame(frame)
      return report
    }, { eye: offset(shot.eye), focus: offset(shot.focus) })
    await page.screenshot({ path: join(out, name + '.png') })
    console.log('shot', name, 'draws', draws, 'triangles', triangles)
  }
}

const out = process.argv[2] ?? 'look-shots'
const only = process.argv.slice(3)
await mkdir(out, { recursive: true })
// BEDLOCK_SHOTS_ORIGIN reuses a running dev server, since the project lock refuses a second Vite.
const reuse = process.env.BEDLOCK_SHOTS_ORIGIN
const vite = reuse ? undefined
  : await createVite({ server: { host: '127.0.0.1', port: 0, strictPort: true, watch: null, hmr: false } })
await vite?.listen()
const origin = reuse ?? 'http://127.0.0.1:' + (vite!.httpServer!.address() as AddressInfo).port
const hardware = process.env.BEDLOCK_SHOTS_GPU === 'hardware'
const browser = await chromium.launch({ ...browserLaunch(!hardware), headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(180000)
  page.on('pageerror', error => console.error('page error', error.message))
  await shootCharacters(page, origin, out, only)
  await shootSequences(page, origin, out, only)
  await shootMovement(page, origin, out, only)
  await shootArenas(page, origin, out, only)
} finally {
  await browser.close()
  await vite?.close()
}

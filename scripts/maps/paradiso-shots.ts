// Fixed-camera screenshots of Paradiso for look and geometry review.
// npx tsx scripts/maps/paradiso-shots.ts <out dir> [shot name ...]
import { mkdir } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer as createVite } from 'vite'
import { browserLaunch } from '../browser-launch'

type V = [number, number, number]
const dunesShots: Record<string, { eye: V; focus: V }> = {
  'dunes-overview': { eye: [0, 160, 200], focus: [0, 0, 0] },
  'dunes-low': { eye: [-60, 8, 60], focus: [0, 4, 0] },
  'dunes-mid': { eye: [70, 30, -40], focus: [0, 4, 20] },
}
const paradisoShots: Record<string, { eye: V; focus: V }> = {
  overview: { eye: [0, 260, 330], focus: [0, 0, 10] },
  top: { eye: [0, 520, 1], focus: [0, 0, 0] },
  'north-from-south': { eye: [20, 90, 240], focus: [0, 20, -60] },
  'south-from-north': { eye: [-10, 120, -250], focus: [10, 0, 60] },
  'east-from-west': { eye: [-260, 90, 0], focus: [40, 10, 0] },
  'west-from-east': { eye: [250, 90, 10], focus: [-40, 10, 0] },
  city: { eye: [70, 70, 70], focus: [-5, 15, 0] },
  'town-top': { eye: [0, 150, 30], focus: [0, 0, 0] },
  'town-plaza': { eye: [40, 30, 75], focus: [0, 14, 20] },
  spire: { eye: [30, 70, 40], focus: [-20, 55, -30] },
  'city-street': { eye: [30, 22, 50], focus: [-10, 18, -10] },
  'city-west': { eye: [-75, 45, 40], focus: [-10, 18, -5] },
  'town-materials': { eye: [27, 22, 6], focus: [51, 15, 19] },
  'north-crossing': { eye: [-24, 36, -17], focus: [-4, 23, -43] },
  peak: { eye: [70, 95, -20], focus: [10, 40, -115] },
  'peak-ravine': { eye: [10, 50, -30], focus: [10, 20, -100] },
  ravine: { eye: [8, 12, -50], focus: [20, 0, 40] },
  highlands: { eye: [-30, 70, -20], focus: [-100, 30, -88] },
  bloom: { eye: [-40, 45, 30], focus: [-110, 5, 85] },
  'bloom-low': { eye: [-90, 12, 40], focus: [-120, 8, 110] },
  'mirror-lake': { eye: [-92, 16, 78], focus: [-75, 1.6, 103] },
  ruins: { eye: [10, 60, 40], focus: [80, 0, 110] },
  colosseum: { eye: [80, 30, 70], focus: [46, -8, 104] },
  gorge: { eye: [80, 15, 60], focus: [130, -15, 130] },
  cloudport: { eye: [60, 50, 40], focus: [125, 6, -15] },
  garden: { eye: [-10, 110, 80], focus: [-44, 79, 31] },
  concourse: { eye: [10, 0, 0], focus: [-20, -3, 20] },
  rocket: { eye: [60, 105, -45], focus: [10, 100, -115] },
  waterwheel: { eye: [-68, 42, -22], focus: [-92, 30, -48] },
  cactus: { eye: [40, 30, 128], focus: [72, 20, 164] },
  blimp: { eye: [70, 52, -20], focus: [116, 42, -66] },
  'garden-under': { eye: [-10, 45, 95], focus: [-44, 62, 31] },
  beacon: { eye: [185, 78, 35], focus: [230, 72, 58] },
  windbreak: { eye: [-190, 66, -5], focus: [-232, 62, -40] },
  'sunset-isle': { eye: [55, 62, 185], focus: [75, 60, 230] },
  grotto: { eye: [-90, -6, 28], focus: [-112, -22, 46] },
  pumpworks: { eye: [-62, 2, -30], focus: [-88, -30, -48] },
  switchyard: { eye: [0, -12, -70], focus: [-30, -28, -88] },
  'machine-hall': { eye: [58, -12, -38], focus: [85, -26, -55] },
  cistern: { eye: [-18, -4, 72], focus: [-44, -34, 90] },
  rift: { eye: [-80, -8, -30], focus: [-30, -24, -80] },
  'grotto-wide': { eye: [-84, -4, 20], focus: [-125, -24, 60] },
  underground: { eye: [0, -40, 260], focus: [0, -20, 0] },
  'flume-head': { eye: [-80, 45, -30], focus: [-102, 30, -55] },
  'north-portal': { eye: [14, 8, 10], focus: [3, -1, -22] },
  'tunnel-ground': { eye: [-40, 40, 70], focus: [-60, 0, 40] },
}

const map = process.env.BEDLOCK_SHOTS_MAP ?? 'paradiso'
const shots = map === 'dunes' ? dunesShots : paradisoShots
const out = process.argv[2] ?? 'paradiso-shots'
const only = process.argv.slice(3)
await mkdir(out, { recursive: true })
const vite = await createVite({ server: { host: '127.0.0.1', port: 0, strictPort: true, watch: null, hmr: false } })
await vite.listen()
const origin = 'http://127.0.0.1:' + (vite.httpServer!.address() as AddressInfo).port
const hardware = process.env.BEDLOCK_SHOTS_GPU === 'hardware'
const browser = await chromium.launch({ ...browserLaunch(!hardware), headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(120000)
  page.on('pageerror', error => console.error('page error', error.message))
  await page.goto(origin + '/?map=' + map + '&capture&quality=high')
  await page.waitForFunction(() => Boolean(window.bedlockCapture), undefined, { timeout: 120000 })
  await page.evaluate(map => window.bedlockCapture!.start({ seed: 7, bots: 0, spawn: map === 'dunes' ? { x: 0, y: 8, z: 0 } : { x: 2, y: 14, z: 31 }, yaw: 0 }), map)
  for (const [name, { eye, focus }] of Object.entries(shots)) {
    if (only.length && !only.includes(name)) continue
    const frame = { eye: { x: eye[0], y: eye[1], z: eye[2] }, focus: { x: focus[0], y: focus[1], z: focus[2] } }
    await page.evaluate(frame => { for (let i = 0; i < 4; i++) window.bedlockCapture!.frame(frame) }, frame)
    await page.screenshot({ path: join(out, name + '.png') })
    console.log('shot', name)
  }
} finally {
  await browser.close()
  await vite.close()
}

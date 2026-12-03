import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CaptureFrame, CaptureReport, CaptureSetup } from '../apps/client/environment/capture'
import { flat, length, minus, unit, vec, type Vec3 } from '../packages/shared/movement/math'
import { salvagePose } from '../packages/shared/combat/salvage'
import { facingOf } from '../packages/shared/combat/aim'

const output = process.env.BEDLOCK_REVIEW_DIR ?? '/tmp/sluice-review'
const origin = process.env.BEDLOCK_REVIEW_ORIGIN ?? 'http://127.0.0.1:3010'
const tier = process.env.BEDLOCK_PLAYTEST_QUALITY ?? 'low'
const record = process.env.BEDLOCK_REVIEW_VIDEO === '1'
const inspect = process.env.BEDLOCK_REVIEW_INSPECT === '1' || record
const scene = process.env.BEDLOCK_REVIEW_SCENE
const look = process.env.BEDLOCK_REVIEW_LOOK ?? ''
const sampleCount = Number(process.env.BEDLOCK_REVIEW_FRAMES ?? (record ? 195 : 183))
const resolution = record ? { width: 800, height: 450 } : { width: 960, height: 540 }
const browser = await chromium.launch({
  executablePath: process.env.BEDLOCK_CHROMIUM ?? '/usr/bin/chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: resolution, deviceScaleFactor: 1 })
const errors: string[] = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
const params = new URLSearchParams(look)
params.set('capture', '')
params.set('quality', tier)
await page.goto(origin + '/?' + params.toString())
await page.waitForFunction(() => Boolean(window.bedlockCapture))

const setups: Record<string, CaptureSetup> = {
  crossfire: {
    seed: 147, bots: 7, spawn: vec(17, 8.51, -8.25), yaw: 0, secondary: 'launcher',
    abilities: ['rail', 'meteor', 'gravity', 'rift'],
    seats: [vec(30, 8.52, -12), vec(42, 8.52, -9), vec(32, 8, 0), vec(-25, 9, -11),
      vec(-34, 8.52, -12), vec(-14, 4.13, -31), vec(7, -4.98, 7)],
  },
  meteor: {
    seed: 877, bots: 7, spawn: vec(-17, 38, 1), yaw: 0, secondary: 'launcher',
    abilities: ['kickback', 'meteor', 'rail', 'bouncePad'],
    seats: [vec(-24, 8.52, -12), vec(-12, 8.52, -12), vec(15, 8.52, -12), vec(20, 6, -2),
      vec(-29, 0.02, 18), vec(-14, -4.98, -4), vec(-9, 4.13, -31)],
  },
  parry: {
    seed: 29, bots: 3, spawn: vec(1, 0.018, 32), yaw: 0, secondary: 'shotgun',
    abilities: ['kickback', 'meteor', 'mirror', 'rift'],
    seats: [vec(), vec(1.45, 0.018, 29.2), vec(), vec(8, 0.018, 32), vec(), vec(-5, 0.018, 26)],
  },
  engine: {
    seed: 17, bots: 1, spawn: vec(1, -4.98, 3), yaw: 0, secondary: 'launcher',
    abilities: [], mech: true,
    seats: [vec(), vec(), vec(), vec(), vec(), vec(), vec(4, 10, -15)],
  },
}

function aim(from: Vec3, point: Vec3, ads = false) {
  const delta = minus(point, from)
  return { yaw: Math.atan2(-delta.x, -delta.z), pitch: Math.atan2(delta.y, Math.hypot(delta.x, delta.z)), ads, shoulder: 1 }
}

function direction(setup: CaptureSetup, name: string, n: number, latest: CaptureReport): CaptureFrame {
  const player = latest.actors[0]
  const at = player?.position ?? setup.spawn
  const from = vec(at.x + (setup.mech ? 0 : 0.65), at.y + (player?.height ?? 1.72) * 0.83 + 0.24, at.z)
  const nearest = latest.actors.filter(actor => actor.seat && actor.health > 0).sort((a, b) =>
    length(minus(a.position, at)) - length(minus(b.position, at)))[0]
  const rival = nearest && vec(nearest.position.x, nearest.position.y + nearest.height * 0.68, nearest.position.z)
  let look = aim(from, rival ?? vec(0, 8.4, -12))
  let wish = unit(flat(minus(rival ?? vec(0, 8.4, -12), at)))
  let fire = false
  let melee = false
  let meleePressed = false
  let boost = false
  const jump = false
  let parryPressed = false
  let abilitySlot: number | undefined
  let wide: { eye: Vec3; focus: Vec3 } | undefined
  const salvage = salvagePose(latest.fractures, latest.tick)
  if (name === 'crossfire') {
    if (!latest.fractures[1]?.fallen && n < 140) {
      look = aim(from, vec(21, 8.45, -13))
      wish = vec()
      abilitySlot = n === 10 ? 0 : undefined
      fire = n > 27
      if (n < 19 || n > 75) {
        wide = { eye: vec(44 - n * 0.15, 27 - n * 0.09, 57 - n * 0.1), focus: vec(7, 12, -20) }
      }
    } else if (n < 188 && !salvage) {
      look = { ...aim(from, vec(19, -4.3, -25)), pitch: -0.37 }
      wish = vec(0, 0, -1)
      boost = n % 38 < 15
      fire = true
    } else if (n < 224) {
      look = aim(from, vec(16, 18, -5))
      wish = facingOf(look.yaw)
      boost = true
      abilitySlot = n === 152 ? 3 : n === 183 ? 2 : undefined
    } else {
      wish = vec()
      fire = true
      melee = n > 163 && n < 187
      meleePressed = n === 164
    }
  } else if (name === 'meteor') {
    if (n < 49) {
      look = aim(from, vec(-17, 8.42, -13))
      if (n <= 17) look.pitch = -0.66
      if (n < 17) {
        boost = true
        wish = vec(0, 0, -1)
      } else wish = vec()
      abilitySlot = n === 21 ? 1 : undefined
    } else {
      if (!latest.fractures[0]?.collapseAt && n === 53) {
        look = aim(from, vec(-17, 8.4, -13))
        abilitySlot = 2
      }
      wish = n < 111 ? vec() : vec(0, 0, -1)
      fire = n > 103 && n < 133
      boost = n > 133 && n < 169
      if (n >= 68 && n < 126) {
        wide = { eye: vec(-32 + n * 0.07, 17, 20 - n * 0.10), focus: vec(-13, 5, -12) }
      }
    }
  } else if (name === 'parry') {
    const distance = rival ? length(flat(minus(rival, at))) : 0
    if (distance < 1.9 || n < 16) wish = vec()
    fire = n > 106
    parryPressed = n === 12 || n === 149 || Boolean(nearest?.meleeWindup && latest.tick - nearest.meleeWindup.from >= 3 && distance < 3.2)
    melee = n >= 40 && n < 69 || n >= 92 && n < 122
    meleePressed = n === 40 || n === 92
  } else {
    look = aim(from, rival ?? vec(13, 8.5, -12), n === 35 || n === 113)
    if (n >= 35 && n < 40) look = aim(from, vec(13, 8.49, -12), true)
    wish = n < 70 ? vec(0, 0, -1) : facingOf(look.yaw)
    fire = n > 12
    meleePressed = n === 78 || n === 146
    boost = n > 110 && n < 132
    if (n < 30 || n >= 104 && n < 134) wide = { eye: vec(-17, 1.2 + n * 0.12, 13), focus: vec(4, 3, -11) }
  }
  if (salvage?.phase === 'lifting' && name !== 'parry'
    && (name === 'crossfire' || n % 120 < 81 || !player?.health)) {
    const load = salvage.position
    wide = name === 'crossfire'
      ? { eye: vec(load.x + 29, 15 + Math.max(0, load.y) * 0.5, load.z + 27), focus: vec(load.x, load.y + 6, load.z - 7) }
      : { eye: vec(load.x - 26, 14 + Math.max(0, load.y) * 0.5, load.z + 22), focus: vec(load.x, load.y + 5, load.z - 5) }
  }
  if (name === 'crossfire' && salvage?.phase === 'docked') {
    wide = { eye: vec(16, 12, 28), focus: vec(0, 1.3, 8) }
  }
  return {
    ...wide, finishGpu: !inspect,
    input: { aim: look, movement: { wish, facing: facingOf(look.yaw), jump, boost, crouch: false },
      combat: { fire, melee, meleePressed, parryPressed, reload: false, abilitySlot, switchWeapon: name === 'meteor' && n === 103 || name === 'crossfire' && n === 42 } },
  }
}

const percentiles = (samples: number[]) => {
  samples.sort((a, b) => a - b)
  return [0.5, 0.95, 1].map(p => Number(samples[Math.round((samples.length - 1) * p)].toFixed(2)))
}

try {
  for (const [name, setup] of Object.entries(setups)) {
    if (scene && !scene.split(',').includes(name)) continue
    const dir = join(output, name)
    await mkdir(dir, { recursive: true })
    await page.evaluate(setup => window.bedlockCapture!.start(setup), setup)
    let latest = await page.evaluate(() => window.bedlockCapture!.frame())
    const frames: (Omit<CaptureReport, 'actors' | 'events' | 'fractures'> & { collapsing: boolean; lifting: boolean; frameMs: number })[] = []
    const action: unknown[] = []
    const events: Record<string, number> = {}
    let parryStill = -1
    for (let n = 0; n < sampleCount; n++) {
      const shot = direction(setup, name, n, latest)
      const prior = latest
      const measured = await page.evaluate(async ({ shot, inspect }) => {
        if (inspect) return { report: window.bedlockCapture!.frame(shot), frameMs: 0 }
        return new Promise<{ report: CaptureReport; frameMs: number }>(resolve => {
          requestAnimationFrame(before => {
            const report = window.bedlockCapture!.frame(shot)
            requestAnimationFrame(after => resolve({ report, frameMs: after - before }))
          })
        })
      }, { shot, inspect })
      if (errors.length) throw new Error(errors.join('\n'))
      latest = measured.report
      const { actors, events: frameEvents, fractures, ...frame } = latest
      if (name === 'parry' && parryStill < 0 && frameEvents.some(event => event.type === 'parry')) parryStill = n + 1
      for (const event of frameEvents) {
        const key = event.type === 'ability' ? event.ability + '/' + event.cue : event.type
        events[key] = (events[key] ?? 0) + 1
      }
      if (n >= 10) frames.push({ ...frame, frameMs: measured.frameMs, lifting: salvagePose(fractures, frame.tick)?.phase === 'lifting', collapsing: fractures.some(part => part.collapseAt > 0 && frame.tick - part.collapseAt < 126) })
      if (JSON.stringify(prior.fractures) !== JSON.stringify(fractures) || shot.input?.combat.abilitySlot !== undefined) {
        action.push({ n, tick: frame.tick, cast: shot.input?.combat.abilitySlot, fractures, pilot: actors[0]?.position })
      }
      if (record && n % 2 === 0) await page.screenshot({ path: join(dir, String(n / 2).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 89 })
      if ((!inspect || record) && [12, 53, 76, 120, 168, 204, 248].includes(n)) await page.screenshot({ path: join(dir, 'still-' + n + '.png') })
      if (n === parryStill) await page.screenshot({ path: join(dir, 'sparkle.png') })
    }
    if (errors.length) throw new Error(errors.join('\n'))
    const summary = { name, tier, look, resolution, events, action,
      salvage: salvagePose(latest.fractures, latest.tick),
      simulation: percentiles(frames.map(f => f.simulationMs)),
      presentation: percentiles(frames.map(f => f.presentationMs)),
      collapsing: frames.some(f => f.collapsing) ? percentiles(frames.filter(f => f.collapsing).map(f => f.renderMs + f.simulationMs + f.presentationMs)) : [],
      lifting: frames.some(f => f.lifting) ? {
        frame: percentiles(frames.filter(f => f.lifting).map(f => f.frameMs)),
        simulation: percentiles(frames.filter(f => f.lifting).map(f => f.simulationMs)),
        draws: percentiles(frames.filter(f => f.lifting).map(f => f.draws)),
      } : undefined,
      frameInterval: percentiles(frames.map(f => f.frameMs)),
      total: percentiles(frames.map(f => f.renderMs + f.simulationMs + f.presentationMs)),
      render: percentiles(frames.map(f => f.renderMs)),
      draws: percentiles(frames.map(f => f.draws)), triangles: percentiles(frames.map(f => f.triangles)),
      final: latest.actors.map(({ seat, health, position }) => ({ seat, health, position })),
    }
    await writeFile(join(dir, 'report.json'), JSON.stringify(summary, null, 2))
    console.log(JSON.stringify({ ...summary, action: action.slice(0, 5) }))
  }
} finally {
  await browser.close()
}

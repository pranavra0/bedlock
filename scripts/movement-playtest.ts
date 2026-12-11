/** Render traversal: npx tsx scripts/movement-playtest.ts [artifact directory] [map | all] */
import { mkdir, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { browserLaunch } from './browser-launch'
import { isMapId, mapIds } from '../packages/content/maps/arena'

const directory = process.argv[2] ?? '/tmp/bedlock-movement-passes'
const selection = process.argv[3] ?? 'sluice'
if (selection !== 'all' && !isMapId(selection)) throw new Error('Unknown map: ' + selection)
const maps = selection === 'all' ? mapIds : [selection]
await mkdir(directory, { recursive: true })
const vite = await createServer({ mode: 'benchmark', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await vite.listen()
const browser = await chromium.launch({ ...browserLaunch(true), headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  for (const mapId of maps) {
    await page.goto('http://127.0.0.1:' + (vite.httpServer!.address() as AddressInfo).port + '/?map=' + mapId + '&quality=low&capture')
    await page.waitForFunction(() => Boolean(window.bedlockCapture), undefined, { timeout: 60000 })
    const setup = await page.evaluate(async ({ path, mapId }) => {
      const { arenaMaps } = await import(path) as typeof import('../packages/content/maps')
      const map = arenaMaps[mapId as keyof typeof arenaMaps]
      return { spawn: map.practice.spawn, yaw: map.practice.starts.stationary.yaw }
    }, { path: '/packages/content/maps/index.ts', mapId })
    for (const gravity of selection === 'all' ? [25] : [22, 25, 28]) for (const upgraded of [false, true]) {
      const name = mapId + '-' + gravity + (upgraded ? '-upgraded' : '-stock')
      await page.evaluate(async ({ gravity, upgraded, setup, paths }) => {
        const { MatchConnection } = await import(paths.connection) as typeof import('../apps/client/connection')
        const { getOperator } = await import(paths.world) as typeof import('../packages/shared/match/world')
        const { addPatches } = await import(paths.patches) as typeof import('../packages/shared/combat/patches')
        const { applyRoleProfile } = await import(paths.combatant) as typeof import('../packages/shared/combat/combatant')
        const restart = MatchConnection.prototype.restart
        MatchConnection.prototype.restart = function (options, side, configure) {
          return restart.call(this, options, side, match => {
            configure?.(match)
            const pilot = getOperator(match, this.id)!
            const movement = pilot.baseline.movement
            Object.assign(pilot, { baseline: { ...pilot.baseline, movement: { ...movement, gravity,
              rocket: { ...movement.rocket, acceleration: gravity + 29 } } } })
            applyRoleProfile(pilot)
            if (upgraded) for (const patch of ['lift', 'thrust', 'turn'] as const) addPatches(pilot, patch, 4)
            pilot.movement.rocket.fuel = pilot.movement.tuning.rocket.capacity
          })
        }
        window.bedlockCapture!.start({ seed: 47, bots: 0, spawn: setup.spawn, yaw: setup.yaw })
        MatchConnection.prototype.restart = restart
      }, { gravity, upgraded, setup, paths: { connection: '/apps/client/connection.ts', world: '/packages/shared/match/world.ts',
        patches: '/packages/shared/combat/patches.ts', combatant: '/packages/shared/combat/combatant.ts' } })
      const readings = []
      for (let segment = 0; segment < 4; segment++) {
        readings.push(await page.evaluate(async ({ segment, baseYaw }) => {
          let report
          for (let i = 0; i < 20; i++) {
            const frame = segment * 20 + i
            const yaw = baseYaw + (segment === 1 ? i / 20 * 1.2 : segment >= 2 ? 1.2 : 0)
            const facing = { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) }
            report = window.bedlockCapture!.frame({ elapsedMs: 50, input: {
              aim: { yaw, pitch: segment === 0 ? 0.6 : 0, shoulder: 1, ads: false },
              movement: { wish: segment === 2 ? { x: -facing.x, y: 0, z: -facing.z } : facing, facing,
                jump: frame === 2, jumpHeld: frame >= 2 && frame < 8, crouch: segment === 3,
                boost: segment < 3, boostPressed: frame === 8 },
              combat: { fire: false, melee: false, meleePressed: false },
            } })
            // Let the browser drain submitted GPU work between frames.
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
          }
          return report
        }, { segment, baseYaw: setup.yaw }))
        await page.screenshot({ path: join(directory, name + '-' + segment + '.png') })
      }
      await writeFile(join(directory, name + '.json'), JSON.stringify(readings, null, 2))
      console.log('Rendered climb, turn, reverse and power-off landing:', name)
    }
  }
  if (errors.length) throw new Error(errors.join('\n'))
} finally { await browser.close(); await vite.close() }

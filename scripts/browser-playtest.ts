import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { Server } from '@colyseus/core'
import { Client, type Room } from '@colyseus/sdk'
import { WebSocketTransport } from '@colyseus/ws-transport'
import RAPIER from '@dimforge/rapier3d-compat'
import { chromium, type Page } from 'playwright'
import { createServer as createVite } from 'vite'
import { RelayMatch } from '../apps/server/match'
import { PilotFfa } from '../apps/server/ffa'
import { PilotRoom, RelayRoom, ScrimRoom } from '../apps/server/room'
import { vesperSeats } from '../packages/content/maps/vesper'
import { facingOf } from '../packages/shared/combat/aim'
import { MATCH_ROOM, matchRules } from '../packages/shared/match/protocol'
import { FFA_ROOM, ffaRules } from '../packages/shared/match/ffa'
import { vec } from '../packages/shared/movement/math'
import { encodeInput, SCRIM_ROOM, type ScrimSnapshot } from '../packages/shared/scrim/protocol'

class BrowserRelayRoom extends RelayRoom {
  protected override createMatch() {
    return new RelayMatch({
      ...matchRules, countdown: 4, protection: 2, awakening: 4, collapse: 10, relicStart: 5,
      suddenDeath: 27, hardLimit: 49, finalRadius: 23, contraction: 9, stormDamage: 145,
    })
  }
}

class BrowserPilotRoom extends PilotRoom {
  protected override createMatch() { return new PilotFfa({ ...ffaRules, countdown: 1, duration: 9 }) }
}

interface Pilot { room: Room; sequence: number; snapshot?: ScrimSnapshot }
const visuals = process.env.BEDLOCK_PLAYTEST_DIR
const quality = process.env.BEDLOCK_PLAYTEST_QUALITY ?? 'medium'
const errors: string[] = []

const capture = async (page: Page, name: string) => {
  if (visuals) await page.screenshot({ path: join(visuals, name + '.png') })
}
async function waitText(page: Page, selector: string, value: string, timeout = 15000) {
  await page.waitForFunction(([id, target]) => document.querySelector(id)?.textContent?.includes(target),
    [selector, value], { timeout })
}
async function locked(page: Page) {
  await page.waitForFunction(() => document.pointerLockElement?.id === 'view')
  await page.locator('#pause').waitFor({ state: 'hidden' })
}

await RAPIER.init()
if (visuals) await mkdir(visuals, { recursive: true })
const http = createServer()
const game = new Server({
  transport: new WebSocketTransport({ server: http, maxPayload: 4096 }), greet: false, gracefullyShutdown: false,
})
game.define(MATCH_ROOM, BrowserRelayRoom)
game.define(SCRIM_ROOM, ScrimRoom)
game.define(FFA_ROOM, BrowserPilotRoom)
await game.listen(0, '127.0.0.1')
game.simulateLatency(120)
const endpoint = 'http://127.0.0.1:' + (http.address() as AddressInfo).port
process.env.VITE_BEDLOCK_ENDPOINT = endpoint
const vite = await createVite({ server: { host: '127.0.0.1', port: 0, strictPort: true, watch: null, hmr: false } })
await vite.listen()

const browser = await chromium.launch({
  channel: process.env.BEDLOCK_CHROMIUM ? undefined : 'chromium',
  executablePath: process.env.BEDLOCK_CHROMIUM,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const bots: Pilot[] = []
let scrim: Room | undefined
let flightPeer: Room | undefined
let driving: ReturnType<typeof setInterval> | undefined
let page: Page
let releaseGreen = false

try {
  page = await browser.newPage({ viewport: { width: 1152, height: 720 } })
  page.setDefaultTimeout(18000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.addInitScript({ content: `
    let calls = 0
    window.drawReports = []
    for (const key of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const original = WebGL2RenderingContext.prototype[key]
      WebGL2RenderingContext.prototype[key] = function (...args) {
        calls++
        return Reflect.apply(original, this, args)
      }
    }
    function countDraws() {
      if (calls) window.drawReports.push(calls)
      if (window.drawReports.length > 120) window.drawReports.shift()
      calls = 0
      requestAnimationFrame(countDraws)
    }
    requestAnimationFrame(countDraws)
  ` })
  const origin = 'http://127.0.0.1:' + (vite.httpServer!.address() as AddressInfo).port
  await page.goto(origin + '/?quality=' + quality)
  await capture(page, 'pilot-menu')
  const gameRequests: string[] = []
  const trackGameRequest = (request: { url(): string }) => {
    if (request.url().startsWith(endpoint)) gameRequests.push(request.url())
  }
  page.on('request', trackGameRequest)
  await page.locator('#play').click()
  await locked(page)
  await waitText(page, '#pilot-rank', '/ 8')
  await waitText(page, '#health-number', '100 / 100')
  assert.equal(await page.locator('#relay-hud').isVisible(), false)
  assert.equal(await page.locator('#ability-bar').isVisible(), false)
  await page.keyboard.down('Tab')
  try { assert.equal(await page.locator('#scrim-score th').filter({ hasText: '· Bot' }).count(), 7) }
  finally { await page.keyboard.up('Tab') }
  await capture(page, 'pilot-ffa')
  await page.keyboard.press('F2')
  await page.waitForFunction(() => document.querySelector('#bot-debug tbody')?.children.length === 7)
  await page.keyboard.press('F4')
  await page.waitForFunction(() => document.querySelector('#game')?.getAttribute('data-spectating') === 'true')
  await page.keyboard.press('m')
  await capture(page, 'pilot-bot-routes')
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#pause').waitFor()
  await page.getByText('Settings', { exact: true }).click()
  await page.locator('#solo-speed').selectOption('32')
  await page.locator('#solo-seed').fill('44')
  await page.locator('#restart-solo').click()
  await locked(page)
  await waitText(page, '#lobby-status', 'Free-for-all complete', 30000)
  assert.equal(await page.locator('#lobby-roster li').count(), 8)
  await capture(page, 'pilot-result')
  await page.locator('#leave-scrim').click()

  await page.locator('#practice').click()
  await locked(page)
  await page.keyboard.press('h')
  await page.mouse.down()
  try { await page.waitForFunction(() => Number(document.querySelector('#ammo')?.textContent) < 24) }
  finally { await page.mouse.up() }
  await page.keyboard.press('Space')
  await page.keyboard.down('Shift')
  try {
    await waitText(page, '#mode', 'Boost')
    await page.waitForFunction(() => (document.querySelector('#fuel-fill') as HTMLMeterElement).value < 82)
    await capture(page, 'pilot-boost')
  } finally { await page.keyboard.up('Shift') }
  await page.keyboard.down('f')
  try { await waitText(page, '#mode', 'Plunge') }
  finally { await page.keyboard.up('f') }
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#practice-secondary').selectOption('launcher')
  await page.locator('#reset-range').click()
  await page.locator('#play').click()
  await locked(page)
  await page.keyboard.press('e')
  await waitText(page, '#pilot-weapon', 'Rocket launcher')
  await page.mouse.down()
  try { await page.waitForFunction(() => Number(document.querySelector('#ammo')?.textContent) < 3) }
  finally { await page.mouse.up() }
  await page.keyboard.press('g')
  await waitText(page, '#pilot-weapon', 'Rifle')
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#range-switch').click()
  await page.locator('#open-shop').waitFor()
  await page.locator('#leave-scrim').click()
  assert.deepEqual(gameRequests, [])
  page.off('request', trackGameRequest)
  console.log('Chromium pilot solo, bots, results, boost, plunge, and practice weapons passed without a server connection.')

  await page.locator('#join-match').click()
  await waitText(page, '#lobby-status', '1 / 8')
  const flightCode = (await page.locator('#room-code').innerText()).split(' ')[1]
  flightPeer = await new Client(endpoint).joinById(flightCode)
  let flightSnapshot: ScrimSnapshot | undefined
  flightPeer.onMessage<ScrimSnapshot>('snapshot', snapshot => { flightSnapshot = snapshot })
  flightPeer.send('ready')
  await waitText(page, '#lobby-status', '2 / 8')
  flightPeer.send('roundReady', true)
  await page.locator('#round-ready').click()
  await page.locator('#play').click()
  await locked(page)
  await page.waitForFunction(() => document.querySelector('#scrim-status')?.getAttribute('data-ready') === 'true')
  await page.keyboard.down('Shift')
  try {
    await page.waitForFunction(() => (document.querySelector('#fuel-fill') as HTMLMeterElement).value < 90)
    const active = flightSnapshot as ScrimSnapshot | undefined
    assert.equal(active?.ffa?.status, 'live')
    assert.ok((active?.operators.length ?? 0) === 2)
    assert.ok(active?.self.movement.rocket)
  } finally { await page.keyboard.up('Shift') }
  await waitText(page, '#lobby-status', 'Free-for-all complete')
  flightPeer.send('roundReady', true)
  await page.locator('#round-ready').click()
  await waitText(page, '#scrim-population', 'Round 2')
  await page.locator('#leave-scrim').click()
  await flightPeer.leave()
  flightPeer = undefined
  console.log('Chromium pilot multiplayer, fuel reconciliation and rematch passed at 120 ms simulated RTT.')

  await page.evaluate(() => localStorage.removeItem('bedlock-solo'))
  await page.goto(origin + '/?mode=patron&quality=' + quality)
  await capture(page, 'patron-menu')
  page.on('request', trackGameRequest)
  await page.locator('#play').click()
  await locked(page)
  await waitText(page, '#relay-survivors', '8 remaining')
  assert.equal(await page.locator('#round-lobby').isVisible(), false)
  assert.equal(await page.locator('#room-tools').isVisible(), false)
  await page.keyboard.down('Tab')
  try {
    await page.locator('#relay-score').waitFor()
    assert.equal(await page.locator('#relay-score th').filter({ hasText: '· Bot' }).count(), 7)
  } finally { await page.keyboard.up('Tab') }
  await capture(page, 'solo-start')
  await reachBaseShop(page)
  await page.keyboard.press('e')
  await page.locator('#shop').waitFor()
  await page.locator('#shop-results').getByText('Reinforced Armor', { exact: true }).click()
  await page.getByRole('button', { name: 'Equip · 100 Souls' }).click()
  await waitText(page, '#health-number', '365 / 365')
  await capture(page, 'solo-shop')
  await page.locator('#close-shop').click()
  await locked(page)
  await page.keyboard.press('F2')
  await page.locator('#bot-debug').waitFor()
  await page.waitForFunction(() => document.querySelector('#bot-debug tbody')?.children.length === 7)
  await page.keyboard.press('F4')
  await waitText(page, '#relay-prompt', 'Spectating')
  await page.keyboard.press('m')
  await capture(page, 'solo-routes')
  await page.keyboard.press('m')
  await capture(page, 'solo-spectate')
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#pause').waitFor()
  await page.getByText('Settings', { exact: true }).click()
  await page.locator('#solo-speed').selectOption('32')
  await page.locator('#solo-seed').fill('37')
  await page.locator('#restart-solo').click()
  await locked(page)
  await waitText(page, '#debug-match', 'Seed 37')
  await page.waitForFunction(() => /wins|Victory|Draw/.test(document.querySelector('#pause-title')?.textContent ?? ''),
    undefined, { timeout: 180000 })
  await capture(page, 'solo-result')
  await page.locator('#solo-count').fill('3')
  await page.locator('#solo-difficulty').selectOption('Hard')
  await page.locator('#solo-speed').selectOption('1')
  await page.locator('#restart-solo').click()
  await locked(page)
  await waitText(page, '#relay-survivors', '4 remaining')
  await waitText(page, '#debug-match', 'Hard')
  await page.keyboard.press('F3')
  await waitText(page, '#relay-protection', '1:29')
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#leave-scrim').click()
  assert.deepEqual(gameRequests, [])
  page.off('request', trackGameRequest)
  await page.getByText('Settings', { exact: true }).click()
  console.log('Chromium solo launch, bot debugging, full match, speed, difficulty and restart passed.')

  await page.locator('#practice').click()
  await locked(page)
  await page.keyboard.press('b')
  await page.locator('#shop').waitFor()
  await waitText(page, '#shop-wallet', '∞ Souls')
  await page.getByRole('button', { name: 'Speed Demon', exact: true }).click()
  await waitText(page, '#shop-count', '5 / 8')
  await page.keyboard.press('Escape')
  await page.locator('#pause').waitFor()

  await page.locator('#leave-scrim').click()
  await page.locator('#join-scrim').click()
  await waitText(page, '#scrim-population', 'Waiting for opponent')
  const scrimCode = (await page.locator('#room-code').innerText()).split(' ')[1]
  scrim = await new Client(endpoint).joinById(scrimCode)
  scrim.onMessage('snapshot', () => {})
  scrim.send('ready')
  await waitText(page, '#scrim-population', 'Opponent connected')
  await page.locator('#play').click()
  await locked(page)
  await page.keyboard.down('Tab')
  try {
    await page.locator('#scoreboard').waitFor()
    await waitText(page, '#scrim-score', 'Mint')
  } finally { await page.keyboard.up('Tab') }
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#leave-scrim').click()
  await scrim.leave()
  scrim = undefined
  console.log('Chromium practice and scrim passed.')

  await page.locator('#join-match').click()
  await waitText(page, '#lobby-status', '1 / 8')
  const room = (await page.locator('#room-code').innerText()).split(' ')[1]
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.locator('#invite-scrim').click()
  await waitText(page, '#invite-scrim', 'Invite copied')
  assert.equal(new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get('match'), room)
  for (let seat = 1; seat < 8; seat++) {
    const peer = await new Client(endpoint).joinById(room)
    const bot: Pilot = { room: peer, sequence: 0 }
    peer.onMessage<ScrimSnapshot>('snapshot', snapshot => { bot.snapshot = snapshot })
    peer.send('ready')
    bots.push(bot)
  }
  await waitText(page, '#lobby-status', '8 / 8')
  await capture(page, 'vesper-lobby')
  driving = setInterval(() => {
    for (const [index, bot] of bots.entries()) {
      const state = bot.snapshot
      if (state?.match?.status !== 'live' || !state.self.vitals.value) continue
      const seat = index + 1
      const { yaw } = vesperSeats[seat]
      const facing = facingOf(yaw)
      const position = state.self.movement.position
      const radius = Math.hypot(position.x, position.z)
      const target = seat === 1 ? 15 : seat === 2 ? 17 : 61
      const leaving = seat === 2 && releaseGreen
      const wish = leaving ? radius < 46 ? vec(-facing.x, 0, -facing.z) : vec()
        : radius > target ? facing : vec()
      bot.room.send('input', encodeInput(++bot.sequence, 0, {
        aim: { yaw, pitch: 0, ads: false, shoulder: 1 },
        movement: { wish, facing, crouch: false, dash: false, jump: false },
        combat: { fire: false, melee: false, meleePressed: false, reload: false, parry: false, abilities: [] },
      }, true))
    }
  }, 17)
  for (const bot of bots) bot.room.send('roundReady', true)
  await page.locator('#round-ready').click()
  await page.locator('#play').click()
  await locked(page)
  await page.waitForFunction(() => document.querySelector<HTMLElement>('#scrim-status')?.dataset.ready === 'true')
  await page.keyboard.press('b')
  await waitText(page, '#relay-feed', 'Visit your base shop')
  await page.evaluate(() => { (window as unknown as { drawReports: number[] }).drawReports.length = 0 })
  await reachBaseShop(page)
  await page.keyboard.press('e')
  await page.locator('#shop').waitFor()
  await waitText(page, '#shop-wallet', '0 Essence')
  assert.equal(await page.locator('#shop-search').inputValue(), '')
  await page.locator('#shop-results').getByText('Reinforced Armor', { exact: true }).click({ timeout: 7000 })
  await page.getByRole('button', { name: 'Equip · 100 Souls' }).click()
  await waitText(page, '#health-number', '365 / 365')
  await capture(page, 'vesper-shop')
  await page.locator('#close-shop').click()
  await locked(page)
  await page.keyboard.press('m')
  await page.locator('#relay-map.expanded').waitFor()
  await capture(page, 'vesper-map')
  await page.keyboard.press('m')
  await page.keyboard.down('Tab')
  try {
    await page.locator('#relay-score').waitFor()
    assert.equal(await page.locator('#relay-score tbody tr').count(), 8)
    await waitText(page, '#relay-score', 'Reinforced Armor')
  } finally { await page.keyboard.up('Tab') }
  await page.mouse.down()
  try { await page.waitForFunction(() => Number(document.querySelector('#ammo')?.textContent) < 24) }
  finally { await page.mouse.up() }
  await capture(page, 'vesper-court')
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementX: 1428, movementY: -98 })))
  await page.waitForTimeout(250)
  await capture(page, 'vesper-patron')
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementX: -1428, movementY: 98 })))
  const draws = await page.evaluate(() => [...(window as unknown as { drawReports: number[] }).drawReports])
  assert.ok(draws.some(count => count > 40))
  assert.ok(Math.max(...draws) < 200, 'Draw calls per frame exceeded 200: ' + Math.max(...draws))
  console.log('Chromium match lobby, restricted shop, itemization, map, scoreboard and firing passed. Peak draw calls ' + Math.max(...draws) + '.')

  await waitText(page, '#relay-prompt', 'Spectating', 35000)
  const first = await page.locator('#relay-prompt').innerText()
  await page.keyboard.press('BracketRight')
  await page.waitForFunction(prior => {
    const value = document.querySelector('#relay-prompt')?.textContent
    return value?.includes('Spectating') && value !== prior
  }, first)
  await capture(page, 'vesper-spectating')
  releaseGreen = true
  await waitText(page, '#pause-title', 'Blue wins', 12000)
  await capture(page, 'vesper-victory')
  for (const bot of bots) bot.room.send('roundReady', true)
  await page.locator('#round-ready').click()
  await waitText(page, '#lobby-status', 'Round begins')
  await waitText(page, '#scrim-population', 'Round 2')
  assert.deepEqual(errors, [])
  console.log('Chromium spectating, victory and rematch passed at 120 ms simulated RTT.')
} catch (error) {
  console.error(error)
  if (page!) {
    if (visuals) await capture(page, 'vesper-failure').catch(() => {})
    const title = await page.locator('#pause-title').textContent({ timeout: 2000 }).catch(() => '')
    const phase = await page.locator('#relay-phase').textContent({ timeout: 2000 }).catch(() => '')
    console.error('Match display', title, phase)
  }
  if (errors.length) console.error(errors.join('\n'))
  throw error
} finally {
  clearInterval(driving)
  await browser.close()
  await Promise.allSettled([...bots.map(bot => bot.room.leave()), scrim?.leave(), flightPeer?.leave()])
  await vite.close()
  await game.gracefullyShutdown(false)
}

async function reachBaseShop(page: Page) {
  await page.keyboard.down('a')
  await page.keyboard.down('s')
  try {
    await waitText(page, '#relay-prompt', 'Base shop', 8000)
  } finally {
    await page.keyboard.up('a')
    await page.keyboard.up('s')
  }
}

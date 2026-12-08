import { resetMovement } from '../packages/shared/movement/motor'
import { aimPose, facingOf } from '../packages/shared/combat/aim'
import { impulseBody } from '../packages/shared/combat/spatial'
import { createMatch, getOperator, operators, pickups, type Match } from '../packages/shared/match/world'
import { environmentDamage } from '../packages/shared/combat/damage'
import { setPracticeModule } from '../packages/shared/combat/practice'
import { droneOf } from '../packages/shared/combat/drone'
import { scatter } from '../packages/shared/match/loot'
import { parryTuning, pilotDash } from '../packages/content/combat/pilot'
import { salvageRules } from '../packages/content/match/salvage'
import { pilotWeapons, swordTuning } from '../packages/content/weapons/pilot'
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
import { browserLaunch } from './browser-launch'
import { createServer as createVite } from 'vite'
import { PilotRoom } from '../apps/server/room'
import { FFA_ROOM } from '../packages/shared/match/ffa'
import { encodeInput, type MatchSnapshot } from '../packages/shared/match/protocol'
import { minus, plus, unit, vec } from '../packages/shared/movement/math'

let testRound!: Match
class TestRoom extends PilotRoom {
  private placed = false

  protected override createMatch() {
    testRound = createMatch({ ...salvageRules, countdown: 1, duration: 120, supplyInterval: 7,
      supplyDescent: 1.2, supplyHealth: 25, supplyChipsMin: 4, supplyChipsMax: 4 }, undefined, 1, 47)
    return testRound
  }

  protected override stepMatch() {
    if (this.placed || this.session.status !== 'countdown' || this.session.tick + 1 < this.session.endAt) {
      super.stepMatch()
      return
    }
    this.placed = true
    // Place the browser and seven peers on the south apron for the visual profile.
    const marks = [vec(0, 0.018, 29), vec(-5.8, 0.018, 21), vec(-3.5, 0.018, 22.5), vec(-1.7, 0.018, 24),
      vec(0.9, 0.018, 22.4), vec(2.9, 0.018, 23.6), vec(5.1, 0.018, 22.5), vec(7.1, 0.018, 21)]
    for (const arena of operators(this.session)) {
      resetMovement(arena.movement, marks[arena.seat])
      if (arena.seat === 0) {
        setPracticeModule(arena, 'prism')
      }
    }
    super.stepMatch()
  }
}

function placeAt(id: string, position: ReturnType<typeof vec>) {
  resetMovement(getOperator(testRound, id)!.movement, position)
}

function directionFor(id: string, point: ReturnType<typeof vec>) {
  const arena = getOperator(testRound, id)!
  const { origin } = aimPose(arena.look.aimRig, arena.movement, arena.movement.position, arena.look.aim, arena.look.recoil)
  return unit(minus(point, origin))
}

interface Peer {
  room: Room
  sequence: number
  snapshot?: MatchSnapshot
  received: Map<number, MatchSnapshot>
}

const artifacts = process.env.BEDLOCK_PLAYTEST_DIR
const video = process.env.BEDLOCK_PLAYTEST_VIDEO
const rtt = Number(process.env.BEDLOCK_PLAYTEST_RTT ?? 120)
const quality = process.env.BEDLOCK_PLAYTEST_QUALITY ?? 'medium'
const networkOnly = process.env.BEDLOCK_PLAYTEST_NETWORK_ONLY === '1'
const width = Number(process.env.BEDLOCK_PLAYTEST_WIDTH ?? 1152)
const size = { width, height: Math.round(width * 0.625) }
const errors: string[] = []
const capture = async (page: Page, name: string) => {
  if (artifacts) await page.screenshot({ path: join(artifacts, name + '.png') })
}
const waitText = (page: Page, selector: string, value: string, timeout = 15000) =>
  page.waitForFunction(([selector, value]) => document.querySelector(selector)?.textContent?.includes(value),
    [selector, value], { timeout })
const locked = async (page: Page) => {
  await page.waitForFunction(() => document.pointerLockElement?.id === 'view')
  await page.locator('#pause').waitFor({ state: 'hidden' })
}
const unlocked = async (page: Page) => {
  await page.evaluate(() => document.exitPointerLock())
  await page.locator('#pause').waitFor()
}

async function awaitRespawn(page: Page, module: string) {
  await page.locator('#respawn').waitFor()
  await waitText(page, '#respawn-time', 'Fall')
  await page.locator('#respawn').waitFor({ state: 'hidden', timeout: 24000 })
  await locked(page)
  await waitText(page, '#drone-module', module)
}

async function until<T>(read: () => T | undefined | false, timeout = 12000): Promise<T> {
  const start = Date.now()
  do {
    const result = read()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 35))
  } while (Date.now() - start < timeout)
  throw new Error('Timed out waiting for authoritative state.')
}

function send(peer: Peer, yaw: number, pitch: number, wish = vec(),
  controls: { fire?: boolean; dash?: boolean; jump?: boolean; slash?: boolean; parry?: boolean } = {}) {
  if (!peer.snapshot) return
  const { fire = false, dash = false, jump = false, slash = false, parry = false } = controls
  peer.room.send('input', encodeInput(++peer.sequence, peer.snapshot.tick - 5, {
    aim: { yaw, pitch, shoulder: 1, ads: fire },
    movement: { facing: facingOf(yaw), wish, jump, jumpHeld: jump, crouch: false },
    combat: { fire, melee: false, meleePressed: slash, parryPressed: parry, dashPressed: dash },
  }, true, peer.snapshot.self.life.revision))
}

await RAPIER.init()
if (artifacts) await mkdir(artifacts, { recursive: true })
const http = createServer()
const game = new Server({
  transport: new WebSocketTransport({ server: http, maxPayload: 4096 }), greet: false, gracefullyShutdown: false,
})
game.define(FFA_ROOM, TestRoom)
await game.listen(0, '127.0.0.1')
game.simulateLatency(rtt)
const endpoint = 'http://127.0.0.1:' + (http.address() as AddressInfo).port
process.env.VITE_BEDLOCK_ENDPOINT = endpoint
const vite = await createVite({ server: { host: '127.0.0.1', port: 0, strictPort: true, watch: null, hmr: false } })
await vite.listen()
const origin = 'http://127.0.0.1:' + (vite.httpServer!.address() as AddressInfo).port

const hardware = process.env.BEDLOCK_PLAYTEST_GPU === 'hardware'
const browser = await chromium.launch({ ...browserLaunch(!hardware), headless: !hardware })
const context = await browser.newContext({ viewport: size, recordVideo: video ? { dir: video, size } : undefined })
const peers: Peer[] = []
let drive: ReturnType<typeof setInterval> | undefined

try {
  const page = await context.newPage()
  page.setDefaultTimeout(18000)
  page.on('pageerror', error => { errors.push(error.message); console.error('Browser page error', error.message) })
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.addInitScript({ content: `
    let calls = 0
    let sampledAt
    window.frameReports = []
    for (const key of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const original = WebGL2RenderingContext.prototype[key]
      WebGL2RenderingContext.prototype[key] = function (...args) {
        calls++
        return Reflect.apply(original, this, args)
      }
    }
    requestAnimationFrame(function sample(now) {
      if (calls && sampledAt !== undefined) window.frameReports.push({ calls, ms: now - sampledAt })
      if (window.frameReports.length > 240) window.frameReports.shift()
      sampledAt = now
      calls = 0
      requestAnimationFrame(sample)
    })
  ` })
  if (!networkOnly) {
    // Give the browser's local match a short test round, like the network TestRoom.
    await page.route(url => url.pathname.endsWith('/packages/content/match/salvage.ts') && !url.searchParams.has('playtest-original'),
      async route => {
        const original = new URL(route.request().url())
        original.searchParams.set('playtest-original', '1')
        const source = JSON.stringify(original.pathname + original.search)
        await route.fulfill({ contentType: 'text/javascript', body: [
          `export * from ${source}`,
          `import { salvageRules as rules } from ${source}`,
          'export const salvageRules = { ...rules, duration: 35 }',
        ].join('\n') })
      })
  }
  const gameRequests: string[] = []
  const record = (request: { url(): string }) => {
    if (request.url().startsWith(endpoint)) gameRequests.push(request.url())
  }
  page.on('request', record)
  await page.goto(origin + '/?quality=' + quality)
  await page.locator('#practice:enabled').waitFor()
  await page.evaluate(() => localStorage.setItem('bedlock-solo', JSON.stringify({ seed: 44, bots: 7, difficulty: 'Normal', speed: 1 })))
  await page.reload()
  await page.locator('#practice:enabled').waitFor()
  if (!networkOnly) {
  await capture(page, 'menu')
  await page.evaluate(async paths => {
    const { MatchConnection } = await import(paths.connection) as typeof import('../apps/client/connection')
    const { getOperator } = await import(paths.world) as typeof import('../packages/shared/match/world')
    const { environmentDamage } = await import(paths.damage) as typeof import('../packages/shared/combat/damage')
    const restart = MatchConnection.prototype.restart
    let ffaStarts = 0
    MatchConnection.prototype.restart = function (options, side, configure) {
      return restart.call(this, options, side, match => {
        configure?.(match)
        if (side) return
        const pilot = getOperator(match, this.id)!
        if (++ffaStarts === 1) {
          window.addEventListener('bedlock-test-death', () => environmentDamage(pilot, 'fall', 1000), { once: true })
        } else {
          MatchConnection.prototype.restart = restart
          // The accelerated fixture measures the result UI. The earlier life tests death.
          pilot.life.spawnProtectedUntil = match.endAt + 1
        }
      })
    }
  }, { connection: '/apps/client/connection.ts', world: '/packages/shared/match/world.ts', damage: '/packages/shared/combat/damage.ts' })
  await page.locator('#open-play').click()
  await page.locator('#play').click()
  await locked(page)
  await waitText(page, '#pilot-rank', '/ 8 · 0 chips')
  await waitText(page, '#pilot-time', '0:3')
  await page.keyboard.down('Tab')
  try {
    await page.getByRole('columnheader', { name: 'Chips' }).waitFor()
    assert.equal(await page.locator('#match-score tbody th').filter({ hasText: '· Bot' }).count(), 7)
  } finally { await page.keyboard.up('Tab') }
  await page.keyboard.press('F2')
  await page.waitForFunction(() => document.querySelector('#bot-debug tbody')?.children.length === 7)
  await page.keyboard.press('F4')
  await page.waitForFunction(() => document.querySelector('#game')?.getAttribute('data-spectating') === 'true')
  await capture(page, 'solo-bots')
  await page.keyboard.press('F4')
  await page.evaluate(() => window.dispatchEvent(new Event('bedlock-test-death')))
  await awaitRespawn(page, 'Bolt')
  console.log('Local FFA respawn kept pointer lock and restored the base drone module.')
  await unlocked(page)
  await page.locator('#open-developer').click()
  await page.locator('#solo-speed').selectOption('32')
  await page.locator('#menu-back').click()
  await page.locator('#restart-solo').click()
  await locked(page)
  await waitText(page, '#lobby-status', 'win', 120000)
  assert.equal(await page.locator('#lobby-roster li').count(), 8)
  await capture(page, 'solo-results')
  await page.locator('#leave-match').click()
  await page.locator('#open-developer').click()
  await page.locator('#solo-speed').selectOption('1')

  await page.locator('#practice-side').selectOption('pilot')
  await page.locator('#practice-battle').click()
  await locked(page)
  await page.locator('#boss-hud').waitFor({ timeout: 10000 })
  await page.waitForTimeout(250)
  await page.keyboard.down('w')
  await page.mouse.down()
  await page.waitForTimeout(1000)
  await page.mouse.up()
  await page.keyboard.up('w')
  await capture(page, 'practice-titan-pilots')
  await unlocked(page)
  await page.locator('#leave-match').click()

  await page.locator('#open-developer').click()
  await page.locator('#practice-side').selectOption('squad')
  await page.locator('#practice-battle').click()
  await locked(page)
  await page.locator('#boss-hud').waitFor({ timeout: 10000 })
  await page.waitForTimeout(250)
  await waitText(page, '#boss-role', 'Q Strike')
  await waitText(page, '#boss-survivors', '4 pilots alive')
  await waitText(page, '#titan-leap', 'Ready')
  await page.keyboard.press('Space')
  await page.waitForTimeout(350)
  await page.mouse.click(size.width / 2, size.height / 2, { button: 'right' })
  await page.waitForFunction(() => document.querySelector('#titan-charge')?.textContent !== 'Ready')
  await page.mouse.down()
  await page.waitForTimeout(750)
  await page.mouse.up()
  await capture(page, 'practice-titan-squad')
  await unlocked(page)
  await page.locator('#leave-match').click()

  await page.locator('#practice').click()
  await locked(page)
  await page.locator('#equipment-hud').waitFor()
  await page.waitForTimeout(350)
  await waitText(page, '#drone-module', 'Bolt')
  await waitText(page, '#drone-action', 'Deploy')
  await waitText(page, '#pilot-weapon', pilotWeapons.pistol.name)
  assert.equal(await page.locator('#ammo').textContent(), '∞')
  await capture(page, 'practice-ground')

  await unlocked(page)
  await page.locator('#open-developer').click()
  const cooldowns = page.getByRole('checkbox', { name: 'Grapple cooldown' })
  assert.equal(await cooldowns.isChecked(), true)
  await cooldowns.uncheck()
  await page.locator('#practice-module-choice').selectOption('scatter')
  await page.locator('#reset-range').click()
  assert.equal(await cooldowns.isChecked(), false)
  await page.locator('#menu-back').click()
  await page.locator('#play').click()
  await locked(page)
  await waitText(page, '#drone-module', 'Scatter')
  await page.keyboard.press('e')
  await waitText(page, '#drone-action', 'Recall')
  await waitText(page, '#weapon-state', 'Recall the drone')
  await page.keyboard.press('e')
  await waitText(page, '#drone-action', 'Deploy', 8000)
  await unlocked(page)
  await page.locator('#open-developer').click()
  await cooldowns.check()

  // Give the sword drill its own stationary target. The previous shockwave can move it.
  await page.locator('#reset-range').click()
  await page.locator('#menu-back').click()
  await page.locator('#play').click()
  await locked(page)
  await page.keyboard.press('h')
  await page.keyboard.down('w')
  try {
    await page.waitForFunction(() => {
      const z = document.querySelector('#debug-position')?.textContent?.split(' / ').at(2)
      return z !== undefined && Number(z) < 32.3
    })
  } finally { await page.keyboard.up('w') }
  await page.keyboard.press('q')
  await waitText(page, '#hit-damage', String(swordTuning.damage))
  await capture(page, 'melee-contact')
  await unlocked(page)
  await page.locator('#open-developer').click()
  await page.locator('#reset-range').click()
  await page.locator('#menu-back').click()
  await page.locator('#play').click()
  await locked(page)
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementY: -174 })))
  await capture(page, 'practice-upward')
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementY: 174 })))
  await page.keyboard.press('h')
  await page.mouse.down()
  try { await page.waitForFunction(() => document.querySelector('#hit-marker')?.hasAttribute('hidden') === false, undefined, { timeout: 8000 }).catch(() => {}) }
  finally { await page.mouse.up() }
  await page.keyboard.press('h')
  await page.keyboard.press('q')
  await page.keyboard.press('Space')
  await page.keyboard.down('Shift')
  try {
    await waitText(page, '#mode', 'Boost')
    await page.waitForFunction(() => (document.querySelector('#fuel-fill') as HTMLMeterElement).value < 83)
    await capture(page, 'boost-ground')
    await page.mouse.move(580, 520)
    await capture(page, 'boost-downward')
  } finally { await page.keyboard.up('Shift') }
  await page.keyboard.down('q')
  try {
    await waitText(page, '#weapon-state', 'Heavy melee charge')
    await page.waitForFunction(() => document.querySelector('#weapon-state')?.textContent === '')
    await capture(page, 'heavy-melee')
  } finally { await page.keyboard.up('q') }
  await unlocked(page)
  await page.locator('#open-developer').click()
  await page.locator('#practice-module-choice').selectOption('rocket')
  await page.locator('#reset-range').click()
  await page.locator('#menu-back').click()
  await page.locator('#play').click()
  await locked(page)
  await page.locator('#equipment-hud').waitFor()
  await waitText(page, '#drone-module', 'Rocket')
  await waitText(page, '#ammo', '100')
  await capture(page, 'practice-launcher')
  // Rocket shots spend module charge until the module burns out back to the base Bolt.
  await page.mouse.down()
  try { await waitText(page, '#drone-module', 'Bolt', 30000) }
  finally { await page.mouse.up() }
  await waitText(page, '#pilot-weapon', pilotWeapons.pistol.name)
  assert.equal(await page.locator('#ammo').textContent(), '∞')
  await unlocked(page)
  await page.locator('#leave-match').click()
  assert.equal(await cooldowns.isVisible(), false)
  assert.deepEqual(gameRequests, [])
  page.off('request', record)
  console.log('Chromium solo FFA-to-Titan results, bot spectating, both Titan practice roles, range abilities and a confirmed sword hit passed offline.')
  }

  await page.locator('#open-play').click()
  await page.locator('#join-match').click()
  await waitText(page, '#network-population', '1 / 8')
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await page.locator('#invite-match').click()
  const code = new URL(await page.locator('#invite-link').inputValue()).searchParams.get('ffa')
  assert.ok(code)
  for (let index = 0; index < 7; index++) {
    const room = await new Client(endpoint).joinById(code)
    const peer: Peer = { room, sequence: 0, received: new Map() }
    peers.push(peer)
    room.onMessage<MatchSnapshot>('snapshot', snapshot => {
      peer.snapshot = snapshot
      peer.received.set(snapshot.tick, snapshot)
      if (peer.received.size > 80) peer.received.delete(peer.received.keys().next().value!)
    })
    room.send('ready')
    room.send('roundReady', true)
  }
  await waitText(page, '#network-population', '8 / 8')
  await page.locator('#round-ready').click()
  await page.locator('#play').waitFor()
  await page.locator('#play').click()
  await locked(page)
  await waitText(page, '#network-population', 'Match in progress')
  const atStart = await until(() => peers[0].snapshot?.ffa.status === 'live' && peers[0].snapshot)
  const browserId = atStart.operators.find(player => player.seat === 0)!.id
  await waitText(page, '#drone-module', 'Prism')
  await page.keyboard.press('e')
  // Peers see the deployed drone through the operator view and its mirror form through the entity stream.
  await until(() => [...peers[0].received.values()].some(snapshot => snapshot.operators.some(actor =>
    actor.id === browserId && actor.drone && actor.drone.phase !== 'docked')))
  await until(() => [...peers[0].received.values()].some(snapshot => snapshot.events.some(({ owner, event }) =>
    owner === browserId && event.type === 'drone' && event.phase === 'deploy')))
  await page.keyboard.press('e')
  await until(() => droneOf(getOperator(testRound, browserId)!)?.phase === 'docked')
  assert.equal(await page.locator('#equipment-stack').getByText('Grapple').count(), 0)
  assert.equal(await page.locator('#grapple-action kbd').textContent(), 'T')
  placeAt(browserId, vec(4, 0.018, 38))
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementY: 105 })))
  await page.keyboard.down('t')
  try {
    await page.locator('#grapple-action.attached').waitFor()
    await until(() => peers[0].snapshot?.operators.find(actor => actor.id === browserId)?.grapple)
  } finally { await page.keyboard.up('t') }
  await page.locator('#grapple-action.cooling').waitFor()
  await until(() => [...peers[0].received.values()].some(snapshot => snapshot.events.some(({ owner, event }) =>
    owner === browserId && event.type === 'ability' && event.ability === 'grapple' && event.cue === 'release')))
  await until(() => peers[0].snapshot && !peers[0].snapshot.operators.find(actor => actor.id === browserId)?.grapple)
  await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { movementY: -105 })))
  console.log(`Grapple attachment and release replicated at ${rtt} ms simulated RTT.`)
  assert.equal(await page.locator('#dash-hud-key').textContent(), 'Shift tap')
  const dashEvents = () => [...peers[0].received.values()].flatMap(frame => frame.events)
    .filter(({ owner, event }) => owner === browserId && event.type === 'dash')
  await page.keyboard.press('Shift')
  const firstDash = await until(() => dashEvents()[0])
  await until(() => peers[0].snapshot && peers[0].snapshot.tick > firstDash.tick + pilotDash.rearmTicks + 3)
  assert.equal(dashEvents().length, 1)
  const parryTarget = atStart.operators.find(player => player.seat === 0)!
  const attacker = peers[0]
  const facing = facingOf(parryTarget.aim.yaw)
  const guardPosition = vec(0, 0.018, 29)
  placeAt(browserId, guardPosition)
  placeAt(attacker.room.sessionId, plus(guardPosition, vec(facing.x * -2.15, 0, facing.z * -2.15)))
  await page.keyboard.press('f')
  await until(() => attacker.snapshot?.operators.some(actor => actor.id === browserId && actor.guarding))
  const attackerPilot = getOperator(testRound, attacker.room.sessionId)!
  const attackerHealth = attackerPilot.vitals.value
  attackerPilot.vitals.value = attackerPilot.vitals.max * 0.75
  send(attacker, parryTarget.aim.yaw, 0, vec(), { slash: true })
  await until(() => [...attacker.received.values()].some(snapshot => snapshot.events.some(({ event }) =>
    event.type === 'parry' && event.source === browserId && event.attacker === attacker.room.sessionId)))
  const staggered = await until(() => [...attacker.received.values()].find(({ self, tick }) =>
    (self.defense.staggerUntil ?? 0) > tick))
  assert.ok(Math.abs(staggered.self.defense.recovery.impulseUsed - parryTuning.shove * 1.15) < 1e-8)
  attackerPilot.vitals.value = attackerHealth
  // Keep the launched peer on the apron for the later supply-capsule check.
  placeAt(attackerPilot.id, vec(0, 0.018, 26))

  const defender = peers[1]
  const striker = peers[2]
  const lootPeer = peers[0]
  const airborneTarget = getOperator(testRound, browserId)!
  const knownLoot = { kind: 'module', module: 'scatter', charge: 57 } as const
  const before = testRound.nextId
  scatter(testRound, airborneTarget, vec(10, 0.018, 28), knownLoot)
  const drop = await until(() => lootPeer.snapshot?.ffa.pickups.find(item => item.id > before && item.kind === 'module'))
  placeAt(browserId, drop!.position)
  await until(() => droneOf(airborneTarget)?.module === 'scatter')
  await waitText(page, '#combat-notice', 'Scatter module mounted')
  await waitText(page, '#drone-module', 'Scatter')
  airborneTarget.movement.position = vec(46, 9, 40)
  airborneTarget.movement.velocity = vec(0, 13, -25)
  airborneTarget.movement.grounded = false
  environmentDamage(airborneTarget, 'fall', 250)
  const dropped = pickups(testRound).find(item => item.id > drop!.id && item.kind === 'module')
  assert.ok(dropped?.kind === 'module')
  assert.deepEqual([dropped.module, dropped.charge], ['scatter', 57])
  await until(() => [...lootPeer.received.values()].some(frame => frame.ffa.pickups.some(item => item.id === dropped.id)))
  await awaitRespawn(page, 'Bolt')
  assert.equal(droneOf(airborneTarget)?.module, 'base')
  console.log('Online FFA module drop with exact charge and respawn passed.')

  const reboundPeer = peers[3]
  const reboundPilot = getOperator(testRound, reboundPeer.room.sessionId)!
  // The west face of the east perimeter wall is about 15 launch ticks away.
  const pressOffset = Math.max(0, 12 - Math.round(rtt * 0.06))
  placeAt(reboundPilot.id, vec(50.55, 1.8, 9))
  const launchedAt = reboundPilot.world.tick
  const launchCause = { kind: 'actor', source: striker.room.sessionId } as const
  impulseBody(reboundPilot.world, reboundPilot.id, { vector: vec(20), strong: true, cause: launchCause })
  const { resistUntil, reboundUntil } = reboundPilot.defense.recovery
  assert.ok(reboundUntil && reboundUntil > launchedAt, 'The launch fixture must grant a rebound window')
  impulseBody(reboundPilot.world, reboundPilot.id, { vector: vec(1), strong: true, cause: launchCause })
  assert.equal(reboundPilot.defense.recovery.reboundUntil, reboundUntil)
  assert.equal(reboundPilot.defense.recovery.resistUntil, resistUntil)
  let jumpSent = false
  const reboundSamples: unknown[] = []
  const stopRebound = reboundPeer.room.onMessage<MatchSnapshot>('snapshot', frame => {
    if (frame.tick >= launchedAt && frame.tick < launchedAt + 28) {
      reboundSamples.push({ tick: frame.tick - launchedAt, ack: frame.ack, x: frame.self.movement.position.x,
        vx: frame.self.movement.velocity.x, armed: frame.self.defense.recovery.reboundInputUntil })
    }
    if (jumpSent || frame.tick < launchedAt + pressOffset) return
    jumpSent = true
    send(reboundPeer, -Math.PI / 2, 0, vec(), { jump: true })
  })
  const rebound = await until(() => [...reboundPeer.received.values()].flatMap(frame => frame.events).find(
    ({ owner, event, tick }) => owner === reboundPilot.id && event.type === 'rebound' && tick > launchedAt))
    .catch(error => { throw new Error('Rebound fixture did not reach the wall with a buffered jump. ' + JSON.stringify(reboundSamples), { cause: error }) })
    .finally(stopRebound)
  assert.equal(reboundPilot.defense.recovery.reboundUntil, undefined)
  console.log(`Timed jump rebounded from the perimeter wall ${rebound.tick - launchedAt} ticks after launch at ${rtt} ms RTT.`)

  drive = setInterval(() => {
    for (const [index, peer] of peers.entries()) {
      const sign = Math.sin(Date.now() / 310 + index * 0.73) > 0 ? 1 : -1
      send(peer, index * 0.33, 0, vec(sign, 0, 0))
    }
  }, 42)
  await page.evaluate(() => {
    (window as unknown as { frameReports: unknown[] }).frameReports.length = 0
  })
  await page.waitForTimeout(750)
  await capture(page, 'eight-pilots')
  await page.waitForTimeout(2800)
  await page.waitForFunction(() => (window as unknown as { frameReports: unknown[] }).frameReports.length >= 8,
    undefined, { timeout: 30000 })
  const frames = await page.evaluate(() => (window as unknown as { frameReports: { calls: number; ms: number }[] }).frameReports)
  const percentile = (value: number[], p: number) => value.sort((a, b) => a - b)[Math.round((value.length - 1) * p)]
  const peak = Math.max(...frames.map(frame => frame.calls))
  assert.ok(frames.length >= 8, 'Expected a sample of rendered frames')
  assert.ok(peak > 25 && peak < 200, 'Unexpected draw-call count: ' + peak)
  console.log(`Eight-pilot profile (${size.width}×${size.height} ${quality}, ${frames.length} frames). WebGL draws p50 ${percentile(frames.map(f => f.calls), 0.5)}, peak ${peak}. Frame time p50 ${percentile(frames.map(f => f.ms), 0.5).toFixed(1)} ms, p95 ${percentile(frames.map(f => f.ms), 0.95).toFixed(1)} ms.`)
  clearInterval(drive)
  drive = undefined
  await page.keyboard.down('Shift')
  try {
    await page.waitForFunction(() => (document.querySelector('#fuel-fill') as HTMLMeterElement).value < 87)
    await until(() => peers[0].snapshot?.operators.some(actor => actor.id === browserId && Math.hypot(actor.boost.x, actor.boost.y, actor.boost.z) > 0.8))
  } finally { await page.keyboard.up('Shift') }

  const supplier = peers[0]
  const supply = await until(() => supplier.snapshot?.ffa.supplies.find(item => item.height === 0))
  const shooter = supplier.room.sessionId
  placeAt(shooter, plus(supply.position, vec(0, 0.02, 3.5)))
  // Keep the browser player clear of the shooter's third-person aim ray.
  placeAt(browserId, plus(supply.position, vec(5.2, 0.02)))
  const point = plus(supply.position, vec(0, 0.66))
  const shoot = setInterval(() => {
    const direction = directionFor(shooter, point)
    send(supplier, Math.atan2(-direction.x, -direction.z), Math.asin(direction.y), vec(), { fire: true })
  }, 20)
  await capture(page, 'supply-capsule')
  const broken = await until(() => {
    const frame = supplier.snapshot
    if (frame && !frame.ffa.supplies.some(item => item.id === supply.id)
      && frame.ffa.pickups.some(item => item.kind === 'chip')) return frame
  }).finally(() => clearInterval(shoot))
  const chip = broken.ffa.pickups.find(item => item.kind === 'chip')!
  const duplicate = await until(() => peers[1].received.get(broken.tick))
  assert.deepEqual(broken.ffa, duplicate.ffa)
  assert.deepEqual(broken.operators, duplicate.operators)
  placeAt(browserId, chip.position)
  await waitText(page, '#pilot-rank', 'chips')
  const progressed = await until(() => supplier.snapshot?.ffa.ranking.find(row => row.id === browserId && row.carried > 0))
  assert.equal(progressed.id, browserId)
  testRound.endAt = Math.min(testRound.endAt, testRound.tick + 120)
  await waitText(page, '#lobby-status', 'win', 24000)
  for (const peer of peers) peer.room.send('roundReady', true)
  await page.locator('#round-ready').click()
  await waitText(page, '#network-population', 'Round 2')
  const rematch = await until(() => supplier.snapshot?.ffa.round === 2 && supplier.snapshot)
  assert.equal(rematch.self.drone?.module, 'base')
  assert.equal(rematch.ffa.candidate, null)
  assert.ok(rematch.ffa.ranking.every(row => !row.banked && !row.carried && !row.kills && !row.deaths))
  assert.deepEqual(errors, [])
  console.log(`Chromium plus seven Colyseus peers passed at ${rtt} ms simulated RTT. Drone deploy and recall, parry, modules, respawn, salvage result and rematch agreed.`)
} finally {
  if (drive) clearInterval(drive)
  await context.close()
  await browser.close()
  await Promise.allSettled(peers.map(peer => peer.room.leave()))
  await vite.close()
  await game.gracefullyShutdown(false)
}

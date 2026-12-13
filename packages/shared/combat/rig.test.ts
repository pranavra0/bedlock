import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { health, motion } from './components'
import { flight } from './flight-components'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { addBody } from './spatial'
import { equipRig, tetherAnchor } from './rig'
import { createVitals } from './rules'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat } from './world'

const worlds: ReturnType<typeof createCombatWorld>[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(200, 1, 200), tone: 'floor' }
const input = (dash = false): ArenaInput => ({
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false, dashPressed: dash },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
})

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

it('swings past an unfamiliar damageable body, dashes independently and replays a grapple release', () => {
  const wall: StageBox = { center: vec(3, 8, -23), size: vec(5, 10, 1), tone: 'wall' }
  const world = createCombatWorld([floor, wall], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 4, 0), { id: 'pilot' })
  equipRig(pilot, 'tether')
  pilot.movement.velocity = vec(14, 0, 0)
  const fuel = pilot.movement.rocket.fuel
  // A body under the crosshair is never a terrain anchor.
  world.entities.create('crate')
  addBody(world, 'crate', { position: vec(0, 5.3, -14) }, { velocity: vec() }, { mass: 1 })
  world.entities.set('crate', health, createVitals(30))
  const aim = { ...input().aim, yaw: -0.019 }
  const command = (grapplePressed: boolean, grappleHeld: boolean, dash = false): ArenaInput => ({
    ...input(dash), aim, combat: { ...input(dash).combat, grapplePressed, grappleHeld },
  })
  const step = (value: ArenaInput) => stepCombat(world, [{ pilot, input: value }], true, false)

  const anchor = tetherAnchor(pilot, aim)
  expect(anchor?.z).toBeCloseTo(-22.5, 1)
  step(command(true, true))
  expect(pilot.rig.tether?.anchor).toEqual(anchor)
  expect(world.entities.get('crate', motion)!.velocity).toEqual(vec())
  expect(pilot.movement.velocity.x).toBeGreaterThan(13)
  expect(pilot.movement.rocket.fuel).toBe(fuel)

  for (let tick = 0; tick < 10; tick++) step(command(false, true))
  expect(pilot.movement.velocity.z).toBeLessThan(-8)
  step(command(false, true, true))
  expect(world.events.some(({ event }) => event.type === 'dash')).toBe(true)
  expect(pilot.rig.tether).toBeDefined()
  expect(pilot.movement.rocket.fuel).toBeLessThan(fuel)

  const saved = snapshotPilot(pilot)
  step(command(false, false))
  const released = snapshotPilot(pilot)
  expect(released.rig.tether).toBeUndefined()
  expect(released.rig.tetherReadyAt).toBeGreaterThan(world.tick)
  expect(tetherAnchor(pilot, aim)).toBeUndefined()
  restorePilot(pilot, saved)
  step(command(false, false))
  expect(snapshotPilot(pilot)).toEqual(released)
})

it('lets an Anchor hover in place without fuel while its tank stays a budget of darts', () => {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 12, 0), { id: 'pilot' })
  equipRig(pilot, 'anchor')
  pilot.movement.velocity = vec(0, 0, -20)
  pilot.movement.rocket.fuel = 40
  const hover: ArenaInput = { ...input(), movement: { ...input().movement, boost: true } }
  for (let tick = 0; tick < 300; tick++) stepCombat(world, [{ pilot, input: hover }], true, false)
  expect(pilot.movement.grounded).toBe(false)
  expect(Math.abs(pilot.movement.velocity.z)).toBeLessThan(0.5)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(40)
})

it('restores hunt progress and fires one piercing volley on a successful Seraph dash', () => {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 4, 0), { id: 'pilot' })
  pilot.rig.relics = ['Heart']
  const saved = snapshotPilot(pilot)
  delete pilot.rig.relics
  restorePilot(pilot, saved)
  expect(pilot.rig.relics).toEqual(['Heart'])
  delete pilot.rig.relics
  const targets = [-12, -18].map(z => {
    const id = 'bell' + z
    world.entities.create(id)
    addBody(world, id, { position: vec(0, 5, z) }, { velocity: vec() }, { mass: 2 })
    const vitals = createVitals(150)
    addPropHurtbox(world, id, [{ center: vec(), shape: sphereShape(0.4) }], vitals)
    return vitals
  })
  equipRig(pilot, 'seraph')
  for (let i = 0; i < 2; i++) stepCombat(world, [{ pilot, input: input(true) }], true, false)
  expect(world.entities.values(flight)).toHaveLength(5)
  for (let i = 0; i < 10; i++) stepCombat(world, [{ pilot, input: input() }], true, false)
  for (const target of targets) expect(target.value).toBeLessThan(150)
})

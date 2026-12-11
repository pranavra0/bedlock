import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { health, motion } from './components'
import { addBody } from './spatial'
import { equipRig } from './rig'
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

it('hooks an unfamiliar living body with the Tether, yanks it, and replays the line from a snapshot', () => {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 0.02, 0), { id: 'pilot' })
  equipRig(pilot, 'tether')
  // A floating crate with health and a body: no pilot or dummy code knows about it.
  const crate = { velocity: vec() }
  world.entities.create('crate')
  addBody(world, 'crate', { position: vec(0, 1.3, -14) }, crate, { mass: 1 })
  world.entities.set('crate', health, createVitals(30))

  stepCombat(world, [{ pilot, input: input(true) }], true, false)
  expect(pilot.rig.tether?.target).toBe('crate')
  expect(world.entities.get('crate', motion)!.velocity.z).toBeGreaterThan(5)

  const saved = snapshotPilot(pilot)
  for (let tick = 0; tick < 10; tick++) stepCombat(world, [{ pilot, input: input() }], true, false)
  expect(pilot.movement.velocity.z).toBeLessThan(-5)
  const reeled = pilot.movement.position.z

  restorePilot(pilot, saved)
  expect(pilot.rig.tether?.target).toBe('crate')
  expect(pilot.movement.tuning.rocket).toMatchObject({ hover: true })
  expect(reeled).toBeLessThan(-0.5)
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

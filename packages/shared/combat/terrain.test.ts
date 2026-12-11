import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities } from '../../content/abilities/pilot'
import { heightfield } from '../../content/maps/architecture'
import { vec } from '../movement/math'
import { sampleHeightfield } from '../physics/heightfield'
import { motion, transform } from './components'
import { spawnFlight } from './projectiles'
import { spawnForceField } from './spatial'
import { ticks } from './rules'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat, stepPilot, type CombatWorld } from './world'
import type { ArenaInput } from './combat-input'

const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  combat: { fire: false, melee: false, meleePressed: false },
}

it('bounces a test flight off a heightfield slope along the slope normal', () => {
  // A 25° bank rising toward -z.
  const field = heightfield(vec(), { x: 60, z: 60 }, 1.5, (_, z) => -z * Math.tan(25 * Math.PI / 180))
  const world = createCombatWorld([field])
  worlds.push(world)
  const orb = { ...pilotAbilities.dodgeball, radius: 0.6, speed: 6, duration: 4, launch: undefined }
  const ball = spawnFlight(world, 'test-orb', vec(0, 6, 0), vec(0, -1), orb, { kind: 'ability', ability: 'dodgeball' })
  let bounced = false
  for (let tick = 0; tick < 90 && !bounced; tick++) {
    stepCombat(world, [])
    const { velocity } = world.entities.get(ball, motion)!
    bounced = velocity.y > 0
  }
  expect(bounced).toBe(true)
  const { velocity } = world.entities.get(ball, motion)!
  const { position } = world.entities.get(ball, transform)!
  // The bank faces +z, so the rebound carries the orb downhill and clear of the ground.
  expect(velocity.z).toBeGreaterThan(2)
  expect(position.y - orb.radius).toBeGreaterThan(sampleHeightfield(field, position.x, position.z)! - 0.05)
})

it('pulls a jumping pilot over a heightfield crest with a Skyhook field without snagging', () => {
  // A rounded ridge across x with its crest at z = 0. Grounded friction outweighs a distant pull
  // on any floor, so the pilot hops and the field carries it over.
  const ridge = (_: number, z: number) => 3.5 * Math.exp(-(z * z) / 40)
  const field = heightfield(vec(), { x: 40, z: 40 }, 1.5, ridge)
  const world = createCombatWorld([field])
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, ridge(0, 3) + 0.3, 3))
  for (let tick = 0; tick < 20; tick++) stepPilot(pilot, idle)
  expect(pilot.movement.grounded).toBe(true)
  const { strength, radius } = { strength: 64, radius: 10 }
  // The hovering gunbot holds the field past the crest. Fields need a clear line to the body.
  spawnForceField(world, 'hook', vec(0, 4.2, -2.5), world.tick + ticks(3), { strength, radius })
  stepPilot(pilot, { ...idle, movement: { ...idle.movement, jump: true } })
  let crossed = false
  for (let tick = 0; tick < ticks(2); tick++) {
    stepPilot(pilot, idle)
    const { position } = pilot.movement
    crossed ||= position.z < -1
    expect(position.y).toBeGreaterThan(sampleHeightfield(field, position.x, position.z)! - 0.05)
  }
  expect(crossed).toBe(true)
})

import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceMap } from '../../content/maps/sluice'
import { railPath, traversalNetwork } from '../../content/traversal/network'
import { railTuning, type LaunchPad } from '../../content/traversal/network'
import type { ArenaInput } from '../combat/combat-input'
import { restorePilot, snapshotPilot } from '../combat/combat-snapshot'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat } from '../combat/world'
import { resetMovement } from './motor'
import { vec } from './math'

const worlds: ReturnType<typeof createCombatWorld>[] = []
const idle = (jump = false): ArenaInput => ({
  movement: { wish: vec(), facing: vec(0, 0, -1), jump, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
})

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

// Small synthetic network keeps traversal coverage independent of playable maps.
const pad: LaunchPad = { kind: 'launch', id: 'test-pad', position: vec(20, 0.018, 20), radius: 2.4, velocity: vec(0, 35, -15) }
const testMap = { ...sluiceMap, traversal: traversalNetwork([
  { id: 'loop', kind: 'express', loop: true, path: railPath(Array.from({ length: 64 }, (_, i) =>
    vec(230 * Math.cos(i / 64 * Math.PI * 2), 38, 230 * Math.sin(i / 64 * Math.PI * 2))), { loop: true, spacing: 3 }) },
], [pad]) }
function stage() {
  const world = createCombatWorld(testMap, { authoritative: true })
  worlds.push(world)
  return { world, pilot: spawnPilot(world, testMap.practice.spawn, { id: 'pilot' }) }
}

it('catches the express loop from above, rides it at cruise through a snapshot, and hops off', () => {
  const { world, pilot } = stage()
  // Just over the loop's east point, falling while drifting along it (+z there).
  resetMovement(pilot.movement, vec(230, 39, 0))
  pilot.movement.velocity = vec(0, -2, 6)
  for (let tick = 0; tick < 10; tick++) stepCombat(world, [{ pilot, input: idle() }], true, false)
  expect(pilot.movement.mode).toBe('Grind')
  const saved = snapshotPilot(pilot)
  for (let tick = 0; tick < 120; tick++) stepCombat(world, [{ pilot, input: idle() }], true, false)
  const ride = pilot.movement.traversal.ride!
  expect(ride.speed).toBeCloseTo(railTuning.express.cruise, 0)
  expect(pilot.movement.position.y).toBeCloseTo(38.24, 1)
  // Replaying from the snapshot lands on the same rail state.
  const replay = { ...ride }
  restorePilot(pilot, saved)
  for (let tick = 0; tick < 120; tick++) stepCombat(world, [{ pilot, input: idle() }], true, false)
  expect(pilot.movement.traversal.ride).toEqual(replay)
  stepCombat(world, [{ pilot, input: idle(true) }], true, false)
  expect(pilot.movement.traversal.ride).toBeUndefined()
  expect(pilot.movement.velocity.y).toBeGreaterThan(4)
})

it('throws a pilot that steps on a launch pad', () => {
  const { world, pilot } = stage()
  resetMovement(pilot.movement, { ...pad.position, y: pad.position.y + 0.5 })
  stepCombat(world, [{ pilot, input: idle() }], true, false)
  expect(pilot.movement.velocity.y).toBeGreaterThan(25)
})

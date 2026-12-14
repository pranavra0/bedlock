import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { flat, length, vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { applyRoleProfile } from './combatant'
import { patchedRig, setPatchCounts } from './patches'
import { equipRig, rigTuning } from './rig'
import { setPracticeLoadout } from './practice'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat } from './world'
import { headline, patchPower, movementPatches, patchEffects } from '../../content/patches/pilot'
import { pilotRigs, rigDash, rigMovement } from '../../content/rigs/pilot'
import { pilotWeapons } from '../../content/weapons/pilot'

const worlds: ReturnType<typeof createCombatWorld>[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(400, 1, 400), tone: 'floor' }
const run = (options: { dash?: boolean; wish?: boolean; fire?: boolean } = {}): ArenaInput => ({
  movement: { wish: options.wish === false ? vec() : vec(0, 0, -1), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: Boolean(options.fire), melee: false, meleePressed: false, dashPressed: Boolean(options.dash) },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
})

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function grounded(rig?: 'keel' | 'kite') {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 0.02, 0), { id: 'pilot' })
  if (rig) equipRig(pilot, rig)
  for (let tick = 0; tick < 5; tick++) stepCombat(world, [{ pilot, input: run({ wish: false }) }], true, false)
  expect(pilot.movement.grounded).toBe(true)
  return { world, pilot }
}

const speed = (pilot: ReturnType<typeof grounded>['pilot']) => length(flat(pilot.movement.velocity))

it('skates a Keel ground dash on while WASD holds the run, where a standard run brakes back to a run', () => {
  const keel = grounded('keel')
  const standard = grounded()
  for (const { world, pilot } of [keel, standard]) {
    stepCombat(world, [{ pilot, input: run({ dash: true }) }], true, false)
    for (let tick = 0; tick < 30; tick++) stepCombat(world, [{ pilot, input: run() }], true, false)
  }
  const keelRun = pilotRigs.keel.ground!.runSpeed!
  const skate = pilotRigs.keel.skate!
  // Half a second in, the Keel has lost only its bleed; the standard pilot is back at its run speed.
  const dashed = rigDash('keel').burstSpeed + rigDash('keel').groundSpeed
  expect(speed(keel.pilot)).toBeGreaterThan(dashed - skate.bleed * 0.6)
  expect(speed(keel.pilot)).toBeGreaterThan(keelRun + 5)
  expect(speed(standard.pilot)).toBeCloseTo(rigMovement(undefined).runSpeed * headline('stride', 0), 1)

  // Letting go of WASD stops the skate.
  for (let tick = 0; tick < 30; tick++) stepCombat(keel.world, [{ pilot: keel.pilot, input: run({ wish: false }) }], true, false)
  expect(speed(keel.pilot)).toBeLessThan(0.5)
})

it('charges a Keel less fuel for a ground dash than for an air dash', () => {
  const { world, pilot } = grounded('keel')
  const capacity = pilot.baseline.movement.rocket.capacity
  const before = pilot.movement.rocket.fuel
  stepCombat(world, [{ pilot, input: run({ dash: true }) }], true, false)
  const dash = rigDash('keel')
  expect(before - pilot.movement.rocket.fuel).toBeCloseTo(capacity * dash.fuelFraction * dash.groundFuel, 6)
})

it('reads Lift, Thrust and Turn through the Keel skate, on top of the headline jet stats', () => {
  const k = movementPatches.skate
  const keel = rigMovement('keel')
  const patched = patchedRig('keel', { lift: 2, thrust: 3, turn: 1 })
  expect(patched.rocket.maxSpeed).toBeCloseTo(keel.rocket.maxSpeed * headline('momentum', 3), 9)
  expect(patched.ground.runSpeed).toBeCloseTo(keel.runSpeed * headline('stride', 0) + 3 * k.thrust.runSpeed, 9)
  expect(patched.dash.groundSpeed).toBeCloseTo(rigDash('keel').groundSpeed + 3 * k.thrust.dashSpeed, 9)
  expect(patched.ground.slideFriction).toBeCloseTo(keel.slideFriction * (1 - 2 * k.lift.slideFriction), 9)
  expect(patched.ground.slideSteer).toBeCloseTo(keel.slideSteer + k.turn.slideSteer, 9)
  expect(patched.tuning!.skate!.turnRate).toBeCloseTo(pilotRigs.keel.skate!.turnRate + k.turn.turnRate, 9)
})

it('gives every rig Stride on the ground, independent of rig, and restores it from a snapshot', () => {
  const { pilot } = grounded('kite')
  const s = patchEffects.stride
  setPatchCounts(pilot, { stride: 6 })
  applyRoleProfile(pilot)
  const counted = patchPower(6, pilotRigs.kite.growth?.stride)
  const kite = rigMovement('kite')
  expect(pilot.movement.tuning.runSpeed).toBeCloseTo(kite.runSpeed * headline('stride', counted), 9)
  expect(pilot.movement.tuning.slideFriction).toBeCloseTo(kite.slideFriction * Math.max(s.minimumSlideFriction, 1 - counted * s.slideFriction), 9)
  expect(pilot.movement.tuning.rocket.maxSpeed).toBeCloseTo(kite.rocket.maxSpeed * headline('momentum', 0), 9)

  const saved = snapshotPilot(pilot)
  setPatchCounts(pilot, {})
  applyRoleProfile(pilot)
  // A fresh pilot runs at the floor.
  expect(pilot.movement.tuning.runSpeed).toBeCloseTo(kite.runSpeed * headline('stride', 0), 9)
  restorePilot(pilot, saved)
  expect(pilot.movement.tuning.runSpeed).toBeCloseTo(kite.runSpeed * headline('stride', counted), 9)
  // The Keel's own run speed and Stride stack.
  equipRig(pilot, 'keel')
  expect(pilot.movement.tuning.runSpeed).toBeCloseTo(rigMovement('keel').runSpeed * headline('stride', patchPower(6, pilotRigs.keel.growth?.stride)), 9)
  expect(rigTuning(pilot)?.skate).toBeDefined()
})

it('fires faster and loads bigger magazines with Drone patches', () => {
  const shots = (drone: number) => {
    const { world, pilot } = grounded()
    setPracticeLoadout(pilot, { weapon: 'smg', ability: 'twister' })
    setPatchCounts(pilot, { drone })
    applyRoleProfile(pilot)
    const slot = pilot.weaponControl.arsenal.slots[pilot.weaponControl.arsenal.selected]
    expect(slot.weapon).toBe('smg')
    slot.reserve = 999
    const before = slot.ammo
    for (let tick = 0; tick < 60; tick++) stepCombat(world, [{ pilot, input: run({ wish: false, fire: true }) }], true, false)
    const fired = before - slot.ammo
    // Reload, and let it finish.
    const reload = run({ wish: false })
    stepCombat(world, [{ pilot, input: { ...reload, combat: { ...reload.combat, reload: true } } }], true, false)
    for (let tick = 0; tick < 200; tick++) stepCombat(world, [{ pilot, input: reload }], true, false)
    return { fired, loaded: slot.ammo }
  }
  const plain = shots(0)
  const drone = shots(5)
  const rate = 1 + patchPower(5) * patchEffects.drone.rate
  expect(drone.fired).toBeGreaterThanOrEqual(Math.floor(plain.fired * rate))
  expect(drone.fired).toBeGreaterThan(plain.fired)
  expect(plain.loaded).toBe(pilotWeapons.smg.magazine)
  expect(drone.loaded).toBe(pilotWeapons.smg.magazine + 5 * patchEffects.drone.magazine)
})

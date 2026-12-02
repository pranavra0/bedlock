import { createMotor, resetMovement, restoreMovement, snapshotMovement, MovementMotor } from './motor'
import { startPlunge } from './plunge'
import { stepMovement, swordBrake, type MovementInput } from './locomotion'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { yardBoxes } from '../../content/maps/yard'
import { createStage } from '../physics/stage'
import { flat, length, vec } from './math'
import { pilotMovement } from './pilot'

const worlds: RAPIER.World[] = []
const forward = vec(0, 0, -1)
const idle = { wish: vec(), facing: forward, jump: false, crouch: false }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

function pilot(position = vec(5, 0.018, 36)) {
  const world = createStage(yardBoxes)
  worlds.push(world)
  return createMotor(world, position, pilotMovement)
}

function step(controller: MovementMotor, count: number, change: Partial<MovementInput> = {}) {
  for (let tick = 0; tick < count; tick++) stepMovement(controller, { ...idle, ...change })
}

it('runs at eight meters per second and jumps about two meters without dash or a second jump', () => {
  const controller = pilot()
  step(controller, 16, { wish: vec(1) })
  expect(length(flat(controller.velocity))).toBeCloseTo(8)
  step(controller, 1, { jump: true })
  expect(controller.velocity.y).toBeCloseTo(6.8)
  const floor = controller.position.y
  step(controller, 15, { jump: true })
  expect(controller.velocity.y).toBeCloseTo(3.8)
  step(controller, 19)
  expect(controller.position.y - floor).toBeCloseTo(1.87, 1)
  expect(controller.rocket?.fuel).toBe(100)
})

it('drains on accepted ticks, waits before refueling, and rearms after release', () => {
  const controller = pilot(vec(0, 30, 22))
  const { capacity, consumption, airRefuel, maxSpeed } = pilotMovement.rocket
  step(controller, Math.floor(capacity / (consumption / 60)), { boost: true })
  const reserve = controller.rocket.fuel
  expect(reserve).toBeLessThan(consumption / 60)
  expect(controller.rocket?.depleted).toBe(true)
  expect(length(controller.velocity)).toBeLessThanOrEqual(maxSpeed + 1e-6)
  step(controller, 29, { boost: true })
  expect(controller.rocket?.fuel).toBe(reserve)
  step(controller, 11, { boost: true })
  expect(controller.rocket?.boosting).toBe(false)
  expect(controller.rocket?.fuel).toBeCloseTo(reserve + 11 * airRefuel / 60)
  step(controller, 1)
  step(controller, 1, { boost: true, wish: vec(0, 0, 1) })
  expect(controller.rocket?.boosting).toBe(true)
  resetMovement(controller, vec(0, 0.018, 24))
  expect(controller.rocket).toMatchObject({ boosting: false, fuel: 100, plunge: 0 })
})

it('launches from the labeled ramp, climbs a wall, and can reverse in the air', () => {
  const ramp = pilot(vec(31, 0.018, 25.5))
  step(ramp, 8, { wish: forward })
  let launched = false
  for (let tick = 0; tick < 66; tick++) {
    step(ramp, 1, { wish: forward, boost: true })
    if (ramp.position.y >= 4 && !ramp.grounded && ramp.velocity.y > 3) launched = true
  }
  expect(launched).toBe(true)

  const wall = pilot(vec(-33, 0.018, 25))
  step(wall, 51, { wish: forward, boost: true, pitch: 1 })
  expect(wall.position.y).toBeGreaterThan(4)
  expect(wall.position.z).toBeGreaterThan(21.6)

  const air = pilot(vec(4, 30, 24))
  step(air, 27, { wish: forward, boost: true })
  expect(air.velocity.z).toBeLessThan(-10)
  step(air, 44, { wish: vec(0, 0, 1), boost: true })
  expect(air.velocity.z).toBeGreaterThan(6)
})

it('replays fuel, sword brake and plunge state through the same fixed ticks', () => {
  const original = pilot(vec(0, 12, 28))
  step(original, 24, { wish: forward, boost: true })
  const speed = length(original.velocity)
  swordBrake(original)
  expect(length(original.velocity)).toBeCloseTo(speed * pilotMovement.rocket.swordBrake)
  swordBrake(original)
  expect(length(original.velocity)).toBeCloseTo(speed * pilotMovement.rocket.swordBrake)
  startPlunge(original, vec(original.position.x, 0, original.position.z), forward)
  const replay = pilot()
  restoreMovement(replay, snapshotMovement(original))
  let impacts = 0
  for (let tick = 0; tick < 72; tick++) {
    step(original, 1, { boost: true })
    step(replay, 1, { boost: true })
    expect(snapshotMovement(original)).toEqual(snapshotMovement(replay))
    if (original.plunged) {
      impacts++
      expect(original.grounded).toBe(true)
      expect(original.rocket?.recovery).toBeGreaterThan(0)
    }
  }
  expect(impacts).toBe(1)
})


it('gains altitude on a steep climb and accelerates downhill on the same fuel', () => {
  const climb = pilot(vec(0, 28, 28))
  const dive = pilot(vec(0, 28, 28))
  step(climb, 48, { wish: forward, boost: true, pitch: 0.95 })
  step(dive, 48, { wish: forward, boost: true, pitch: -0.85 })
  expect(climb.position.y).toBeGreaterThan(33)
  expect(dive.position.y).toBeLessThan(21)
  expect(length(dive.velocity)).toBeGreaterThan(length(climb.velocity))
  expect(dive.rocket.fuel).toBeCloseTo(climb.rocket.fuel)
})

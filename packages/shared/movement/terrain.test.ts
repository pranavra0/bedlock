import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { heightfield } from '../../content/maps/architecture'
import { flat, length, reject, scale, vec, type Vec3 } from './math'
import { createMotor, type MovementMotor } from './motor'
import { stepMovement, type MovementInput } from './locomotion'
import { pilotMovement } from './pilot'
import { TICK } from './tuning'
import { createStage, type StageSolid } from '../physics/stage'
import { sampleHeightfield } from '../physics/heightfield'

const north = vec(0, 0, -1)
const worlds: RAPIER.World[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

// Rises toward -z and steepens from about 17° to about 38°, with a cross ripple so cells differ.
const rolling = (x: number, z: number) => 0.3 * (40 - z) + 0.004 * (40 - z) ** 2 + 0.4 * Math.sin(x * 0.5)
const rollingField = heightfield(vec(), { x: 40, z: 90 }, 1.5, rolling)

function pilotOn(solids: readonly StageSolid[], x: number, z: number, height: (x: number, z: number) => number) {
  const world = createStage(solids)
  worlds.push(world)
  // Drop in from just above: on a slope the round foot rests higher than the ground under its center.
  const motor = createMotor(world, vec(x, height(x, z) + 0.25, z))
  step(motor, 12, {})
  expect(motor.grounded).toBe(true)
  return motor
}

function step(motor: MovementMotor, ticks: number, input: Partial<MovementInput>, each?: (tick: number) => void) {
  for (let tick = 0; tick < ticks; tick++) {
    stepMovement(motor, { wish: vec(), facing: north, jump: false, crouch: false, ...input })
    each?.(tick)
  }
}

const slopeDegrees = (normal: Vec3) => Math.acos(normal.y) * 180 / Math.PI

it('runs up a steepening heightfield slope and stays grounded across every cell seam', () => {
  const pilot = pilotOn([rollingField], 0, 38, rolling)
  const slopes: number[] = []
  step(pilot, 260, { wish: north }, () => {
    expect(pilot.grounded).toBe(true)
    slopes.push(slopeDegrees(pilot.surfaceNormal))
    // The capsule's round foot touches a slope ahead of its center, so it rides a little high.
    const rest = pilotMovement.radius * (1 / pilot.surfaceNormal.y - 1)
    expect(Math.abs(pilot.position.y - rest - sampleHeightfield(rollingField, pilot.position.x, pilot.position.z)!)).toBeLessThan(0.05)
  })
  expect(pilot.position.z).toBeLessThan(10)
  expect(Math.max(...slopes)).toBeGreaterThan(28)
  expect(length(flat(pilot.velocity))).toBeGreaterThan(6)
})

it('rides a boost up the heightfield at ramp speed', () => {
  const pilot = pilotOn([rollingField], 0, 38, rolling)
  let grounded = 0
  step(pilot, 75, { wish: north, boost: true }, () => { if (pilot.grounded) grounded++ })
  expect(grounded).toBe(75)
  const along = length(reject(pilot.velocity, pilot.surfaceNormal))
  expect(length(flat(pilot.velocity))).toBeGreaterThan(21)
  expect(along).toBeGreaterThan(23)
  expect(along).toBeLessThan(pilot.tuning.rocket.rampSpeed / pilot.surfaceNormal.y + 1)
})

it('starts a downhill slide at the lower entry speed and keeps it across seams', () => {
  const pilot = pilotOn([rollingField], 0, -20, rolling)
  const downhill = vec(0, 0, 1)
  // Carry momentum down the slope between the downhill and flat entry speeds.
  const tangent = reject(downhill, pilot.surfaceNormal)
  pilot.velocity = scale(tangent, (pilotMovement.slideDownhillStartSpeed + 0.4) / length(tangent))
  expect(length(pilot.velocity)).toBeLessThan(pilotMovement.slideStartSpeed)
  step(pilot, 1, { wish: downhill, facing: downhill, crouch: true })
  expect(pilot.mode).toBe('Slide')
  const start = length(pilot.velocity)
  step(pilot, 120, { facing: downhill, crouch: true }, () => {
    expect(pilot.grounded).toBe(true)
    expect(pilot.sliding).toBe(true)
  })
  expect(length(pilot.velocity)).toBeGreaterThan(start)
})

it('refuses to walk up a face steeper than the walkable limit and wall jumps off a cliff', () => {
  // A 60° bank between two flats, then a near-vertical cliff.
  const bank = (_: number, z: number) => z > 0 ? 0 : Math.min(10, -z * Math.tan(Math.PI / 3))
  const bankField = heightfield(vec(), { x: 30, z: 40 }, 1.5, bank)
  const climber = pilotOn([bankField], 0, 8, bank)
  step(climber, 120, { wish: north })
  expect(climber.position.y).toBeLessThan(1.2)
  expect(climber.position.z).toBeGreaterThan(-1.2)

  const cliff = (_: number, z: number) => z > 0 ? 0 : 9
  const cliffField = heightfield(vec(), { x: 30, z: 30 }, 1.5, cliff)
  const jumper = pilotOn([cliffField], 0, 2.2, cliff)
  step(jumper, 1, { wish: north, jump: true })
  step(jumper, 10, { wish: north })
  expect(jumper.grounded).toBe(false)
  step(jumper, 1, { wish: north, jump: true })
  expect(jumper.mode).toBe('Wall jump')
  // Input still points into the wall, so air steering opposes the kick on this tick.
  expect(jumper.velocity.z).toBeCloseTo(pilotMovement.wallPush - pilotMovement.airAcceleration * TICK, 2)
})

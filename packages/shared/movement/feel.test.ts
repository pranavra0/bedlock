import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotMovement } from '../../content/movement/pilot'
import { noPatches } from '../../content/patches/pilot'
import { rigMovement } from '../../content/rigs/pilot'
import { patchedMovement } from '../combat/patches'
import { createStage } from '../physics/stage'
import { stepMovement, type MovementInput } from './locomotion'
import { vec } from './math'
import { createMotor, restoreMovement, snapshotMovement, type MovementMotor } from './motor'

const worlds: RAPIER.World[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { worlds.splice(0).forEach(world => world.free()) })
const forward = vec(0, 0, -1)
function motor(profile = pilotMovement) {
  const world = createStage([])
  worlds.push(world)
  return createMotor(world, vec(0, 30), profile)
}
function step(body: MovementMotor, ticks: number, input: Partial<MovementInput> = {}) {
  for (let i = 0; i < ticks; i++) stepMovement(body, { wish: vec(), facing: forward, jump: false, crouch: false, ...input })
}

it.each([-0.1, 0, 0.1])('holds a level powered pass at ordinary aim pitch %s without drift', pitch => {
  const body = motor()
  step(body, 120, { boost: true, wish: forward, pitch })
  expect(body.position.y).toBeCloseTo(30, 6)
  expect(body.velocity.y).toBeCloseTo(0, 6)
  expect(-body.velocity.z).toBeGreaterThan(26)
  expect(body.rocket.fuel).toBeCloseTo(28)
})

it('falls ballistically when power cuts, with resistance against horizontal coasting', () => {
  const body = motor()
  body.velocity = vec(28)
  step(body, 30)
  expect(body.velocity.y).toBeCloseTo(-pilotMovement.gravity * 0.5)
  expect(body.position.y).toBeCloseTo(30 - pilotMovement.gravity / 3600 * 465)
  expect(body.velocity.x).toBeLessThan(26)
  expect(body.velocity.x).toBeGreaterThan(24)
})

it('catches a fall with finite thrust and replays the transition through a snapshot', () => {
  const body = motor()
  body.velocity.y = -20
  step(body, 1, { boost: true })
  expect(body.velocity.y).toBeLessThan(-19)
  const copy = motor()
  restoreMovement(copy, JSON.parse(JSON.stringify(snapshotMovement(body))))
  for (let i = 0; i < 90; i++) {
    step(body, 1, { boost: true })
    step(copy, 1, { boost: true })
    expect(snapshotMovement(copy)).toEqual(snapshotMovement(body))
  }
  expect(Math.abs(body.velocity.y)).toBeLessThan(0.3)
})

it('gives an unfamiliar tuned motor the same altitude control without special identity checks', () => {
  const body = motor({ ...pilotMovement, mass: 2.3, rocket: { ...pilotMovement.rocket, acceleration: 62, softSpeed: 31 } })
  step(body, 90, { boost: true, wish: forward, pitch: 0.06 })
  expect(body.position.y).toBeCloseTo(30)
  expect(-body.velocity.z).toBeGreaterThan(29)
})

it('keeps Anchor free and stationary, standard hovering costly, and Kite without a hover', () => {
  const standard = motor()
  const anchor = motor(rigMovement('anchor'))
  const kite = motor(rigMovement('kite'))
  for (const body of [standard, anchor, kite]) {
    body.velocity.x = 12
    step(body, 60, { boost: true })
  }
  expect(anchor.rocket.fuel).toBe(100)
  expect(standard.rocket.fuel).toBeCloseTo(64)
  expect(anchor.velocity.x).toBeCloseTo(0)
  expect(anchor.position.x).toBeLessThan(standard.position.x)
  expect(-kite.velocity.z).toBeGreaterThan(20)
})

it('makes Lift extend power, Thrust accelerate, Turn carve, and Weight resist recovery', () => {
  const stock = motor()
  const upgraded = motor(patchedMovement(pilotMovement, undefined, { ...noPatches(), lift: 4, thrust: 4, turn: 4 }))
  for (const body of [stock, upgraded]) step(body, 40, { boost: true, wish: forward })
  expect(-upgraded.velocity.z).toBeGreaterThan(-stock.velocity.z + 3)
  expect(upgraded.rocket.fuel / upgraded.tuning.rocket.capacity).toBeGreaterThan(stock.rocket.fuel / stock.tuning.rocket.capacity)
  for (const body of [stock, upgraded]) step(body, 12, { boost: true, wish: vec(1) })
  expect(Math.atan2(upgraded.velocity.x, -upgraded.velocity.z)).toBeGreaterThan(Math.atan2(stock.velocity.x, -stock.velocity.z))
  const heavy = motor(patchedMovement(pilotMovement, undefined, { ...noPatches(), weight: 5 }))
  const light = motor()
  for (const body of [heavy, light]) { body.velocity.y = -20; step(body, 12, { boost: true }) }
  expect(heavy.velocity.y).toBeLessThan(light.velocity.y - 2)
  expect(heavy.tuning.mass).toBeGreaterThan(light.tuning.mass)
})

it('establishes a powered takeoff before settling into level flight and preserves its replay', () => {
  const world = createStage([{ center: vec(0, -0.5), size: vec(100, 1, 100), tone: 'floor' }])
  worlds.push(world)
  const body = createMotor(world, vec(0, 0.018), pilotMovement)
  step(body, 2)
  step(body, 12, { boost: true, wish: forward })
  expect(body.airMode).toBe('Launch')
  const copy = createMotor(world, vec(10, 0.018), pilotMovement)
  restoreMovement(copy, JSON.parse(JSON.stringify(snapshotMovement(body))))
  for (let i = 0; i < 90; i++) {
    step(body, 1, { boost: true, wish: forward })
    step(copy, 1, { boost: true, wish: forward })
    expect(snapshotMovement(copy)).toEqual(snapshotMovement(body))
  }
  expect(body.grounded).toBe(false)
  expect(body.position.y).toBeGreaterThan(1.5)
  expect(body.position.y).toBeLessThan(3)
  expect(Math.abs(body.velocity.y)).toBeLessThan(0.2)
})

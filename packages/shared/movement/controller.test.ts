import { cameraDistance, createMotor, impulseMovement, restoreMovement, snapshotMovement, type MovementMotor } from './motor'
import { stepMovement, type MovementInput } from './locomotion'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { yardBoxes, pilotRangeSpawn } from '../../content/maps/yard'
import { ramp } from '../../content/maps/architecture'
import { pilotMovement } from './pilot'
import { createStage, terrainQueries, upright, type StageBox } from '../physics/stage'
import { castStageShape } from '../physics/stage-queries'
import { FixedClock } from './clock'
import { flat, length, vec } from './math'

const forward = vec(0, 0, -1)
const idle = { wish: vec(), facing: forward, jump: false, crouch: false }
const go = { wish: forward }
const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(70, 1, 70), tone: 'floor' }
const worlds: RAPIER.World[] = []

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { worlds.splice(0).forEach(world => world.free()) })

// Legacy optional mantle fixture: keep its authored approach timing independent of pilot gravity.
const mantleMovement = { ...pilotMovement, gravity: 12, rocket: { ...pilotMovement.rocket, mantle: true } }

function setup(boxes = [floor], start = vec(0, 0.035, 0), tuning = pilotMovement) {
  const world = createStage(boxes)
  worlds.push(world)
  const controller = createMotor(world, start, tuning)
  advance(controller, 3)
  return controller
}

function advance(player: MovementMotor, ticks: number, input: Partial<MovementInput> = {}) {
  for (let i = 0; i < ticks; i++) stepMovement(player, { ...idle, ...input })
}

describe('movement playground', () => {
  it('runs on an unfamiliar wall without holding jump, replays mid-run, steers off and kicks off without losing forward speed', () => {
    const wall: StageBox = { center: vec(0.7, 5, 0), size: vec(0.4, 10, 70), tone: 'wall' }
    const pilot = setup([floor, wall], vec(0, 4, 0), { ...pilotMovement, runSpeed: 10 })
    pilot.velocity = vec(0, -2, -9)
    const run = go
    advance(pilot, 20, run)
    expect(pilot.mode).toBe('Wall run')
    const save = snapshotMovement(pilot)
    advance(pilot, 12, run)
    const next = snapshotMovement(pilot)
    restoreMovement(pilot, save)
    advance(pilot, 12, run)
    expect(snapshotMovement(pilot)).toEqual(next)
    advance(pilot, 1, { wish: vec(-0.6, 0, -0.8) })
    expect(pilot.traversal.wallRun?.normal).toBeUndefined()
    advance(pilot, 1, { ...go, jump: true })
    expect(pilot.velocity.x).toBeLessThan(-4)
    expect(pilot.velocity.z).toBeLessThan(-10)
    restoreMovement(pilot, save)
    advance(pilot, 1, { ...go, jump: true })
    expect(pilot.velocity.x).toBeLessThan(-4)
    restoreMovement(pilot, save)
    advance(pilot, 70, run)
    expect(pilot.mode).not.toBe('Wall run')
    expect(pilot.velocity.y).toBeLessThan(-1)
  })

  it('chains a wall run across a corridor with a partial refund, a limited number of times', () => {
    const right: StageBox = { center: vec(0.7, 5, 0), size: vec(0.4, 10, 90), tone: 'wall' }
    const left: StageBox = { center: vec(-3.2, 5, 0), size: vec(0.4, 10, 90), tone: 'wall' }
    const pilot = setup([floor, right, left], vec(0, 4, 20), { ...pilotMovement, runSpeed: 10 })
    pilot.velocity = vec(0, -2, -9)
    const run = go
    advance(pilot, 50, run)
    expect(pilot.mode).toBe('Wall run')
    const before = pilot.traversal.wallRun!.spent
    advance(pilot, 1, go)
    advance(pilot, 1, { ...go, jump: true })
    expect(pilot.velocity.x).toBeLessThan(-2)
    let crossed = false
    for (let i = 0; i < 40 && !crossed; i++) {
      advance(pilot, 1, { wish: vec(-0.5, 0, -0.85) })
      crossed = pilot.mode === 'Wall run' && (pilot.traversal.wallRun?.normal?.x ?? 0) > 0.9
    }
    expect(crossed).toBe(true)
    expect(pilot.traversal.wallRun!.chains).toBe(1)
    expect(pilot.traversal.wallRun!.spent).toBeLessThan(before)
  })

  it('runs at the configured speed and hits the target jump height', () => {
    const player = setup()
    advance(player, 20, go)
    expect(length(flat(player.velocity))).toBeCloseTo(8, 3)
    const startingHeight = player.position.y
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Jump')
    let apex = player.position.y
    for (let i = 0; i < 80; i++) {
      advance(player, 1, go)
      apex = Math.max(apex, player.position.y)
    }
    expect(apex - startingHeight).toBeCloseTo(player.tuning.jumpHeight, 0)
    expect(player.grounded).toBe(true)
  })

  it('accepts a jump just after running off a ledge', () => {
    const platform: StageBox = { center: vec(0, -0.5, 1), size: vec(10, 1, 4), tone: 'floor' }
    const player = setup([platform])
    for (let tick = 0; player.grounded && tick < 30; tick++) advance(player, 1, go)
    expect(player.grounded).toBe(false)
    advance(player, 3, go)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Jump')
  })

  it('buffers a jump pressed shortly before landing', () => {
    const world = createStage([floor])
    worlds.push(world)
    const player = createMotor(world, vec(0, 0.37, 0))
    player.velocity.y = -5
    advance(player, 1, { jump: true })
    expect(player.velocity.y).toBeLessThan(0)
    for (let tick = 0; tick < 6 && player.velocity.y <= 0; tick++) advance(player, 1)
    expect(player.velocity.y).toBeGreaterThan(0)
  })

  it.each([true, false])('applies the configured same-face wall jump policy (repeat %s)', repeat => {
    const wall: StageBox = { center: vec(0, 3, -1), size: vec(8, 6, 0.4), tone: 'wall' }
    const tuning = repeat ? pilotMovement : { ...pilotMovement, wallRepeatDot: 0.95 }
    const player = setup([floor, wall], undefined, tuning)
    advance(player, 1, { ...go, jump: true })
    advance(player, 8, go)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Wall jump')
    expect(player.velocity.z).toBeCloseTo(tuning.wallPush - tuning.airAcceleration / 60, 2)
    expect(player.lastWallNormal?.z).toBeGreaterThan(0.9)
    const lift = player.velocity.y
    advance(player, 1, { ...go, jump: true })
    if (repeat) expect(player.velocity.y).toBeCloseTo(lift)
    else expect(player.velocity.y).toBeLessThan(lift)
  })

  it('chains climbs against a tall wall while a released kick clears it', () => {
    const wall: StageBox = { center: vec(0, 18, -1), size: vec(9, 36, 0.4), tone: 'wall' }
    const climb = setup([wall], vec(0, 2, -0.44))
    const exit = setup([wall], vec(0, 2, -0.44))
    for (const pilot of [climb, exit]) advance(pilot, 1, { ...go, jump: true })
    advance(exit, 28)
    expect(exit.position.z).toBeGreaterThan(1.7)
    for (let i = 0; i < 2; i++) {
      advance(climb, 28, go)
      advance(climb, 1, { ...go, jump: true })
      expect(climb.velocity.y).toBeGreaterThan(16)
    }
    expect(climb.position.y).toBeGreaterThan(13)
  })

  it('keeps a glancing wall kick fast and lower than a head-on climb', () => {
    const wall: StageBox = { center: vec(1, 5, 0), size: vec(0.4, 10, 35), tone: 'wall' }
    const player = setup([floor, wall], vec(0, 3, 0), { ...pilotMovement, runSpeed: 9 })
    player.velocity = vec(0, -2, -18)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Wall jump')
    expect(player.velocity.z).toBeLessThan(-17)
    expect(player.velocity.x).toBeLessThan(-4)
    expect(player.velocity.y).toBeLessThan(12)
  })

  it('mantles a clear ledge but cannot mantle through a low ceiling', () => {
    const ledge: StageBox = { center: vec(0, 0.85, -2), size: vec(4, 1.7, 2.4), tone: 'ledge' }
    const ceiling: StageBox = { center: vec(0, 3, -2), size: vec(4, 0.2, 2.4), tone: 'steel' }
    for (const blocked of [false, true]) {
      const player = setup(blocked ? [floor, ledge, ceiling] : [floor, ledge], undefined, mantleMovement)
      advance(player, 1, { ...go, jump: true })
      advance(player, 10, go)
      advance(player, 1, { ...go, jump: true })
      if (blocked) {
        expect(player.mode).not.toBe('Mantle')
      } else {
        expect(player.mode).toBe('Mantle')
        advance(player, 30)
        expect(player.position.y).toBeCloseTo(1.72, 1)
        expect(player.grounded).toBe(true)
          }
    }
  })

  it('exits a crouch-held mantle without granting slide momentum', () => {
    const ledge: StageBox = { center: vec(0, 0.85, -2), size: vec(4, 1.7, 2.4), tone: 'ledge' }
    const player = setup([floor, ledge], undefined, mantleMovement)
    advance(player, 1, { ...go, jump: true })
    advance(player, 10, go)
    advance(player, 1, { ...go, jump: true, crouch: true })
    expect(player.mode).toBe('Mantle')
    for (let tick = 0; player.mode === 'Mantle' && tick < 40; tick++) {
      advance(player, 1, { ...go, crouch: true })
    }
    expect(player.mode).toBe('Crouch')
    expect(player.grounded).toBe(true)
    expect(length(flat(player.velocity))).toBeLessThan(player.tuning.slideStartSpeed)
    advance(player, 1, { ...go, crouch: true })
    expect(player.sliding).toBe(false)
  })

  it('restores a mid-mantle snapshot and replays the same movement', () => {
    const ledge: StageBox = { center: vec(0, 0.85, -2), size: vec(4, 1.7, 2.4), tone: 'ledge' }
    const player = setup([floor, ledge], undefined, mantleMovement)
    advance(player, 1, { ...go, jump: true })
    advance(player, 10, go)
    advance(player, 1, { ...go, jump: true })
    advance(player, 5)
    const snapshot = snapshotMovement(player)
    const replayWorld = createStage([floor, ledge])
    worlds.push(replayWorld)
    const replay = createMotor(replayWorld, player.position, player.tuning)
    restoreMovement(replay, snapshot)
    for (let tick = 0; tick < 20; tick++) {
      stepMovement(player, { ...idle, ...go, crouch: tick > 5 })
      stepMovement(replay, { ...idle, ...go, crouch: tick > 5 })
    }
    expect(snapshotMovement(replay)).toEqual(snapshotMovement(player))
  })

  it('needs existing running momentum for a flat slide and loses it to friction', () => {
    const player = setup()
    advance(player, 1, { crouch: true })
    expect(player.mode).toBe('Crouch')
    advance(player, 20, { ...go, crouch: true })
    expect(player.mode).toBe('Crouch')
    advance(player, 20, go)
    advance(player, 1, { ...go, crouch: true })
    expect(player.mode).toBe('Slide')

    let slideTicks = 1
    while (player.sliding && slideTicks < 60) {
      const speed = length(player.velocity)
      advance(player, 1, { wish: vec(1), crouch: true })
      expect(length(player.velocity)).toBeLessThan(speed)
      slideTicks++
    }
    expect(player.mode).toBe('Crouch')
    expect(slideTicks).toBeGreaterThan(25)
    expect(slideTicks).toBeLessThan(55)
  })

  it('carries an early crouch into a slide and jumps out with the carried speed', () => {
    const player = setup()
    advance(player, 6, go)
    const entrySpeed = length(player.velocity)
    expect(entrySpeed).toBeLessThan(player.tuning.slideStartSpeed)
    advance(player, 4, { ...go, crouch: true })
    expect(player.mode).toBe('Slide')
    const exitSpeed = length(flat(player.velocity))
    advance(player, 1, { ...go, crouch: true, jump: true })
    expect(player.mode).toBe('Jump')
    expect(length(flat(player.velocity))).toBeGreaterThan(exitSpeed - 0.1)
  })

  it('uses the lower entry speed only when carrying momentum downhill', () => {
    const slope = ramp(vec(0, 10, 15), vec(0, 0, -15), 10)
    const start = vec(0, 5.03, 0)
    const downhill = setup([slope], start)
    expect(downhill.grounded).toBe(true)
    advance(downhill, 1, { crouch: true })
    expect(downhill.mode).toBe('Crouch')
    advance(downhill, 10, { ...go, crouch: true })
    expect(downhill.mode).toBe('Crouch')

    const uphill = setup([slope], start)
    for (const [player, direction] of [[downhill, -1], [uphill, 1]] as const) {
      player.velocity = vec(0, direction * 1.9, direction * 5.7)
      advance(player, 1, { crouch: true })
    }
    expect(downhill.mode).toBe('Slide')
    expect(uphill.mode).toBe('Crouch')
    downhill.velocity = vec(0, -1, -3)
    advance(downhill, 1, { crouch: true })
    expect(downhill.mode).toBe('Crouch')
  })

  it('keeps crouch airborne and enters a slide only when landing with momentum', () => {
    const player = setup()
    advance(player, 30, { ...go, boost: true })
    expect(player.grounded).toBe(false)
    let framesInAir = 0
    while (!player.grounded && framesInAir < 100) {
      advance(player, 1, { ...go, crouch: true })
      expect(player.height).toBe(player.tuning.crouchingHeight)
      if (!player.grounded) expect(player.sliding).toBe(false)
      framesInAir++
    }
    expect(player.mode).toBe('Slide')
    expect(length(flat(player.velocity))).toBeGreaterThan(player.tuning.runSpeed)
    advance(player, 45, { crouch: true })
    expect(player.sliding).toBe(true)
    advance(player, 1)
    expect(player.sliding).toBe(false)

    const falling = setup([floor], vec(0, 0.35, 0))
    advance(falling, 25, { crouch: true })
    expect(falling.mode).toBe('Crouch')
  })

  it('ends a slide after leaving a ledge or jumping', () => {
    const platform: StageBox = { center: vec(0, -0.5, 0), size: vec(10, 1, 6), tone: 'floor' }
    for (const jump of [false, true]) {
      const player = setup([platform])
      advance(player, 20, go)
      advance(player, 1, { ...go, crouch: true })
      expect(player.sliding).toBe(true)
      advance(player, 1, { ...go, crouch: true, jump })
      for (let tick = 0; player.grounded && tick < 30; tick++) advance(player, 1, { ...go, crouch: true })
      expect(player.grounded).toBe(false)
      expect(player.sliding).toBe(false)
      expect(player.height).toBe(player.tuning.crouchingHeight)
    }
  })

  it('stays crouched under a low ceiling, then stands after clearing it', () => {
    const ceiling: StageBox = { center: vec(0, 1.4, 0), size: vec(4, 0.2, 4), tone: 'steel' }
    const player = setup([floor, ceiling])
    advance(player, 1, { crouch: true })
    advance(player, 1)
    expect(player.height).toBe(player.tuning.crouchingHeight)
    advance(player, 75, go)
    expect(player.height).toBe(player.tuning.standingHeight)
  })

  it('rejects non-finite movement directions before simulation', () => {
    const player = setup()
    stepMovement(player, {
      ...idle,
      wish: vec(Number.NaN, 0, Number.POSITIVE_INFINITY),
      facing: vec(Number.NaN, 0, 0),
    })
    expect(Number.isFinite(player.velocity.x)).toBe(true)
    expect(Number.isFinite(player.velocity.y)).toBe(true)
    expect(Number.isFinite(player.velocity.z)).toBe(true)
  })

  it('sweeps through high-speed moves and keeps the camera in front of a wall', () => {
    const wall: StageBox = { center: vec(0, 2, -1), size: vec(12, 4, 0.06), tone: 'wall' }
    const player = setup([floor, wall])
    expect(cameraDistance(player, vec(0, 1.4, 0), forward, 4)).toBeCloseTo(0.77, 2)
    impulseMovement(player, vec(0, 0, -40))
    advance(player, 30, go)
    expect(player.position.z).toBeGreaterThan(-0.65)
  })

  it('matches native terrain sweeps after reusing vectors and changing a shape', () => {
    const player = setup()
    const { world } = player.physics
    const origin = vec(0, 2, 0)
    const down = vec(0, -1)
    const shape = new RAPIER.Ball(0.3)
    const sweep = () => castStageShape(world, origin, down, shape, 0.01, 8, false)
    const native = () => world.castShape(origin, upright, down, shape, 0.01, 8, false, undefined, terrainQueries)
    const first = sweep()
    const expected = native()
    expect(first).toEqual(expected)
    expect(first).not.toBeNull()
    shape.radius = 0.5
    expect(sweep()).toEqual(native())
    expect(castStageShape(world, origin, vec(0, 1), shape, 0, 8, false)).toBeNull()
    expect(first).toEqual(expected)
  })

  it('produces identical movement for the same input ticks at 30, 60, and 144 rendered FPS', () => {
    const results = [30, 60, 144].map((fps) => {
      const player = setup(yardBoxes, pilotRangeSpawn)
      const clock = new FixedClock()
      let tick = 0
      for (let frame = 0; frame < fps * 3; frame++) {
        clock.advance(1 / fps, () => {
          advance(player, 1, { ...go, boost: tick >= 15 && tick < 38, jump: tick === 24, crouch: tick > 52 && tick < 99 })
          tick++
        })
      }
      return { position: player.position, velocity: player.velocity, fuel: player.rocket.fuel, tick }
    })
    expect(results[0].tick).toBe(180)
    expect(results[1]).toEqual(results[0])
    expect(results[2]).toEqual(results[0])
  })
})

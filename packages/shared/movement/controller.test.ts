import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { playground, spawn } from '../../content/maps/playground'
import { createStage, type StageBox } from '../physics/stage'
import { FixedClock } from './clock'
import { MovementController, type MovementInput } from './controller'
import { flat, length, vec } from './math'

const forward = vec(0, 0, -1)
const idle = { wish: vec(), facing: forward, jump: false, dash: false, crouch: false }
const go = { wish: forward }
const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(70, 1, 70), tone: 'floor' }
const worlds: RAPIER.World[] = []

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { worlds.splice(0).forEach(world => world.free()) })

function setup(boxes = [floor], start = vec(0, 0.035, 0)) {
  const world = createStage(boxes)
  worlds.push(world)
  const controller = new MovementController(world, start)
  advance(controller, 3)
  return controller
}

function advance(player: MovementController, ticks: number, input: Partial<MovementInput> = {}) {
  for (let i = 0; i < ticks; i++) player.step({ ...idle, ...input })
}

describe('movement playground', () => {
  it('runs at the configured speed and hits the target jump height', () => {
    const player = setup()
    advance(player, 20, go)
    expect(length(flat(player.velocity))).toBeCloseTo(7, 3)
    advance(player, 1, { ...go, jump: true })
    const startingHeight = player.position.y
    expect(player.mode).toBe('Jump')
    let apex = player.position.y
    for (let i = 0; i < 55; i++) {
      advance(player, 1, go)
      apex = Math.max(apex, player.position.y)
    }
    expect(apex - startingHeight).toBeCloseTo(1.6, 0)
    expect(player.grounded).toBe(true)
  })

  it('carries dash speed through the jump and into a slide that loses speed on flat ground', () => {
    const player = setup()
    advance(player, 1, { ...go, dash: true })
    expect(player.mode).toBe('Dash')
    expect(player.stamina).toBe(2)
    advance(player, 8, go)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Dash jump')
    expect(length(flat(player.velocity))).toBeCloseTo(15, 3)
    for (let tick = 0; !player.grounded && tick < 65; tick++) advance(player, 1, { ...go, crouch: true })
    expect(player.grounded).toBe(true)
    advance(player, 1, { ...go, crouch: true })
    expect(player.mode).toBe('Slide')
    expect(length(flat(player.velocity))).toBeGreaterThan(14)
    const speed = length(flat(player.velocity))
    advance(player, 10, { ...go, crouch: true })
    expect(length(flat(player.velocity))).toBeLessThan(speed)
  })

  it('accepts a jump just after running off a ledge', () => {
    const platform: StageBox = { center: vec(0, -0.5, 1), size: vec(10, 1, 4), tone: 'floor' }
    const player = setup([platform])
    for (let tick = 0; player.grounded && tick < 30; tick++) advance(player, 1, go)
    expect(player.grounded).toBe(false)
    advance(player, 3, go)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Jump')
    expect(player.stamina).toBe(3)
  })

  it('buffers a jump pressed shortly before landing when stamina is empty', () => {
    const player = setup()
    for (let i = 0; i < 3; i++) {
      advance(player, 1, { ...go, dash: true })
      advance(player, 15, go)
    }
    expect(player.stamina).toBe(0)
    advance(player, 5)
    advance(player, 1, { jump: true })
    for (let tick = 0; tick < 50 && (player.velocity.y >= 0 || player.position.y > 0.5); tick++) {
      advance(player, 1)
    }
    expect(player.grounded).toBe(false)
    advance(player, 1, { jump: true })
    expect(player.velocity.y).toBeLessThan(0)
    for (let tick = 0; tick < 6 && player.velocity.y <= 0; tick++) advance(player, 1)
    expect(player.velocity.y).toBeGreaterThan(0)
    expect(player.stamina).toBe(0)
  })

  it('allows one double jump and one air dash per airtime and recharges each spend', () => {
    const player = setup()
    advance(player, 1, { jump: true })
    advance(player, 10)
    advance(player, 1, { jump: true })
    expect(player.mode).toBe('Double jump')
    expect(player.stamina).toBe(2)
    advance(player, 1, { jump: true })
    expect(player.jumpCount).toBe(2)
    expect(player.stamina).toBe(2)
    advance(player, 1, { dash: true })
    expect(player.mode).toBe('Air dash')
    expect(player.stamina).toBe(1)
    advance(player, 17)
    expect(player.grounded).toBe(false)
    advance(player, 1, { dash: true })
    expect(player.stamina).toBe(1)
    advance(player, 165)
    expect(player.stamina).toBe(2)
    advance(player, 180)
    expect(player.stamina).toBe(3)
  })

  it('charges a second stamina bar for an air dash jump', () => {
    const player = setup()
    advance(player, 1, { jump: true })
    advance(player, 1, { dash: true })
    expect(player.stamina).toBe(2)
    advance(player, 8)
    advance(player, 1, { jump: true })
    expect(player.mode).toBe('Dash jump')
    expect(player.stamina).toBe(1)
  })

  it('pushes off a wall without stamina and blocks a repeat off the same face', () => {
    const wall: StageBox = { center: vec(0, 3, -1), size: vec(8, 6, 0.4), tone: 'wall' }
    const player = setup([floor, wall])
    advance(player, 1, { ...go, jump: true })
    advance(player, 8, go)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Wall jump')
    expect(player.velocity.z).toBeGreaterThan(5)
    expect(player.stamina).toBe(3)
    expect(player.lastWallNormal?.z).toBeGreaterThan(0.9)
    advance(player, 1, { ...go, jump: true })
    expect(player.mode).toBe('Double jump')
    expect(player.stamina).toBe(2)
  })

  it('mantles a clear ledge but cannot mantle through a low ceiling', () => {
    const ledge: StageBox = { center: vec(0, 0.85, -2), size: vec(4, 1.7, 2.4), tone: 'ledge' }
    const ceiling: StageBox = { center: vec(0, 3, -2), size: vec(4, 0.2, 2.4), tone: 'steel' }
    for (const blocked of [false, true]) {
      const player = setup(blocked ? [floor, ledge, ceiling] : [floor, ledge])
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
        expect(player.stamina).toBe(3)
      }
    }
  })

  it('exits a crouch-held mantle into a momentum carrying slide', () => {
    const ledge: StageBox = { center: vec(0, 0.85, -2), size: vec(4, 1.7, 2.4), tone: 'ledge' }
    const player = setup([floor, ledge])
    advance(player, 1, { ...go, jump: true })
    advance(player, 10, go)
    advance(player, 1, { ...go, jump: true, crouch: true })
    expect(player.mode).toBe('Mantle')
    for (let tick = 0; player.mode === 'Mantle' && tick < 40; tick++) {
      advance(player, 1, { ...go, crouch: true })
    }
    expect(player.mode).toBe('Slide')
    expect(player.grounded).toBe(true)
    expect(length(flat(player.velocity))).toBeGreaterThan(player.tuning.slideStartSpeed)
  })

  it('restores a mid-mantle snapshot and replays the same movement', () => {
    const ledge: StageBox = { center: vec(0, 0.85, -2), size: vec(4, 1.7, 2.4), tone: 'ledge' }
    const player = setup([floor, ledge])
    advance(player, 1, { ...go, jump: true })
    advance(player, 10, go)
    advance(player, 1, { ...go, jump: true })
    advance(player, 5)
    const snapshot = player.getSnapshot()
    const replay = new MovementController(worlds[worlds.length - 1], player.position)
    replay.restoreSnapshot(snapshot)
    for (let tick = 0; tick < 20; tick++) {
      player.step({ ...idle, ...go, crouch: tick > 5 })
      replay.step({ ...idle, ...go, crouch: tick > 5 })
    }
    expect(replay.getSnapshot()).toEqual(player.getSnapshot())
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
    player.step({
      ...idle,
      wish: vec(Number.NaN, 0, Number.POSITIVE_INFINITY),
      facing: vec(Number.NaN, 0, 0),
    })
    expect(Number.isFinite(player.velocity.x)).toBe(true)
    expect(Number.isFinite(player.velocity.y)).toBe(true)
    expect(Number.isFinite(player.velocity.z)).toBe(true)
  })

  it('accelerates a slide downhill and follows the ramp down to the floor', () => {
    const player = setup(playground, vec(7, 2.75, -28))
    expect(player.grounded).toBe(true)
    expect(player.surface.z).toBeGreaterThan(0.2)
    const downhill = { wish: vec(0, 0, 1), facing: vec(0, 0, 1) }
    advance(player, 8, downhill)
    advance(player, 1, { ...downhill, crouch: true })
    expect(player.mode).toBe('Slide')
    const speed = length(flat(player.velocity))
    advance(player, 20, { ...downhill, crouch: true })
    expect(length(flat(player.velocity))).toBeGreaterThan(speed + 1)
    advance(player, 60, { ...downhill, crouch: true })
    expect(player.grounded).toBe(true)
    expect(player.position.y).toBeCloseTo(0, 1)
  })

  it('sweeps through high-speed moves and keeps the camera in front of a wall', () => {
    const wall: StageBox = { center: vec(0, 2, -1), size: vec(12, 4, 0.06), tone: 'wall' }
    const player = setup([floor, wall])
    expect(player.cameraDistance(vec(0, 1.4, 0), forward, 4)).toBeCloseTo(0.77, 2)
    advance(player, 1, { ...go, dash: true })
    advance(player, 30, go)
    expect(player.position.z).toBeGreaterThan(-0.65)
  })

  it('produces identical movement for the same input ticks at 30, 60, and 144 rendered FPS', () => {
    const results = [30, 60, 144].map((fps) => {
      const player = setup(playground, spawn)
      const clock = new FixedClock()
      let tick = 0
      for (let frame = 0; frame < fps * 3; frame++) {
        clock.advance(1 / fps, () => {
          advance(player, 1, { ...go, dash: tick === 15, jump: tick === 24, crouch: tick > 52 && tick < 99 })
          tick++
        })
      }
      return { position: player.position, velocity: player.velocity, stamina: player.stamina, tick }
    })
    expect(results[0].tick).toBe(180)
    expect(results[1]).toEqual(results[0])
    expect(results[2]).toEqual(results[0])
  })
})

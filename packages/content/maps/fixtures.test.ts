import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { flat, length, minus, unit, vec, type Vec3 } from '../../shared/movement/math'
import { createMotor, type MovementMotor } from '../../shared/movement/motor'
import { stepMovement, type MovementInput } from '../../shared/movement/locomotion'
import { createStage, hasClearPath, type StageBox, type StageSolid } from '../../shared/physics/stage'
import { bunker, damFace, shed, slab, tower } from './fixtures'

const worlds: RAPIER.World[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(160, 1, 160), tone: 'floor' }

function stage(solids: readonly StageSolid[]) {
  const world = createStage([floor, ...solids])
  worlds.push(world)
  return world
}

function surface(world: RAPIER.World, x: number, z: number) {
  const hit = world.castRayAndGetNormal(new RAPIER.Ray(vec(x + 1e-3, 40, z + 1e-3), vec(0, -1)), 80, true)
  return hit && { y: 40 - hit.timeOfImpact, normal: hit.normal }
}

function walker(world: RAPIER.World, start: Vec3) {
  const motor = createMotor(world, start)
  step(motor, 10, {})
  return motor
}

function step(motor: MovementMotor, ticks: number, input: Partial<MovementInput>) {
  for (let tick = 0; tick < ticks; tick++) stepMovement(motor, { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false, ...input })
}

function walkTo(motor: MovementMotor, target: Vec3, ticks: number, input: Partial<MovementInput> = {}) {
  for (let tick = 0; tick < ticks && length(flat(minus(target, motor.position))) > 0.6; tick++) {
    const wish = unit(flat(minus(target, motor.position)))
    step(motor, 1, { wish, facing: wish, ...input })
  }
}

it('tilts a slab toward its yaw with a sheer back face, and launches a pilot who boosts up it', () => {
  // Facing -z (yaw 0): the top rises from z = 0 to z = -10.
  const fixture = slab(vec(), 10, 6, 6.5, 0)
  const world = stage(fixture.solids)
  expect(surface(world, 0, -5)!.y).toBeCloseTo(3.25, 1)
  expect(surface(world, 0, -9.9)!.y).toBeCloseTo(6.43, 1)
  expect(surface(world, 0, -10.2)!.y).toBeCloseTo(0, 2)
  const [foot, lip] = fixture.links.points
  expect(lip.y).toBeCloseTo(6.5 - 0.39, 1)

  const pilot = walker(world, vec(foot.x, 0.2, foot.z + 4))
  let launched = false
  for (let tick = 0; tick < 120 && !launched; tick++) {
    step(pilot, 1, { wish: vec(0, 0, -1), boost: pilot.position.y > 0.3 })
    launched = !pilot.grounded && pilot.position.z < -10 && pilot.position.y > 5
  }
  expect(launched).toBe(true)
})

it('lets a pilot walk in through a shed door and out the back', () => {
  const fixture = shed(vec(0, 0, 0), Math.PI / 2)
  const world = stage(fixture.solids)
  const [front, inside, back] = fixture.links.points
  const pilot = walker(world, vec(front.x, 0.2, front.z))
  walkTo(pilot, inside, 120)
  expect(length(flat(minus(pilot.position, inside)))).toBeLessThan(0.7)
  walkTo(pilot, back, 120)
  expect(length(flat(minus(pilot.position, back)))).toBeLessThan(0.7)
  // The roof covers the inside.
  expect(surface(world, inside.x, inside.z)!.y).toBeGreaterThan(3.3)
})

it('opens bunker slits at eye height and closes the wall below them', () => {
  const world = stage(bunker(vec(), 0).solids)
  // The bunker looks toward -z, so its front wall sits at z = -2.75.
  // Between the mullions, which stand 1.2 either side of center.
  expect(hasClearPath(world, vec(2.5, 1.5, 0), vec(2.5, 1.5, -12))).toBe(true)
  expect(hasClearPath(world, vec(1.2, 1.5, 0), vec(1.2, 1.5, -12))).toBe(false)
  expect(hasClearPath(world, vec(1, 0.8, 0), vec(1, 0.8, -12))).toBe(false)
  expect(hasClearPath(world, vec(1, 2.4, 0), vec(1, 2.4, -12))).toBe(false)
  expect(hasClearPath(world, vec(0, 1, 0), vec(0, 1, 12))).toBe(true)
})

it('puts a tower deck at its height and keeps the ground between its legs open', () => {
  const fixture = tower(vec(4, 0, -3), 24)
  const world = stage(fixture.solids)
  expect(surface(world, 5, -2)!.y).toBeCloseTo(24, 2)
  expect(hasClearPath(world, vec(4, 1, -12), vec(4, 1, 6))).toBe(true)
  expect(fixture.links.points[2].y).toBe(24)
})

it('builds a dam face too steep to walk and steep enough to wall jump', () => {
  // The path runs east, so the face looks north toward -z.
  const fixture = damFace([vec(-20, 0, 0), vec(0, 0, 0), vec(20, 0, 0)], 9)
  const world = stage(fixture.solids)
  const hit = world.castRayAndGetNormal(new RAPIER.Ray(vec(5, 3, -6), vec(0, 0, 1)), 12, true)!
  expect(hit.normal.z).toBeLessThan(-0.9)
  expect(Math.abs(hit.normal.y)).toBeLessThan(0.25)
  expect(surface(world, 5, 2.5)!.y).toBeCloseTo(9, 1)

  const climber = walker(world, vec(5, 0.2, -6))
  walkTo(climber, vec(5, 0, 4), 90)
  expect(climber.position.y).toBeLessThan(1)
  step(climber, 1, { wish: vec(0, 0, 1), jump: true })
  step(climber, 8, { wish: vec(0, 0, 1) })
  step(climber, 1, { wish: vec(0, 0, 1), jump: true })
  expect(climber.mode).toBe('Wall jump')
})

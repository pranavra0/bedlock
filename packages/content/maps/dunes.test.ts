import { createHash } from 'node:crypto'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { flat, length, minus, unit, vec, type Vec3 } from '../../shared/movement/math'
import { mechMovement } from '../../shared/movement/mech'
import { pilotMovement } from '../../shared/movement/pilot'
import { createMotor, type MovementMotor } from '../../shared/movement/motor'
import { stepMovement, type MovementInput } from '../../shared/movement/locomotion'
import { triangleSlopes } from '../../shared/physics/heightfield'
import { groundPosition, removeStageCollider, type StageHeightfield } from '../../shared/physics/stage'
import { buildDunes, dunesMap, dunesRecipe } from './dunes'
import { yawBasis } from './landforms'

const worlds: RAPIER.World[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

const map = dunesMap()
const field = map.solids.find((solid): solid is StageHeightfield => 'heights' in solid)!
const polar = (step: number, distance: number) => {
  const { cos, sin } = yawBasis(step / 64 * Math.PI * 2)
  return vec(distance * cos, 0, distance * sin)
}

function stage() {
  const world = map.createStage()
  worlds.push(world)
  return world
}

function step(motor: MovementMotor, ticks: number, input: Partial<MovementInput>) {
  for (let tick = 0; tick < ticks; tick++) stepMovement(motor, { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false, ...input })
}

it('builds the same terrain and solids from the same recipe', () => {
  const digest = (solids: typeof map.solids) => createHash('sha256').update(JSON.stringify(solids, (_, value) =>
    value instanceof Float32Array ? Array.from(value) : value)).digest('hex')
  expect(digest(buildDunes(dunesRecipe).solids)).toBe(digest(map.solids))
  expect(digest(buildDunes({ ...dunesRecipe, seed: dunesRecipe.seed + 1 }).solids)).not.toBe(digest(map.solids))
})

it('rolls most of the ground between 8° and 35° and keeps the floor above -6', () => {
  const slopes = triangleSlopes(field)
  const rolling = slopes.filter(slope => slope >= 8 && slope < 35).length
  expect(rolling / slopes.length).toBeGreaterThan(0.5)
  // Only the dam's buried cliff and a few pad corners are steeper than a pilot can walk.
  expect(slopes.filter(slope => slope > 48.6).length / slopes.length).toBeLessThan(0.01)
  expect(Math.min(...field.heights) + field.center.y).toBeGreaterThanOrEqual(-6)
})

it('grounds every seat, spawn, supply site and practice start inside the arena', () => {
  const world = stage()
  const { practice } = map
  const points: [string, Vec3][] = [
    ...map.seats.map(({ spawn }, index) => ['seat ' + index, spawn] as [string, Vec3]),
    ['mech', map.mechSpawn],
    ...map.assaultSpawns.map((spawn, index) => ['assault ' + index, spawn] as [string, Vec3]),
    ...map.supplies.map((supply, index) => ['supply ' + index, supply] as [string, Vec3]),
    ...map.patrol.map((point, index) => ['patrol ' + index, point] as [string, Vec3]),
    ['practice', practice.spawn], ['crossing', practice.starts.crossing.spawn], ['cover', practice.starts.cover.spawn],
  ]
  for (const [name, point] of points) {
    const ground = groundPosition(world, point, 2)
    expect(ground, name).toBeDefined()
    expect(Math.abs(ground!.y - point.y), name).toBeLessThan(0.25)
    expect(map.contains(point), name).toBe(true)
  }
  for (const [index, supply] of map.supplies.entries()) {
    for (const other of map.supplies.slice(index + 1)) expect(length(minus(supply, other))).toBeGreaterThan(8)
  }
})

it('seats every pilot on a flat pad facing the center', () => {
  const world = stage()
  for (const [index, { spawn, yaw }] of map.seats.entries()) {
    for (const [dx, dz] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
      const ground = groundPosition(world, vec(spawn.x + dx, spawn.y, spawn.z + dz), 1)
      // groundPosition reports the surface 0.12 up. Seats sit 0.018 up.
      expect(ground?.y, `seat ${index}`).toBeCloseTo(spawn.y + 0.102, 2)
    }
    const facing = vec(-Math.sin(yaw), 0, -Math.cos(yaw))
    expect(facing.x * -spawn.x + facing.z * -spawn.z).toBeGreaterThan(0.99 * length(flat(spawn)))
  }
})

it('lets the mech stand on the central mound and walk out under the ring overpass', () => {
  const world = stage()
  const onMound = polar(0, 9)
  const mound = createMotor(world, vec(onMound.x, groundPosition(world, vec(onMound.x, 20, onMound.z), 30)!.y + 0.3, onMound.z), mechMovement)
  step(mound, 20, {})
  expect(mound.grounded).toBe(true)

  // Under arc one, away from the slabs: out from the mound's skirt to beyond the deck.
  const start = polar(22, 33)
  const outward = unit(flat(polar(22, 1)))
  const mech = createMotor(world, vec(start.x, groundPosition(world, vec(start.x, 20, start.z), 30)!.y + 0.3, start.z), mechMovement)
  step(mech, 10, {})
  let lowest = Infinity
  for (let tick = 0; tick < 540 && length(flat(mech.position)) < 68; tick++) {
    step(mech, 1, { wish: outward, facing: outward })
    const radius = length(flat(mech.position))
    if (radius > 48.5 && radius < 56.5) lowest = Math.min(lowest, dunesRecipe.ring.height - dunesRecipe.ring.height + mech.position.y)
  }
  expect(length(flat(mech.position))).toBeGreaterThan(68)
  expect(lowest).toBeLessThan(dunesRecipe.ring.channel + 0.1)
})

function slabRun(boost: boolean) {
  const world = stage()
  const slabStep = dunesRecipe.slabs.at[0]
  const start = polar(slabStep, 76)
  const pilot = createMotor(world, vec(start.x, groundPosition(world, vec(start.x, 20, start.z), 30)!.y + 0.3, start.z))
  step(pilot, 10, {})
  const inward = unit(flat(polar(slabStep, -1)))
  let highest = -Infinity
  for (let tick = 0; tick < 300 && length(flat(pilot.position)) > (boost ? dunesRecipe.ring.radius - 15 : dunesRecipe.ring.radius); tick++) {
    // A boost on level ground lifts off, so boost only on the slab itself.
    step(pilot, 1, { wish: inward, facing: inward, boost: boost && pilot.grounded && pilot.surfaceNormal.y < 0.98 })
    highest = Math.max(highest, pilot.position.y)
  }
  return { pilot, highest }
}

it('walks a pilot up a slab onto the ring deck', () => {
  const { pilot } = slabRun(false)
  expect(length(flat(pilot.position))).toBeLessThanOrEqual(dunesRecipe.ring.radius)
  expect(pilot.position.y).toBeGreaterThan(dunesRecipe.ring.height - 0.2)
  expect(pilot.position.y).toBeLessThan(dunesRecipe.ring.height + 0.6)
  expect(pilot.grounded).toBe(true)
})

it('launches a pilot who boosts up a slab clear over the deck', () => {
  const { highest } = slabRun(true)
  expect(highest).toBeGreaterThan(dunesRecipe.ring.height + 5)
})

it('keeps cloned stages independent', () => {
  const original = stage(), restored = stage()
  const ray = () => new RAPIER.Ray(vec(10.3, 30, 10.3), vec(0, -1))
  const height = (world: RAPIER.World) => world.castRay(ray(), 60, true)?.timeOfImpact
  expect(height(restored)).toBe(height(original))
  removeStageCollider(restored, field)
  restored.step()
  expect(height(restored)).toBeUndefined()
  expect(height(original)).toBeDefined()
})

it('rings the island with sheer sides a pilot can kick off', () => {
  const half = dunesRecipe.size / 2
  const rim = map.solids.filter(solid => 'vertices' in solid && solid.vertices.some(({ z }) => z === half))
  expect(rim.length).toBeGreaterThan(0)
  const world = stage()
  const motor = createMotor(world, vec(0, dunesRecipe.underside + 20, half + 1.2), pilotMovement)
  const toward = { wish: vec(0, 0, -1), facing: vec(0, 0, -1) }
  step(motor, 40, toward)
  expect(motor.position.z).toBeGreaterThan(half)
  expect(motor.position.z).toBeLessThan(half + 0.7)
  step(motor, 1, { ...toward, jump: true })
  expect(motor.mode).toBe('Wall jump')
  expect(motor.velocity.y).toBeGreaterThan(0)
  expect(motor.lastWallNormal?.z).toBeGreaterThan(0.9)
})

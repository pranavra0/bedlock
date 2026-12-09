import { createHash } from 'node:crypto'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { curvedRoad, quarterpipe } from '../../content/maps/architecture'
import { sluiceFailures } from '../../content/maps/failures'
import { sluiceSolids } from '../../content/maps/sluice'
import { flat, length, minus, unit, vec, type Vec3 } from './math'
import { createMotor, type MovementMotor } from './motor'
import { stepMovement, type MovementInput } from './locomotion'
import { roadMesh } from '../physics/road'
import { createStage, type StageBox, type StageRoad, type StageSolid } from '../physics/stage'

const worlds: RAPIER.World[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(200, 1, 200), tone: 'floor' }

function pilotAt(solids: readonly StageSolid[], start: Vec3) {
  const world = createStage([floor, ...solids])
  worlds.push(world)
  const motor = createMotor(world, start)
  step(motor, 12, {})
  return motor
}

function step(motor: MovementMotor, ticks: number, input: Partial<MovementInput>, each?: () => void) {
  for (let tick = 0; tick < ticks; tick++) {
    stepMovement(motor, { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false, ...input })
    each?.()
  }
}

/** Steer toward the path a few samples past the closest one. */
function follow(path: readonly Vec3[], position: Vec3, lead = 3) {
  let closest = 0
  for (let i = 1; i < path.length; i++) {
    if (length(flat(minus(path[i], position))) < length(flat(minus(path[closest], position)))) closest = i
  }
  const target = path[Math.min(path.length - 1, closest + lead)]
  return unit(flat(minus(target, position)))
}

it('keeps every Sluice road byte-identical to the straight road mesh it replaced', () => {
  const roads = [...sluiceSolids, ...sluiceFailures.flatMap(part => [part.intact, ...part.wreck])]
    .filter((solid): solid is StageRoad => 'edgeRise' in solid)
  expect(roads).toHaveLength(16)
  const hash = createHash('sha256')
  for (const road of roads) hash.update(JSON.stringify(roadMesh(road)))
  expect(hash.digest('hex')).toBe('9dcbd2140b90895c2b452f6dc45d2e86889586ba570a5895eac91d45c93f2210')
})

// Climbs from the floor while bending right, then runs level around a curve at overpass height.
const overpass = curvedRoad([vec(0, 0, 30), vec(0, 3, 18), vec(6, 7, 4), vec(18, 9, -6), vec(34, 9, -8), vec(48, 9, 2)], 6)

it('rides a boost up a curved overpass at ramp speed without catching a seam', () => {
  const pilot = pilotAt([overpass], vec(0, 0.2, 34))
  // Run onto the ramp first: a boost on the level floor lifts off instead of riding.
  for (let tick = 0; tick < 90 && pilot.position.y < 0.6; tick++) {
    const wish = follow(overpass.path, pilot.position)
    step(pilot, 1, { wish, facing: wish })
  }
  expect(pilot.position.y).toBeGreaterThan(0.6)
  let speed = length(pilot.velocity)
  for (let tick = 0; tick < 120 && pilot.position.y < 6; tick++) {
    const wish = follow(overpass.path, pilot.position)
    step(pilot, 1, { wish, facing: wish, boost: true })
    expect(pilot.grounded).toBe(true)
    // A seam that catches the capsule shows up as a sudden loss of speed.
    expect(length(pilot.velocity)).toBeGreaterThan(speed - 0.5)
    speed = length(pilot.velocity)
  }
  expect(pilot.position.y).toBeGreaterThan(6)
  expect(speed).toBeGreaterThan(22)
})

it('runs the level curve of an overpass without leaving the deck', () => {
  const start = overpass.path.findIndex(point => point.x > 18)
  const pilot = pilotAt([overpass], vec(overpass.path[start].x, 9.2, overpass.path[start].z))
  expect(pilot.grounded).toBe(true)
  for (let tick = 0; tick < 300 && pilot.position.x < 44; tick++) {
    const wish = follow(overpass.path, pilot.position)
    step(pilot, 1, { wish, facing: wish })
    expect(pilot.grounded).toBe(true)
    expect(pilot.position.y).toBeGreaterThan(8.9)
  }
  expect(pilot.position.x).toBeGreaterThan(44)
})

it('launches a boosting pilot off an open end', () => {
  const kicker = curvedRoad([vec(0, 0, 20), vec(0, 2, 8), vec(3, 5, -2)], 6, { openEnd: 'end' })
  const pilot = pilotAt([kicker], vec(0, 0.2, 24))
  let launched = false
  for (let tick = 0; tick < 150 && !launched; tick++) {
    const wish = follow(kicker.path, pilot.position, 2)
    step(pilot, 1, { wish, facing: wish, boost: true })
    launched = !pilot.grounded && pilot.position.z < -2 && pilot.velocity.y > 2
  }
  expect(launched).toBe(true)
})

it('keeps a pilot grounded through a banked turn', () => {
  // A level half circle of radius 16 at height 3, banked up toward the outside.
  const arc = Array.from({ length: 9 }, (_, i) => {
    const angle = i / 8 * Math.PI
    return vec(16 * Math.cos(angle), 3, -16 * Math.sin(angle))
  })
  const turn = curvedRoad(arc, 7, { bank: arc.map(() => -0.18) })
  const world = createStage([turn])
  worlds.push(world)
  const pilot = createMotor(world, vec(16, 3.2, 0))
  step(pilot, 12, {})
  expect(pilot.grounded).toBe(true)
  // The outer edge sits higher than the inner one.
  const outer = turn.path[4], tilt = world.castRay(new RAPIER.Ray(vec(0.3, 10, -18.5), vec(0, -1)), 20, true)
  expect(10 - tilt!.timeOfImpact).toBeGreaterThan(outer.y + 0.3)
  // Slide into the turn at speed and carve around it.
  pilot.velocity = vec(0, 0, -14)
  let sliding = 0
  for (let tick = 0; tick < 420 && pilot.position.x > -15; tick++) {
    const wish = follow(turn.path, pilot.position, 2)
    step(pilot, 1, { wish, facing: wish, crouch: tick === 0 || pilot.sliding })
    expect(pilot.grounded).toBe(true)
    if (pilot.sliding) sliding++
  }
  expect(sliding).toBeGreaterThan(60)
  expect(pilot.position.x).toBeLessThan(-15)
})

it('rides up a quarter-pipe curl and leaves its lip nearly straight up', () => {
  // The curl rises on the path's right, which is -z for a path along +x.
  const pipe = quarterpipe([vec(-15, 0, 0), vec(15, 0, 0)], 12, 5)
  const pilot = pilotAt([pipe], vec(0, 0.2, 5))
  const toward = vec(0, 0, -1)
  let exit: Vec3 | undefined
  for (let tick = 0; tick < 120 && !exit; tick++) {
    step(pilot, 1, { wish: toward, facing: toward, boost: true })
    if (pilot.position.y > 5.2 && !pilot.grounded) exit = pilot.velocity
  }
  expect(exit).toBeDefined()
  expect(exit!.y).toBeGreaterThan(6)
  expect(Math.abs(exit!.y)).toBeGreaterThan(2 * length(flat(exit!)))
})

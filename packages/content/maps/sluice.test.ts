import { createMotor } from '../../shared/movement/motor'
import { stepMovement } from '../../shared/movement/locomotion'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { vec, type Vec3 } from '../../shared/movement/math'
import { createStage, removeStageCollider, stageTemplate } from '../../shared/physics/stage'
import { sluiceSolids } from './sluice'

const worlds: RAPIER.World[] = []
const north = vec(0, 0, -1)

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

function mover(start: Vec3) {
  const world = createStage(sluiceSolids)
  worlds.push(world)
  return createMotor(world, start)
}

it('raises both shoulders of the viaduct and ramp while keeping the deck junction level', () => {
  const world = createStage(sluiceSolids)
  worlds.push(world)
  const height = (x: number, z: number) => {
    const hit = world.castRay(new RAPIER.Ray(vec(x, 10, z), vec(0, -1)), 12, true)
    return 10 - hit!.timeOfImpact
  }
  expect(height(0, -12)).toBeCloseTo(8.5, 2)
  for (const z of [-16.9, -7.1]) expect(height(0, z)).toBeGreaterThan(8.8)
  for (const x of [-52.9, -41.1]) expect(height(x, 12)).toBeGreaterThan(height(-47, 12) + .3)
  expect(height(-40.9, -7.1)).toBeCloseTo(8.5, 1)
})

it.each([
  { release: 22.5, minHeight: 4, maxHeight: 8.5 },
  { release: 21, minHeight: 8.5, maxHeight: 8.6 },
])('catches a pilot crossing the basin after releasing boost near the chute lip ($release)', ({ release, minHeight, maxHeight }) => {
  const pilot = mover(vec(19, 0.018, 47))
  let crossedInAir = false
  for (let tick = 0; tick < 250; tick++) {
    const { z } = pilot.position
    stepMovement(pilot, { wish: north, facing: north, boost: z < 39 && z > release, jump: false, crouch: false })
    if (!pilot.grounded && pilot.position.z < 20) crossedInAir = true
    if (crossedInAir && pilot.grounded) break
  }
  expect(crossedInAir).toBe(true)
  expect(pilot.grounded).toBe(true)
  expect(pilot.position.z).toBeLessThan(5)
  expect(pilot.position.y).toBeGreaterThan(minHeight)
  expect(pilot.position.y).toBeLessThan(maxHeight)
})

it('keeps the initialized stage and collider handles independent after cloning', () => {
  const floor = { center: vec(0, -0.5, 0), size: vec(10, 1, 10), tone: 'floor' } as const
  const create = stageTemplate([floor])
  const original = create()
  const restored = create()
  worlds.push(original, restored)
  const ray = new RAPIER.Ray(vec(0, 1), vec(0, -1))
  expect(original.castRay(ray, 2, true)?.timeOfImpact).toBe(1)
  expect(restored.castRay(ray, 2, true)?.timeOfImpact).toBe(1)

  removeStageCollider(restored, floor)
  restored.step()
  expect(restored.castRay(ray, 2, true)).toBeNull()
  expect(original.castRay(ray, 2, true)?.timeOfImpact).toBe(1)

  const next = create()
  worlds.push(next)
  expect(next.castRay(ray, 2, true)?.timeOfImpact).toBe(1)
})

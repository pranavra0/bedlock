import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { heightfield } from '../../content/maps/architecture'
import { vec } from '../movement/math'
import { heightfieldMesh, sampleHeightfield } from './heightfield'
import { createStage, groundPosition, stageTemplate } from './stage'

const worlds: RAPIER.World[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) world.free() })

// Asymmetric in x and z, so a transposed or mirrored field fails.
const lumpy = (x: number, z: number) => 0.21 * x - 0.13 * z + 2.4 * Math.sin(x * 0.17) * Math.cos(z * 0.23) + 0.03 * x * z

function surface(world: RAPIER.World, x: number, z: number) {
  const hit = world.castRay(new RAPIER.Ray(vec(x, 60, z), vec(0, -1)), 120, true)
  return hit ? 60 - hit.timeOfImpact : undefined
}

it('places the collider where the authored height function says, without transposing rows and columns', () => {
  const field = heightfield(vec(4, 1, -6), { x: 36, z: 24 }, 1.5, lumpy)
  expect(field.cols).toBe(24)
  expect(field.rows).toBe(16)
  const world = createStage([field])
  worlds.push(world)
  // Grid nodes match the function exactly. Points between nodes match the shared sampler.
  for (let col = 1; col < field.cols; col += 3) {
    for (let row = 1; row < field.rows; row += 4) {
      const x = 4 - 18 + col * 1.5
      const z = -6 - 12 + row * 1.5
      // A ray exactly through a vertex can slip between triangles, so probe just beside the node.
      expect(Math.abs(sampleHeightfield(field, x, z)! - lumpy(x, z))).toBeLessThan(1e-4)
      expect(Math.abs(surface(world, x + 1e-3, z + 1e-3)! - lumpy(x, z))).toBeLessThan(1e-2)
    }
  }
  for (let i = 0; i < 40; i++) {
    const x = -13.7 + ((i * 7.31) % 35.2)
    const z = -17.6 + ((i * 3.77) % 23.1)
    expect(Math.abs(surface(world, x, z)! - sampleHeightfield(field, x, z)!)).toBeLessThan(1e-3)
  }
  expect(sampleHeightfield(field, 30, 0)).toBeUndefined()
})

it('renders the same triangles the collider uses', () => {
  const field = heightfield(vec(), { x: 6, z: 6 }, 3, (x, z) => (x > 0 && z > 0 ? 4 : 0))
  const { vertices, faces } = heightfieldMesh(field)
  expect(vertices).toHaveLength(9)
  expect(faces).toHaveLength(8 * 3)
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [vertices[faces[i]], vertices[faces[i + 1]], vertices[faces[i + 2]]]
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)
    expect(ny).toBeGreaterThan(0)
  }
  const world = createStage([field])
  worlds.push(world)
  // The +x/+z cell rises only at its far corner, so its center sits on the low diagonal.
  expect(surface(world, 1.5, 1.5)).toBeCloseTo(0, 3)
  expect(sampleHeightfield(field, 1.5, 1.5)).toBeCloseTo(0, 6)
  expect(surface(world, 2.5, 2.5)).toBeCloseTo(sampleHeightfield(field, 2.5, 2.5)!, 3)
})

it('builds identical stage bytes from the same height function', () => {
  const build = () => stageTemplate([heightfield(vec(), { x: 60, z: 60 }, 1.5, lumpy)])()
  const first = build()
  const second = build()
  worlds.push(first, second)
  expect(Buffer.from(first.takeSnapshot()).equals(Buffer.from(second.takeSnapshot()))).toBe(true)
})

it('finds the ground with vertical rays that lie exactly on column lines', () => {
  const field = heightfield(vec(), { x: 36, z: 24 }, 1.5, lumpy)
  for (const world of [createStage([field]), stageTemplate([field])(), stageTemplate([field])()]) {
    worlds.push(world)
    for (let col = 1; col < field.cols; col++) {
      const x = -18 + col * 1.5
      for (const z of [-6, 0.4, 3]) {
        const ground = groundPosition(world, vec(x, 20, z), 60)
        expect(ground, `x ${x} z ${z}`).toBeDefined()
        expect(ground!.y).toBeCloseTo(sampleHeightfield(field, x, z)! + 0.12, 3)
      }
    }
  }
})

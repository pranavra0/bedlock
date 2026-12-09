import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { vec } from '../../shared/movement/math'
import { heightIndex, sampleHeightfield, triangleSlopes } from '../../shared/physics/heightfield'
import { heightfield } from './architecture'
import { berm, crater, dunes, footprintDistance, groundGrade, landscape, mound, relaxSlopes, onPad, ridge, trench, type Pad } from './landforms'

const pad: Pad = { footprint: { center: { x: 20, z: -18 }, half: { x: 5, z: 3 }, yaw: Math.PI / 4 }, height: 2.5, blend: 6 }
const wall = (x: number, z: number) => Math.abs(x + 25) < 3 && Math.abs(z) < 12

function build(seed = 9) {
  const shape = landscape({
    base: dunes(seed, 32, 4),
    raise: [mound({ x: 0, z: 0 }, 22, 9), ridge([{ x: -30, z: 30 }, { x: 10, z: 35 }], 12, 4), berm({ x: 50, z: 50 }, 2, 8, 12)],
    carve: [crater({ x: 25, z: 25 }, 11, 6, 1.5, 4), trench([{ x: -40, z: -40 }, { x: -10, z: -30 }, { x: 0, z: -45 }], 10, 5, 3)],
    pads: [pad],
    floor: -6,
  })
  const field = heightfield(vec(), { x: 100, z: 100 }, 1.5, shape)
  return relaxSlopes(field, { maxGrade: groundGrade, exempt: wall, fixed: onPad([pad]), floor: -6 })
}

const digest = (heights: Float32Array) => createHash('sha256').update(Buffer.from(heights.buffer)).digest('hex')

it('builds the same terrain bytes from the same recipe and different bytes from another seed', () => {
  expect(digest(build().heights)).toBe(digest(build().heights))
  expect(digest(build(10).heights)).not.toBe(digest(build().heights))
})

it('keeps the floor, holds pads exactly flat and caps slopes outside wall regions', () => {
  const field = build()
  expect(Math.min(...field.heights)).toBeGreaterThanOrEqual(-6)
  for (let x = 17; x <= 23; x += 0.5) {
    for (let z = -21; z <= -15; z += 0.5) {
      if (footprintDistance(pad.footprint, x, z) === 0) expect(sampleHeightfield(field, x, z)).toBeCloseTo(2.5, 4)
    }
  }
  const { rows, cols, size } = field
  const step = size.x / cols
  let steepest = 0
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row <= rows; row++) {
      const x = (col / cols - 0.5) * size.x, z = (row / rows - 0.5) * size.z
      if (wall(x, z) || wall(x + step, z)) continue
      const rise = Math.abs(field.heights[heightIndex(field, row, col + 1)] - field.heights[heightIndex(field, row, col)])
      steepest = Math.max(steepest, rise / step)
    }
  }
  expect(steepest).toBeLessThanOrEqual(groundGrade + 1e-4)
  const slopes = triangleSlopes(field)
  expect(slopes.filter(slope => slope > 45).length / slopes.length).toBeLessThan(0.01)
})

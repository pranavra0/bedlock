import { vec } from '../movement/math'
import type { StageRoad } from './stage'

export function roadMesh({ size, edgeRise, openEnd }: StageRoad) {
  const halfWidth = size.x / 2
  const halfLength = size.z / 2
  const edgeBlend = Math.min(4.5, size.z / 3)
  const centerBand = .06
  const stripe = Math.min(.07 / halfWidth, .03)
  const positive = [centerBand, .29, .54, .76, .89 - stripe, .89 + stripe, 1]
  const across = [...positive.map(x => -x).reverse(), ...positive]
  const stations = (side: number, open: boolean) => (open ? [0] : [0, 1 / 3, 2 / 3, 1]).map(t => ({
    z: side * (halfLength - edgeBlend * t),
    blend: open ? 1 : t * t * (3 - 2 * t),
  }))
  const along = [...stations(-1, openEnd === 'end'), ...stations(1, openEnd === 'start').reverse()]
  const top = size.y / 2
  const columns = across.length
  const count = columns * along.length
  // Flatten the crossfall where the road meets a landing.
  const vertices = along.flatMap(({ z, blend }) => {
    const rise = edgeRise * blend / (1 - centerBand ** 2)
    return across.map(x => vec(x * halfWidth, top + rise * (x ** 2 - centerBand ** 2), z))
  })
  vertices.push(...vertices.map(({ x, z }) => vec(x, -top, z)))

  const asphalt: number[] = [], stripes: number[] = [], shoulders: number[] = [], shell: number[] = []
  const quad = (faces: number[], a: number, b: number, c: number, d: number) => faces.push(a, b, c, b, d, c)
  for (let row = 0; row < along.length - 1; row++) {
    const left = row * columns, right = left + columns - 1
    for (let a = left; a < right; a++) {
      const col = a - left
      const finish = col === 0 || col === columns - 2 ? shoulders
        : col === 1 || col === columns - 3 ? stripes : asphalt
      const b = a + 1, c = a + columns, d = c + 1
      quad(finish, a, c, b, d)
      quad(shell, a + count, b + count, c + count, d + count)
    }
    quad(shell, left, left + count, left + columns, left + columns + count)
    quad(shell, right, right + columns, right + count, right + columns + count)
  }
  for (let a = 0; a < columns - 1; a++) {
    const far = count - columns + a
    quad(shell, a, a + 1, a + count, a + count + 1)
    quad(shell, far, far + count, far + 1, far + count + 1)
  }
  return { vertices, asphalt, stripes, shoulders, shell }
}

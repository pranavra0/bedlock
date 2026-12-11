import { BufferAttribute, BufferGeometry } from 'three'
import { illustratedKind } from './illustrated-materials'

const stride = 12

export interface ArchitecturePart {
  positions: readonly number[]
  normals?: readonly number[]
  paint: readonly [number, number, number, number, number]
  /** Per-vertex colors, three per position, in place of the paint's color. */
  colors?: readonly number[]
  /** A finish kind per triangle for scenery with several painted materials. */
  kinds?: ArrayLike<number>
}

/** Build the exact vertex records while retaining the authored triangle order. */
export function architectureGeometry(parts: readonly ArchitecturePart[], count: number) {
  const table = new Uint32Array(2 ** Math.ceil(Math.log2(count * 2)))
  const mask = table.length - 1
  const storage = new Float32Array(count * stride)
  const packed = new Uint32Array(storage.buffer)
  const indices = count <= 65536 ? new Uint16Array(count) : new Uint32Array(count)
  let corner = 0
  let vertices = 0

  for (const { positions, normals, paint, colors, kinds } of parts) {
    let base = Infinity, top = -Infinity
    // The vertical wash uses the bounds of each placed part, including mixed-material models.
    if (kinds || paint[3] === illustratedKind.concrete
      || (paint[3] >= illustratedKind.enamel && paint[3] !== illustratedKind.water)) {
      for (let i = 1; i < positions.length; i += 3) {
        base = Math.min(base, positions[i])
        top = Math.max(top, positions[i])
      }
    }
    const height = top - base
    const { fround } = Math
    for (let i = 0; i < positions.length; i += 9) {
      // Three computes flat normals from float32 positions, stores the cross
      // product as float32, then normalizes it in a second pass.
      const ax = fround(positions[i]), ay = fround(positions[i + 1]), az = fround(positions[i + 2])
      const bx = fround(positions[i + 3]), by = fround(positions[i + 4]), bz = fround(positions[i + 5])
      const cx = fround(positions[i + 6]), cy = fround(positions[i + 7]), cz = fround(positions[i + 8])
      const ux = cx - bx, uy = cy - by, uz = cz - bz
      const vx = ax - bx, vy = ay - by, vz = az - bz
      const nx = fround(uy * vz - uz * vy), ny = fround(uz * vx - ux * vz), nz = fround(ux * vy - uy * vx)
      const scale = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
      for (let j = i; j < i + 9; j += 3, corner++) {
        const scratch = vertices * stride
        storage[scratch] = positions[j]
        storage[scratch + 1] = positions[j + 1]
        storage[scratch + 2] = positions[j + 2]
        storage[scratch + 3] = normals ? normals[j] : nx * scale
        storage[scratch + 4] = normals ? normals[j + 1] : ny * scale
        storage[scratch + 5] = normals ? normals[j + 2] : nz * scale
        for (let k = 0; k < 3; k++) storage[scratch + 6 + k] = colors ? colors[j + k] : paint[k]
        storage[scratch + 9] = kinds ? kinds[i / 9] : paint[3]
        storage[scratch + 10] = paint[4]
        storage[scratch + 11] = height > .1 ? (positions[j + 1] - base) / height : .5
        let hash = 0x811c9dc5
        for (let component = 0; component < stride; component++) {
          hash = Math.imul(hash ^ packed[scratch + component], 0x01000193)
        }
        hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
        let slot = (hash ^ (hash >>> 13)) & mask
        while (table[slot]) {
          const first = (table[slot] - 1) * stride
          let component = 0
          while (component < stride && packed[first + component] === packed[scratch + component]) component++
          if (component === stride) break
          slot = (slot + 1) & mask
        }
        if (!table[slot]) table[slot] = ++vertices
        indices[corner] = table[slot] - 1
      }
    }
  }

  const geometry = new BufferGeometry()
  // BufferAttribute uses sequential IDs. InterleavedBuffer creates UUIDs
  // from Math.random, which would shift the game's presentation draws.
  for (const [name, offset, size] of [
    ['position', 0, 3], ['color', 6, 3], ['finishStyle', 9, 3], ['normal', 3, 3],
  ] as const) {
    const values = new Uint32Array(vertices * size)
    for (let index = 0; index < vertices; index++) {
      for (let component = 0; component < size; component++) {
        values[index * size + component] = packed[index * stride + offset + component]
      }
    }
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(values.buffer), size))
  }
  geometry.setIndex(new BufferAttribute(indices, 1))
  return geometry
}

import { Float32BufferAttribute, type BufferAttribute, type BufferGeometry, type InterleavedBufferAttribute } from 'three'

/**
 * Surface helpers for meshes whose vertices are split along UV seams. The
 * stock bodies split every seam, so plain three.js normals and smoothing
 * crease there: welding by position treats each seam as the one surface it is.
 */

export interface Weld {
  /** Welded point for each vertex. */
  group: Int32Array
  /** Number of welded points. */
  count: number
  /** Neighbouring welded points, as CSR offsets into `neighbours`. */
  offsets: Int32Array
  neighbours: Int32Array
}

/** Welds vertices closer than `tolerance` and records which welded points share an edge. */
export function weld(positions: ArrayLike<number>, index: ArrayLike<number>, tolerance = 1e-5): Weld {
  const count = positions.length / 3
  const group = new Int32Array(count)
  const keys = new Map<string, number>()
  let groups = 0
  for (let vertex = 0; vertex < count; vertex++) {
    const key = `${Math.round(positions[vertex * 3] / tolerance)},${Math.round(positions[vertex * 3 + 1] / tolerance)},${Math.round(positions[vertex * 3 + 2] / tolerance)}`
    let at = keys.get(key)
    if (at === undefined) keys.set(key, at = groups++)
    group[vertex] = at
  }
  const sets: Set<number>[] = Array.from({ length: groups }, () => new Set())
  for (let face = 0; face + 2 < index.length; face += 3) {
    const a = group[index[face]]
    const b = group[index[face + 1]]
    const c = group[index[face + 2]]
    if (a !== b) { sets[a].add(b); sets[b].add(a) }
    if (b !== c) { sets[b].add(c); sets[c].add(b) }
    if (c !== a) { sets[c].add(a); sets[a].add(c) }
  }
  const offsets = new Int32Array(groups + 1)
  for (let at = 0; at < groups; at++) offsets[at + 1] = offsets[at] + sets[at].size
  const neighbours = new Int32Array(offsets[groups])
  sets.forEach((set, at) => { let cursor = offsets[at]; for (const other of set) neighbours[cursor++] = other })
  return { group, count: groups, offsets, neighbours }
}

/**
 * Taubin smoothing (alternating shrink and inflate passes, so the surface
 * relaxes without losing volume). `strength` is per welded point, 0 to 1.
 * Works in place on a welded point array of length `weld.count * 3`.
 */
export function relax(points: Float32Array, weldInfo: Weld, strength: Float32Array, iterations: number, lambda = 0.5, mu = -0.53) {
  const { count, offsets, neighbours } = weldInfo
  const next = new Float32Array(points.length)
  for (let pass = 0; pass < iterations * 2; pass++) {
    const factor = pass % 2 ? mu : lambda
    for (let at = 0; at < count; at++) {
      const start = offsets[at]
      const end = offsets[at + 1]
      const s = strength[at] * factor
      if (!s || end === start) {
        next[at * 3] = points[at * 3]; next[at * 3 + 1] = points[at * 3 + 1]; next[at * 3 + 2] = points[at * 3 + 2]
        continue
      }
      let x = 0, y = 0, z = 0
      for (let cursor = start; cursor < end; cursor++) {
        const other = neighbours[cursor]
        x += points[other * 3]; y += points[other * 3 + 1]; z += points[other * 3 + 2]
      }
      const n = end - start
      next[at * 3] = points[at * 3] + (x / n - points[at * 3]) * s
      next[at * 3 + 1] = points[at * 3 + 1] + (y / n - points[at * 3 + 1]) * s
      next[at * 3 + 2] = points[at * 3 + 2] + (z / n - points[at * 3 + 2]) * s
    }
    points.set(next)
  }
}

/** Gathers per-vertex positions into welded points (the first vertex of each point wins). */
export function gather(positions: ArrayLike<number>, weldInfo: Weld) {
  const points = new Float32Array(weldInfo.count * 3)
  const seen = new Uint8Array(weldInfo.count)
  for (let vertex = 0; vertex < weldInfo.group.length; vertex++) {
    const at = weldInfo.group[vertex]
    if (seen[at]) continue
    seen[at] = 1
    points[at * 3] = positions[vertex * 3]
    points[at * 3 + 1] = positions[vertex * 3 + 1]
    points[at * 3 + 2] = positions[vertex * 3 + 2]
  }
  return points
}

/** Area-weighted normals shared across welded seams, written to the geometry. */
export function weldedNormals(geometry: BufferGeometry, weldInfo?: Weld) {
  const position = geometry.getAttribute('position') as BufferAttribute | InterleavedBufferAttribute
  const index = geometry.getIndex()!
  const positions = new Float32Array(position.count * 3)
  for (let vertex = 0; vertex < position.count; vertex++) {
    positions[vertex * 3] = position.getX(vertex)
    positions[vertex * 3 + 1] = position.getY(vertex)
    positions[vertex * 3 + 2] = position.getZ(vertex)
  }
  const indices = index.array
  const w = weldInfo ?? weld(positions, indices)
  const sum = new Float32Array(w.count * 3)
  for (let face = 0; face + 2 < indices.length; face += 3) {
    const a = indices[face] * 3, b = indices[face + 1] * 3, c = indices[face + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const vertex of [indices[face], indices[face + 1], indices[face + 2]]) {
      const at = w.group[vertex] * 3
      sum[at] += nx; sum[at + 1] += ny; sum[at + 2] += nz
    }
  }
  const normals = new Float32Array(position.count * 3)
  for (let vertex = 0; vertex < position.count; vertex++) {
    const at = w.group[vertex] * 3
    const length = Math.hypot(sum[at], sum[at + 1], sum[at + 2]) || 1
    normals[vertex * 3] = sum[at] / length
    normals[vertex * 3 + 1] = sum[at + 1] / length
    normals[vertex * 3 + 2] = sum[at + 2] / length
  }
  const normal = geometry.getAttribute('normal') as BufferAttribute | undefined
  if (normal && normal.count === position.count && !(normal as unknown as InterleavedBufferAttribute).isInterleavedBufferAttribute) {
    normal.array.set(normals)
    normal.needsUpdate = true
  } else {
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  }
  return normals
}

import { vec, type Vec3 } from '../movement/math'
import type { StageHeightfield } from './stage'

// Rapier stores heights column-major: rows run along z, columns along x, both from the
// negative edge. Each cell splits on the diagonal from (-x, +z) to (+x, -z).
export const heightIndex = (field: Pick<StageHeightfield, 'rows'>, row: number, col: number) => row + col * (field.rows + 1)

export function heightfieldPoint(field: StageHeightfield, row: number, col: number): Vec3 {
  const { center, size, rows, cols, heights } = field
  return vec(center.x + (col / cols - 0.5) * size.x, center.y + heights[heightIndex(field, row, col)],
    center.z + (row / rows - 0.5) * size.z)
}

/** The collider's surface height at (x, z), or undefined outside the field. */
export function sampleHeightfield(field: StageHeightfield, x: number, z: number) {
  const { center, size, rows, cols, heights } = field
  const u = ((x - center.x) / size.x + 0.5) * cols
  const v = ((z - center.z) / size.z + 0.5) * rows
  if (u < 0 || v < 0 || u > cols || v > rows) return undefined
  const col = Math.min(cols - 1, Math.floor(u))
  const row = Math.min(rows - 1, Math.floor(v))
  const fu = u - col, fv = v - row
  const at = (r: number, c: number) => heights[heightIndex(field, r, c)]
  const h00 = at(row, col), h01 = at(row, col + 1), h10 = at(row + 1, col), h11 = at(row + 1, col + 1)
  const local = fu + fv <= 1 ? h00 + fu * (h01 - h00) + fv * (h10 - h00)
    : h11 + (1 - fu) * (h10 - h11) + (1 - fv) * (h01 - h11)
  return center.y + local
}

/** Upward-facing triangles in collider order, for rendering and offline queries. */
export function heightfieldMesh(field: StageHeightfield) {
  const { rows, cols } = field
  const vertices: Vec3[] = []
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) vertices.push(heightfieldPoint(field, row, col))
  }
  const index = (row: number, col: number) => row * (cols + 1) + col
  const faces: number[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const p00 = index(row, col), p01 = index(row, col + 1), p10 = index(row + 1, col), p11 = index(row + 1, col + 1)
      faces.push(p00, p10, p01, p11, p01, p10)
    }
  }
  return { vertices, faces }
}

/** Slope of every collider triangle in degrees, for metrics and tests. */
export function triangleSlopes(field: StageHeightfield) {
  const { vertices, faces } = heightfieldMesh(field)
  const slopes = new Float64Array(faces.length / 3)
  for (let i = 0; i < faces.length; i += 3) {
    const a = vertices[faces[i]], b = vertices[faces[i + 1]], c = vertices[faces[i + 2]]
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    slopes[i / 3] = Math.acos(Math.abs(ny) / Math.hypot(nx, ny, nz)) * 180 / Math.PI
  }
  return slopes
}

import { vec, type Vec3 } from '../../shared/movement/math'
import type { StageBox, StageHeightfield, StageHull, StageRoad, StageSolid, StageSweep, StageTone } from '../../shared/physics/stage'

export function block(x: number, y: number, z: number, width: number, height: number, depth: number,
  tone: StageTone): StageBox {
  return { center: vec(x, y, z), size: vec(width, height, depth), tone }
}

export function deck(x: number, y: number, z: number, width: number, depth: number, thickness = 1.2,
  tone: StageTone = 'deck'): StageBox {
  return block(x, y - thickness / 2, z, width, thickness, depth, tone)
}

export function road(from: Vec3, to: Vec3, width: number, thickness = 1.1): StageRoad {
  return { ...ramp(from, to, width, thickness), edgeRise: Math.min(.42, width * .035) }
}

// Endpoints mark the center of each top edge. The slab is offset below that surface.
export function ramp(from: Vec3, to: Vec3, width: number, thickness = 1.1): StageBox {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const rise = to.y - from.y
  const pitch = Math.atan2(rise, Math.hypot(dx, dz))
  const yaw = Math.atan2(-dx, -dz)
  const sinPitch = Math.sin(pitch / 2)
  const cosPitch = Math.cos(pitch / 2)
  const sinYaw = Math.sin(yaw / 2)
  const cosYaw = Math.cos(yaw / 2)
  const offset = Math.sin(pitch) * thickness / 2
  return {
    ...block((from.x + to.x) / 2 - Math.sin(yaw) * offset,
      (from.y + to.y) / 2 - Math.cos(pitch) * thickness / 2,
      (from.z + to.z) / 2 - Math.cos(yaw) * offset,
      width, thickness, Math.hypot(dx, dz, rise), 'ramp'),
    rotation: { x: cosYaw * sinPitch, y: sinYaw * cosPitch, z: -sinYaw * sinPitch, w: cosYaw * cosPitch },
  }
}

// A solid strip with a flat underside and vertical cut faces.
function terrainPanel(top: readonly Vec3[], base: number, tone: StageTone): StageHull {
  const count = top.length
  const vertices = [...top, ...top.map(({ x, z }) => vec(x, base, z))]
  const faces: number[] = []
  for (let i = 1; i < count - 1; i++) faces.push(0, i, i + 1, count, count + i + 1, count + i)
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    faces.push(i, i + count, next, next, i + count, next + count)
  }
  return { vertices, faces, tone }
}

// Shared grid corners give adjoining flats and banks the same seam in both engines.
export function terrainGrid(xs: readonly number[], zs: readonly number[], elevations: readonly (readonly number[])[],
  base: number): StageSolid[] {
  const tiles: StageSolid[] = []
  for (let row = 0; row < zs.length - 1; row++) {
    for (let col = 0; col < xs.length - 1; col++) {
      const x = xs[col], right = xs[col + 1]
      const z = zs[row], far = zs[row + 1]
      const a = elevations[row][col], b = elevations[row + 1][col]
      const c = elevations[row + 1][col + 1], d = elevations[row][col + 1]
      if (a === b && a === c && a === d) {
        tiles.push(deck((x + right) / 2, a, (z + far) / 2, right - x, far - z, a - base, 'floor'))
        continue
      }
      const corners = [vec(x, a, z), vec(x, b, far), vec(right, c, far), vec(right, d, z)]
      if (a + c === b + d) tiles.push(terrainPanel(corners, base, 'bank'))
      else if (a + c > b + d) {
        tiles.push(terrainPanel([corners[0], corners[1], corners[3]], base, 'bank'),
          terrainPanel(corners.slice(1), base, 'bank'))
      } else {
        tiles.push(terrainPanel(corners.slice(0, 3), base, 'bank'),
          terrainPanel([corners[0], corners[2], corners[3]], base, 'bank'))
      }
    }
  }
  return tiles
}

export function viaduct(x: number, y: number, z: number, span: number, width: number,
  piers: readonly number[], footing: number): StageSolid[] {
  const girder = 1.25
  const clearance = y - girder - footing
  return [
    road(vec(x - span / 2, y, z), vec(x + span / 2, y, z), width, girder),
    ...piers.map(offset => block(x + offset, footing + clearance / 2, z, 3.5, clearance, width * 0.48, 'facade')),
  ]
}

/** Sample `height(x, z)` on a regular grid. `cell` is rounded so the cells exactly fill `size`. */
export function heightfield(center: Vec3, size: { x: number; z: number }, cell: number,
  height: (x: number, z: number) => number): StageHeightfield {
  const cols = Math.max(1, Math.round(size.x / cell))
  const rows = Math.max(1, Math.round(size.z / cell))
  const heights = new Float32Array((rows + 1) * (cols + 1))
  // Column-major, the order Rapier reads. One fixed loop order keeps the bytes reproducible.
  for (let col = 0; col <= cols; col++) {
    const x = center.x + (col / cols - 0.5) * size.x
    for (let row = 0; row <= rows; row++) {
      heights[row + col * (rows + 1)] = height(x, center.z + (row / rows - 0.5) * size.z) - center.y
    }
  }
  return { center, size: { x: size.x, z: size.z }, rows, cols, heights, tone: 'terrain' }
}

/**
 * A uniform Catmull-Rom curve through `points`, resampled about every `spacing` units.
 * Each sample records its span and parameter so per-point values can follow the curve.
 * Plain arithmetic, so the server and clients sample the same path.
 */
function resample(points: readonly Vec3[], spacing: number) {
  const path: Vec3[] = [points[0]]
  const at: { span: number; t: number }[] = [{ span: 0, t: 0 }]
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)]
    const span = Math.sqrt((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2)
    const steps = Math.max(1, Math.round(span / spacing))
    for (let step = 1; step <= steps; step++) {
      const t = step / steps, t2 = t * t, t3 = t2 * t
      const blend = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3)
      path.push(vec(blend(p0.x, p1.x, p2.x, p3.x), blend(p0.y, p1.y, p2.y, p3.y), blend(p0.z, p1.z, p2.z, p3.z)))
      at.push({ span: i, t })
    }
  }
  return { path, at }
}

export const catmullRom = (points: readonly Vec3[], spacing = 2) => points.length < 2 ? [...points] : resample(points, spacing).path

export interface SweepOptions {
  thickness?: number
  openEnd?: StageSweep['openEnd']
  /** Superelevation at each control point, interpolated along the path. */
  bank?: readonly number[]
  spacing?: number
  tone?: StageTone
}

/** A narrow paved deck through control points. Its top centerline passes through each point. */
export function curvedRoad(points: readonly Vec3[], width: number, options: SweepOptions = {}): StageSweep {
  const { path, at } = resample(points, options.spacing ?? 2)
  const { bank } = options
  return {
    path, width, profile: 'road', thickness: options.thickness ?? 1.1, openEnd: options.openEnd, tone: options.tone ?? 'deck',
    bank: bank && at.map(({ span, t }) => bank[span] + ((bank[span + 1] ?? bank[span]) - bank[span]) * t),
  }
}

/** A trough whose walls curl `depth` above its floor. The floor runs through the control points. */
export function halfpipe(points: readonly Vec3[], width: number, depth: number, options: SweepOptions = {}): StageSweep {
  return { path: catmullRom(points, options.spacing), width, profile: 'halfpipe', curl: depth,
    thickness: options.thickness ?? 1.2, openEnd: options.openEnd ?? 'both', tone: options.tone ?? 'ledge' }
}

/** A ramp that curls up on its right side into a vertical lip. */
export function quarterpipe(points: readonly Vec3[], width: number, height: number, options: SweepOptions = {}): StageSweep {
  return { path: catmullRom(points, options.spacing), width, profile: 'quarterpipe', curl: height,
    thickness: options.thickness ?? 1.2, openEnd: options.openEnd ?? 'both', tone: options.tone ?? 'ledge' }
}

/**
 * Paired steel legs under a deck, every `spacing` units of path, from the underside down to
 * the ground. Legs shorter than `minimum` are left out where the deck meets a slope.
 */
export function trestle(sweep: StageSweep, spacing: number, groundAt: (x: number, z: number) => number,
  { minimum = 1.2, size = 0.9, sink = 1.5 } = {}): StageBox[] {
  const legs: StageBox[] = []
  let travelled = 0, next = spacing / 2
  for (let i = 1; i < sweep.path.length; i++) {
    const a = sweep.path[i - 1], b = sweep.path[i]
    const span = Math.sqrt((b.x - a.x) ** 2 + (b.z - a.z) ** 2)
    while (span > 0 && next <= travelled + span) {
      const t = (next - travelled) / span
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t
      const across = { x: (b.z - a.z) / span, z: -(b.x - a.x) / span }
      for (const side of [-1, 1]) {
        const offset = side * (sweep.width / 2 - size)
        const lx = x + across.x * offset, lz = z + across.z * offset
        const top = y - sweep.thickness
        const bottom = groundAt(lx, lz) - sink
        if (top - bottom - sink < minimum) continue
        legs.push(block(lx, (top + bottom) / 2, lz, size, top - bottom, size, 'steel'))
      }
      next += spacing
    }
    travelled += span
  }
  return legs
}

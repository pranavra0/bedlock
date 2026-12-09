import { seededRandom } from '../../shared/match/random'
import type { StageHeightfield } from '../../shared/physics/stage'

// Landform stamps are pure height functions. The server and every client sample them to build
// the same collider, so they use only arithmetic that is exact across engines: + - * /, sqrt,
// floor, min and max. Math.sin, exp and pow are not guaranteed to round the same everywhere.

export type Height = (x: number, z: number) => number
export interface Point { x: number; z: number }

const clamp01 = (t: number) => t < 0 ? 0 : t > 1 ? 1 : t
const smooth = (t: number) => {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}
/** 1 at the center, 0 at t = 1, with zero slope at both ends. */
const bell = (t: number) => {
  if (t >= 1) return 0
  const inner = 1 - t * t
  return inner * inner
}
const power = (value: number, exponent: number) => {
  let result = 1
  for (let i = 0; i < exponent; i++) result *= value
  return result
}

export function distanceToPath(path: readonly Point[], x: number, z: number) {
  let best = Infinity
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1]
    const dx = b.x - a.x, dz = b.z - a.z
    const span = dx * dx + dz * dz
    const t = span > 0 ? clamp01(((x - a.x) * dx + (z - a.z) * dz) / span) : 0
    const px = a.x + dx * t - x, pz = a.z + dz * t - z
    best = Math.min(best, px * px + pz * pz)
  }
  return Math.sqrt(best)
}

const radial = (center: Point, x: number, z: number) => {
  const dx = x - center.x, dz = z - center.z
  return Math.sqrt(dx * dx + dz * dz)
}

/** A rounded hill. `falloff` above 1 narrows the top. */
export function mound(center: Point, radius: number, height: number, falloff = 1): Height {
  return (x, z) => height * power(bell(radial(center, x, z) / radius), falloff)
}

/**
 * A bowl with a raised lip. `sharpness` (2 or more) flattens the floor and steepens the wall,
 * so a high value gives a quarter-pipe edge.
 */
export function crater(center: Point, radius: number, depth: number, lip: number, sharpness = 2, lipWidth = 0.35): Height {
  return (x, z) => {
    const t = radial(center, x, z) / radius
    const bowl = t < 1 ? -depth * (1 - power(t, sharpness)) : 0
    const ring = (t - 1) / lipWidth
    return bowl + lip * bell(ring < 0 ? -ring * 1.6 : ring)
  }
}

/** A channel along a polyline. `steepness` (2 or more) controls how fast the walls rise near the edge. */
export function trench(path: readonly Point[], width: number, depth: number, steepness = 2): Height {
  return (x, z) => {
    const t = distanceToPath(path, x, z) / (width / 2)
    return t < 1 ? -depth * (1 - power(t, steepness)) : 0
  }
}

/** A rounded rise along a polyline, to break sightlines. */
export function ridge(path: readonly Point[], width: number, height: number): Height {
  return (x, z) => height * bell(distanceToPath(path, x, z) / (width / 2))
}

/** The arena rim rises toward the bounds, so pilots roll back instead of hitting a wall. */
export function berm(bounds: Point, inset: number, height: number, width: number): Height {
  return (x, z) => {
    const edge = Math.min(bounds.x - Math.abs(x), bounds.z - Math.abs(z))
    return height * smooth((inset + width - edge) / width)
  }
}

/** Low rolling value noise on a seeded lattice. */
export function dunes(seed: number, wavelength: number, amplitude: number, size = 64): Height {
  const random = seededRandom(seed)
  const lattice = Float64Array.from({ length: size * size }, () => random() * 2 - 1)
  const at = (ix: number, iz: number) => {
    const wrap = (n: number) => ((n % size) + size) % size
    return lattice[wrap(ix) + wrap(iz) * size]
  }
  return (x, z) => {
    const u = x / wavelength, v = z / wavelength
    const ix = Math.floor(u), iz = Math.floor(v)
    const fu = smooth(u - ix), fv = smooth(v - iz)
    const top = at(ix, iz) + (at(ix + 1, iz) - at(ix, iz)) * fu
    const bottom = at(ix, iz + 1) + (at(ix + 1, iz + 1) - at(ix, iz + 1)) * fu
    return amplitude * (top + (bottom - top) * fv)
  }
}

/** A flat footing under a fixture: a yawed rectangle, or a circle when `half.z` is omitted. */
export interface Footprint { center: Point; half: { x: number; z?: number }; yaw?: number }

export function footprintDistance({ center, half, yaw = 0 }: Footprint, x: number, z: number) {
  const dx = x - center.x, dz = z - center.z
  if (half.z === undefined) return Math.max(0, Math.sqrt(dx * dx + dz * dz) - half.x)
  // Yaw is stored as its cosine and sine by the caller, so the footprint needs no trigonometry here.
  const { cos, sin } = yawBasis(yaw)
  const lx = Math.abs(dx * cos - dz * sin) - half.x
  const lz = Math.abs(dx * sin + dz * cos) - half.z
  const ox = Math.max(0, lx), oz = Math.max(0, lz)
  return Math.sqrt(ox * ox + oz * oz)
}

// Fixture yaws are multiples of 1/64 turn. A table keeps their sines exact on every engine.
const yawSteps = 64
const yawTable = Array.from({ length: yawSteps }, (_, step) => {
  const angle = step / yawSteps * Math.PI * 2
  return { cos: Math.round(Math.cos(angle) * 1e9) / 1e9, sin: Math.round(Math.sin(angle) * 1e9) / 1e9 }
})
export function yawBasis(yaw: number) {
  const step = ((Math.round(yaw / (Math.PI * 2) * yawSteps) % yawSteps) + yawSteps) % yawSteps
  return yawTable[step]
}
/** The nearest yaw the table holds. Fixtures snap to it so their solids match their footprints. */
export const snapYaw = (yaw: number) => Math.round(yaw / (Math.PI * 2) * yawSteps) / yawSteps * Math.PI * 2

export interface Pad { footprint: Footprint; height: number; blend: number }

/** Pads stay exactly flat this far past their footprint, so triangles that touch it are flat too. */
export const padMargin = 1.6

/** True where a pad holds the ground at its level. Pass to `relaxSlopes` as `fixed`. */
export const onPad = (pads: readonly Pad[]) => (x: number, z: number) =>
  pads.some(({ footprint }) => footprintDistance(footprint, x, z) <= padMargin)

/** Holds the ground at or below `level` along a path, rising at `grade` beyond `halfWidth`. Keeps headroom under decks. */
export interface Ceiling { path: readonly Point[]; halfWidth: number; level: number; grade: number }

/** A stamp that reshapes the ground below it rather than adding to it. */
export type Terrace = (x: number, z: number, height: number) => number

/**
 * A raised shelf behind a straight retaining face, like ground held back by a dam. `foot` is the
 * middle of the face's foot, `normal` the unit direction into the shelf and `half` the face's half
 * length. Behind `step` the ground stands at `level`. In front of it the ground drops at `steep`
 * grade, under the face solid, which hides the cliff. Toward the face's ends that grade eases to
 * `sideGrade` over `taper`, so the ends are buried in walkable slopes and no bare cliff shows.
 */
export function shelf(foot: Point, normal: Point, half: number, level: number,
  { step = 3.5, steep = 8, taper = 6, sideGrade = 0.6 } = {}): Terrace {
  return (x, z, height) => {
    const dx = x - foot.x, dz = z - foot.z
    const behind = dx * normal.x + dz * normal.z
    const along = Math.abs(dx * normal.z - dz * normal.x)
    const ease = Math.min(1, Math.max(0, (half - along) / taper))
    const front = sideGrade + (steep - sideGrade) * ease
    const top = level - front * Math.max(0, step - behind) - sideGrade * Math.max(0, along - half)
    return Math.max(height, top)
  }
}

/** True on the strip a shelf's face covers, where `relaxSlopes` must leave the cliff alone. */
export function shelfFace(foot: Point, normal: Point, half: number, { step = 3.5, taper = 6 } = {}) {
  return (x: number, z: number) => {
    const dx = x - foot.x, dz = z - foot.z
    const behind = dx * normal.x + dz * normal.z
    const along = Math.abs(dx * normal.z - dz * normal.x)
    return along <= half - taper / 2 && behind > -1 && behind < step + 1.6
  }
}

export interface Landscape {
  base: Height
  /** Mounds, ridges and berms. */
  raise?: readonly Height[]
  /** Craters and trenches. */
  carve?: readonly Height[]
  ceilings?: readonly Ceiling[]
  terraces?: readonly Terrace[]
  /** Exact flats under fixtures, applied last. */
  pads?: readonly Pad[]
  floor?: number
}

export function landscape({ base, raise = [], carve = [], ceilings = [], terraces = [], pads = [], floor = -Infinity }: Landscape): Height {
  return (x, z) => {
    let height = base(x, z)
    for (const stamp of raise) height += stamp(x, z)
    for (const stamp of carve) height += stamp(x, z)
    for (const { path, halfWidth, level, grade } of ceilings) {
      height = Math.min(height, level + Math.max(0, distanceToPath(path, x, z) - halfWidth) * grade)
    }
    for (const terrace of terraces) height = terrace(x, z, height)
    height = Math.max(floor, height)
    for (const { footprint, height: level, blend } of pads) {
      const weight = 1 - smooth((footprintDistance(footprint, x, z) - padMargin) / blend)
      height += (level - height) * weight
    }
    return height
  }
}

/** tan(40°), the steepest ordinary ground. Faces above the 48.6° walkable limit are walls. */
export const groundGrade = 0.8391

export interface SlopeRelaxation {
  /** Rise over run, the tangent of the steepest allowed slope. */
  maxGrade: number
  /** Cells left steeper on purpose, such as wall-jump faces. */
  exempt?: (x: number, z: number) => boolean
  /** Cells held at their height, such as fixture pads. */
  fixed?: (x: number, z: number) => boolean
  iterations?: number
  floor?: number
}

/**
 * Cap the gradient between neighboring samples. Each pass moves a cell into the band its
 * neighbors allow, in one fixed order, so the result is reproducible.
 */
export function relaxSlopes(field: StageHeightfield, { maxGrade: rise, exempt, fixed, iterations = 64, floor = -Infinity }: SlopeRelaxation) {
  const { rows, cols, size, center } = field
  const dx = size.x / cols, dz = size.z / rows
  const heights = Float64Array.from(field.heights)
  const locked = new Uint8Array(heights.length)
  for (let col = 0; col <= cols; col++) {
    for (let row = 0; row <= rows; row++) {
      const x = center.x + (col / cols - 0.5) * size.x, z = center.z + (row / rows - 0.5) * size.z
      if (exempt?.(x, z) || fixed?.(x, z)) locked[row + col * (rows + 1)] = 1
    }
  }
  const neighbors = [[0, 1, dz], [0, -1, dz], [1, 0, dx], [-1, 0, dx],
    [1, 1, Math.sqrt(dx * dx + dz * dz)], [1, -1, Math.sqrt(dx * dx + dz * dz)],
    [-1, 1, Math.sqrt(dx * dx + dz * dz)], [-1, -1, Math.sqrt(dx * dx + dz * dz)]] as const
  for (let pass = 0; pass < iterations; pass++) {
    let moved = 0
    for (let col = 0; col <= cols; col++) {
      for (let row = 0; row <= rows; row++) {
        const index = row + col * (rows + 1)
        if (locked[index]) continue
        let low = -Infinity, high = Infinity
        for (const [dc, dr, distance] of neighbors) {
          const c = col + dc, r = row + dr
          if (c < 0 || r < 0 || c > cols || r > rows) continue
          const other = heights[r + c * (rows + 1)]
          low = Math.max(low, other - rise * distance)
          high = Math.min(high, other + rise * distance)
        }
        const current = heights[index]
        const next = low > high ? (low + high) / 2 : Math.min(high, Math.max(low, current))
        if (next !== current) {
          heights[index] = next
          moved++
        }
      }
    }
    if (!moved) break
  }
  for (let i = 0; i < heights.length; i++) field.heights[i] = Math.max(floor - center.y, heights[i])
  return field
}

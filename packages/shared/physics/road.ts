import { vec, type Vec3 } from '../movement/math'
import type { StageRoad, StageSweep } from './stage'

/** One cross-section: a centerline point and the across and up directions there. */
interface Section { origin: Vec3; right: Vec3; up: Vec3; blend: number }

const place = ({ origin: o, right: r, up: u }: Section, across: number, lift: number) =>
  vec(o.x + r.x * across + u.x * lift, o.y + r.y * across + u.y * lift, o.z + r.z * across + u.z * lift)

const smoothstep = (t: number) => t * t * (3 - 2 * t)

/**
 * A slab swept through sections. `across` holds normalized positions from -1 to 1. The top
 * rises by `lift` above `top`, and the underside sits at `bottom` along each section's up.
 * Faces are grouped for paint: the outer pair of strips are shoulders and the next pair stripes.
 */
function sectionMesh(sections: readonly Section[], across: readonly number[], halfWidth: number,
  top: number, bottom: number, lift: (x: number, blend: number) => number) {
  const columns = across.length
  const count = columns * sections.length
  const vertices = sections.flatMap(section => across.map(x => place(section, x * halfWidth, top + lift(x, section.blend))))
  vertices.push(...sections.flatMap(section => across.map(x => place(section, x * halfWidth, bottom))))

  const asphalt: number[] = [], stripes: number[] = [], shoulders: number[] = [], shell: number[] = []
  const quad = (faces: number[], a: number, b: number, c: number, d: number) => faces.push(a, b, c, b, d, c)
  for (let row = 0; row < sections.length - 1; row++) {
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

const centerBand = .06

function roadColumns(halfWidth: number) {
  const stripe = Math.min(.07 / halfWidth, .03)
  const positive = [centerBand, .29, .54, .76, .89 - stripe, .89 + stripe, 1]
  return [...positive.map(x => -x).reverse(), ...positive]
}

/** A paved crown: the shoulders rise by `edgeRise`, flattening where the road meets a landing. */
const crown = (edgeRise: number) => (x: number, blend: number) => {
  const rise = edgeRise * blend / (1 - centerBand ** 2)
  return rise * (x ** 2 - centerBand ** 2)
}

const localFrame = { right: vec(1), up: vec(0, 1) }

/** A straight road in its box's local frame: x across, y up, z along. */
export function roadMesh({ size, edgeRise, openEnd }: StageRoad) {
  const halfWidth = size.x / 2
  const halfLength = size.z / 2
  const edgeBlend = Math.min(4.5, size.z / 3)
  const stations = (side: number, open: boolean) => (open ? [0] : [0, 1 / 3, 2 / 3, 1]).map(t => ({
    ...localFrame, origin: vec(0, 0, side * (halfLength - edgeBlend * t)),
    blend: open ? 1 : smoothstep(t),
  }))
  const sections = [...stations(-1, openEnd === 'end'), ...stations(1, openEnd === 'start').reverse()]
  const top = size.y / 2
  return sectionMesh(sections, roadColumns(halfWidth), halfWidth, top, -top, crown(edgeRise))
}

// Pipe walls follow a circle, so the last strip is nearly vertical and a rider leaves the lip straight up.
const pipeColumns = [0.15, 0.4, 0.6, 0.75, 0.85, 0.92, 0.965, 0.99, 1]
const curve = (curl: number, x: number) => curl * (1 - Math.sqrt(Math.max(0, 1 - x * x)))

const sub = (a: Vec3, b: Vec3) => vec(a.x - b.x, a.y - b.y, a.z - b.z)
const normalized = (v: Vec3) => {
  const size = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
  return size > 1e-9 ? vec(v.x / size, v.y / size, v.z / size) : vec()
}
const cross = (a: Vec3, b: Vec3) => vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)

/**
 * Sections along a sweep's path. `bank` is superelevation: the deck's rise across per unit of
 * width, positive lifting the right edge. Square roots only, so every engine builds the same mesh.
 */
function sweepSections({ path, bank, openEnd, profile }: StageSweep, edgeBlend: number): Section[] {
  const distances = [0]
  for (let i = 1; i < path.length; i++) {
    const d = sub(path[i], path[i - 1])
    distances.push(distances[i - 1] + Math.sqrt(d.x * d.x + d.z * d.z))
  }
  const total = distances[distances.length - 1]
  const openStart = openEnd === 'start' || openEnd === 'both'
  const openFinish = openEnd === 'end' || openEnd === 'both'
  return path.map((origin, i) => {
    const ahead = path[Math.min(path.length - 1, i + 1)], behind = path[Math.max(0, i - 1)]
    const tangent = normalized(sub(ahead, behind))
    const level = normalized(vec(tangent.z, 0, -tangent.x))
    const raised = normalized(cross(tangent, level))
    const tilt = bank?.[i] ?? 0
    const right = normalized(vec(level.x + raised.x * tilt, level.y + raised.y * tilt, level.z + raised.z * tilt))
    const up = normalized(vec(raised.x - level.x * tilt, raised.y - level.y * tilt, raised.z - level.z * tilt))
    const fromStart = openStart || profile !== 'road' ? 1 : Math.min(1, distances[i] / edgeBlend)
    const fromEnd = openFinish || profile !== 'road' ? 1 : Math.min(1, (total - distances[i]) / edgeBlend)
    return { origin, right, up, blend: smoothstep(Math.min(fromStart, fromEnd)) }
  })
}

/** A curved deck, half-pipe or quarter-pipe in world space. The quarter-pipe curls on its right. */
export function sweepMesh(sweep: StageSweep) {
  const halfWidth = sweep.width / 2
  if (sweep.profile === 'road') {
    const sections = sweepSections(sweep, 4.5)
    return sectionMesh(sections, roadColumns(halfWidth), halfWidth, 0, -sweep.thickness,
      crown(sweep.curl ?? Math.min(.42, sweep.width * .035)))
  }
  const curl = sweep.curl ?? halfWidth
  const quarter = sweep.profile === 'quarterpipe'
  const across = quarter ? [-1, -0.5, 0, ...pipeColumns] : [...pipeColumns.map(x => -x).reverse(), ...pipeColumns]
  return sectionMesh(sweepSections(sweep, 0), across, halfWidth, 0, -sweep.thickness,
    x => quarter && x <= 0 ? 0 : curve(curl, Math.abs(x)))
}

import type { TargetDefinition } from '../../../shared/combat/practice-targets'
import { vec, type Vec3 } from '../../../shared/movement/math'
import { heightIndex, sampleHeightfield } from '../../../shared/physics/heightfield'
import {
  stageTemplate, type StageBox, type StageHeightfield, type StageHull, type StageSolid, type StageTone,
} from '../../../shared/physics/stage'
import {
  direction, railPath, traversalNetwork, type Cannon, type Gadget, type Rail, type RailKind,
} from '../../traversal/network'
import { block, curvedRoad, deck, halfpipe, heightfield, ramp, trestle } from '../architecture'
import type { ArenaMap, Seat } from '../arena'
import { distanceToPath, dunes, groundGrade, mound, yawBasis, type Point } from '../landforms'
import { terrainNavigation } from '../terrain-navigation'
import { paradisoLoot } from './loot'
import { deepNavigation } from './deep-navigation'
import type { RegionId } from './plan'

/**
 * The island is a heightfield with open cuts and banked approaches. Shared slabs and sweeps provide
 * the surfaces above the ravine and the roofs over Deep Line.
 */
/** Half the heightfield's side. The rim sits inside it; Cloudport's piers reach past it. */
const half = 204
const cell = 2
export const paradisoBounds = { x: 255, z: 255 }
/**
 * The grid sits this far off the round numbers, so authored points (spawns, pads, sites) never land exactly on a grid
 * vertex, where a ray straight down can slip between the heightfield's triangles.
 */
const shift = 0.37
/** Below the island's sheer sides. Nothing stands here; it only makes the rim a cliff. */
const beyond = -200
/** The island's underside, where the client cuts off the cliffs. */
export const paradisoUnderside = -60
/** Lost below this. */
export const paradisoFallDeath = -72
/** Half the width of a bridge across an open cavern. */
const bridgeHalf = 2.5
/** Roof slabs over rooms are this thick. */
const slab = 2

const p = (x: number, z: number): Point => ({ x, z })
const clamp = (value: number, low: number, high: number) => value < low ? low : value > high ? high : value
const smooth = (t: number) => {
  const c = clamp(t, 0, 1)
  return c * c * (3 - 2 * c)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const hypot2 = (x: number, z: number) => Math.sqrt(x * x + z * z)

function inside(outline: readonly Point[], { x, z }: Point) {
  let hit = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j]
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) hit = !hit
  }
  return hit
}
const loopOf = (outline: readonly Point[]) => [...outline, outline[0]]

/** Corner cutting, three passes: a polygon's corners become even curves. */
export function rounded(outline: readonly Point[], passes = 3): Point[] {
  let points = [...outline]
  for (let pass = 0; pass < passes; pass++) {
    points = points.flatMap((a, i) => {
      const b = points[(i + 1) % points.length]
      return [p(a.x * 0.75 + b.x * 0.25, a.z * 0.75 + b.z * 0.25), p(a.x * 0.25 + b.x * 0.75, a.z * 0.25 + b.z * 0.75)]
    })
  }
  return points
}

/**
 * A skatepark transition across `s` from 0 to 1: flat at 0, curling steeper toward the top, then rounding over a
 * `lip` back to flat at 1, so a pilot who dives down one side rides back up the next without striking an edge.
 */
export function transition(s: number, lip = 0.25) {
  const c = clamp(s, 0, 1), start = 1 - lip
  if (c < start) return c * c / start
  const over = c - start
  return start + 2 * over - over * over / lip
}

// --- The island's rim, clockwise from the northwest. ------------------------------------------------------------
export const islandRim: readonly Point[] = rounded([
  p(-153, -137), p(-78, -172), p(6, -192), p(76, -174), p(130, -132), p(159, -74), p(166, 10), p(172, 75),
  p(145, 139), p(105, 173), p(45, 184), p(-25, 190), p(-113, 167), p(-164, 127), p(-185, 49), p(-185, -52),
])
const rimLoop = [...islandRim, islandRim[0]]
/** Past the rim the ground rolls over a rounded lip this wide before it drops away. */
const rimLip = 4
/** The cliff skirt stands this far out from the rim, under the lip. */
const skirtOffset = 2.6

// --- Landforms. -------------------------------------------------------------------------------------------------
/** The ground falls from the Peak in the north to the south rim. */
const tilt = (z: number) => 4 - 0.03 * z
const swell = dunes(5101, 20, 4)
const ripple = dunes(5102, 7.4, 1)
const rolling = (x: number, z: number) => swell(x, z) + ripple(x, z)
const cityRise = mound(p(0, 0), 80, 12)

/** Launch Peak: a steep cone, wider to the south where the city climbs onto it, with a flat summit. */
export const peak = { x: 10, z: -150, height: 132, east: 52, south: 54, north: 37, summit: 140, summitRadius: 20 }
function peakHeight(x: number, z: number) {
  const dx = x - peak.x, dz = z - peak.z
  const rz = dz > 0 ? peak.south : peak.north
  const t = Math.sqrt(dx * dx / (peak.east * peak.east) + dz * dz / (rz * rz))
  return t >= 1 ? 0 : peak.height * smooth((1 - t) / 0.65)
}
/** The silo: a shaft from the summit down to its floor, inside the Peak. */
export const silo = { x: peak.x, z: peak.z, radius: 12, floor: 4 }
/** The hangar mouth: a slot cut into the Peak's south face, opening into the shaft as a ledge. */
const mouth = { x: 58, z: peak.z + 4, floor: 16 }

export const lake = { x: -75, z: 100, radius: 20, water: 0.3 }
const windmillHill = mound(p(-125, 105), 32, 14)
const bankCrests = [
  mound(p(-63, 14), 18, 5), mound(p(-40, 48), 17, 5), mound(p(58, -19), 18, 4), mound(p(66, 56), 15, 4),
]

export const colosseum = { x: 46, z: 104, floor: -8, inner: 17, wall: 32, rim: 4, rimOuter: 36, outer: 45 }
/** The bowl: a flat floor, banked walls curling up to the rim like a quarter-pipe, and a concave outer bank. */
function colosseumShape(x: number, z: number, height: number) {
  const r = hypot2(x - colosseum.x, z - colosseum.z)
  const { floor, inner, wall, rim, rimOuter, outer } = colosseum
  if (r >= outer) return height
  if (r < inner) return floor
  if (r < wall) {
    const t = (r - inner) / (wall - inner)
    return floor + (rim - floor) * t * t
  }
  if (r < rimOuter) return rim
  const t = (r - rimOuter) / (outer - rimOuter)
  return height + (rim - height) * (1 - t) * (1 - t)
}

/** The Ruins gorge, breaking out through the east rim. */
export const gorgePath: readonly Point[] = [p(74, 62), p(94, 82), p(107, 112), p(137, 128), p(164, 151)]
const gorge = { floor: -22, half: 7, wall: 32 }
/** The gorge: a halfpipe channel whose walls curl up to the ground on either side. */
function gorgeCut(x: number, z: number, height: number) {
  const reach = distanceToPath(gorgePath, x, z) - gorge.half
  if (reach >= gorge.wall) return height
  const floor = lerp(-9, gorge.floor, smooth((z - 62) / 40))
  if (height <= floor) return height
  return reach <= 0 ? floor : lerp(floor, height, transition(reach / gorge.wall, 0.35))
}
export const sunsetSpires = [
  { x: 107, z: 77, height: 97, width: 13, depth: 10, turn: 0.2 },
  { x: 85, z: 92, height: 60, width: 9, depth: 12, turn: 1.1 },
  { x: 124, z: 101, height: 81, width: 14, depth: 11, turn: 0.6 },
  { x: 97, z: 124, height: 74, width: 12, depth: 8, turn: 2.2 },
  { x: 126, z: 145, height: 118, width: 16, depth: 12, turn: 1.4 },
  { x: 151, z: 121, height: 68, width: 10, depth: 8, turn: 0.1 },
] as const
export const exchange = { x: -21, z: 7, width: 28, depth: 22, lower: 2, middle: 9, crossing: 16, roof: 24 }
export const plaza = vec(2, 12, 31)
export const spire = { x: -20, z: -30, base: 10, top: 91 }
export const garden = { x: -44, z: 31, top: 79, width: 44, depth: 38 }
export const skyIslands = [
  { id: 'windbreak', name: 'Windbreak', x: -223, z: -34, top: 51, width: 32, depth: 27, drop: 20,
    launch: p(-165, -49), landing: p(-112, -86), returnFrom: p(-217, -41) },
  { id: 'beacon', name: 'Beacon Island', x: 222, z: 65, top: 61, width: 34, depth: 29, drop: 27,
    launch: { x: 171, z: -4, y: 6 }, landing: p(114, 63), returnFrom: p(214, 69) },
  { id: 'sunset-isle', name: 'Sunset Isle', x: 67, z: 223, top: 47, width: 37, depth: 29, drop: 24,
    launch: p(56, 157), landing: p(79, 148), returnFrom: p(61, 215) },
] as const
export const centralSectionZ = 8

// Cross-sections from the Peak shoulder to the bowl. The floor widens out after the Avenue.
export const ravine = [
  { z: -101, x: 13, floor: 52, half: 6, west: 59, east: 60 },
  { z: -83, x: 12, floor: 32, half: 8, west: 46, east: 48 },
  { z: -62, x: 7, floor: 15, half: 9, west: 28, east: 30 },
  { z: -45, x: 3, floor: 7, half: 10, west: 22, east: 21 },
  { z: -23, x: 5, floor: 1, half: 10, west: 19, east: 17 },
  { z: 8, x: 11, floor: -3, half: 9, west: 16, east: 13 },
  { z: 31, x: 20, floor: -3, half: 10, west: 12, east: 13 },
  { z: 52, x: 29, floor: -5, half: 12, west: 10, east: 12 },
  { z: 75, x: 39, floor: -7, half: 15, west: 8, east: 9 },
  { z: 99, x: 46, floor: -8, half: 17, west: 4, east: 4 },
] as const

function ravineGround(x: number, z: number, height: number) {
  if (z < ravine[0].z || z > 112) return height
  const next = ravine.findIndex(section => section.z > z)
  const a = ravine[next < 0 ? ravine.length - 1 : next - 1], b = ravine[next < 0 ? ravine.length - 1 : next]
  const t = a === b ? 0 : (z - a.z) / (b.z - a.z)
  const center = lerp(a.x, b.x, t)
  const distance = Math.abs(x - center)
  const half = lerp(a.half, b.half, t)
  const floor = lerp(a.floor, b.floor, t)
  const bank = x < center ? lerp(a.west, b.west, t) : lerp(a.east, b.east, t)
  const roll = rolling(x, z)
  const slope = clamp((distance - half) / 25, 0, 1)
  const section = lerp(floor, bank, transition(slope, 0.3)) + roll * lerp(0.15, 0.8, slope)
  const blend = (1 - smooth((distance - half - 24) / 26)) * smooth((z + 101) / 14) * smooth((112 - z) / 17)
  return lerp(height, section, blend)
}

// --- Terraces: flat shelves whose edges curl down to the ground like quarterpipes. --------------------------------
interface Terrace {
  id: string
  level: number
  circle?: { x: number; z: number; r: number }
  outline?: readonly Point[]
  /** How far out the quarterpipe reaches. */
  width: number
  rough?: number
  /** Outline edges, by index from each point to the next, kept as sheer faces for wall-kicks. */
  walls?: readonly number[]
}
const highlandsOutline: readonly Point[] = [
  p(-135, -112), p(-105, -128), p(-70, -118), p(-58, -92), p(-62, -62), p(-85, -48), p(-118, -55), p(-142, -80),
]
const apronOutline: readonly Point[] = [p(88, -60), p(150, -60), p(154, 26), p(88, 26)]
const grottoShelf: readonly Point[] = [p(-134, 16), p(-78, 16), p(-78, 68), p(-134, 68)]
export const terraces: readonly Terrace[] = [
  // The south and west cliffs, round the waterfall, stay sheer for wall-kicks.
  { id: 'highlands', level: 36, outline: highlandsOutline, width: 26, rough: 0.5, walls: [5, 6, 7] },
  { id: 'apron', level: 6, outline: apronOutline, width: 12 },
  { id: 'grotto-shelf', level: 4, outline: grottoShelf, width: 10 },
  { id: 'summit', level: peak.summit, circle: { x: peak.x, z: peak.z, r: peak.summitRadius }, width: 10 },
]
/** A sheer face falls this much per unit out. */
const wallSteep = 3
const terraceEdges = new Map(terraces.map(terrace => {
  if (!terrace.outline) return [terrace, undefined] as const
  const loop = loopOf(terrace.outline)
  const segments = terrace.outline.map((_, i) => [loop[i], loop[i + 1]])
  return [terrace, {
    walls: segments.filter((_, i) => terrace.walls?.includes(i)),
    curves: segments.filter((_, i) => !terrace.walls?.includes(i)),
  }] as const
}))
const edgeDistance = (segments: readonly Point[][], x: number, z: number) =>
  segments.reduce((best, segment) => Math.min(best, distanceToPath(segment, x, z)), Infinity)

/** The ground with one terrace pressed into it: level inside, a quarterpipe or a sheer face out to the ground. */
function terraced(terrace: Terrace, x: number, z: number, height: number) {
  const level = terrace.level + (terrace.rough ?? 0) * rolling(x, z)
  const edges = terraceEdges.get(terrace)
  const within = terrace.circle
    ? hypot2(x - terrace.circle.x, z - terrace.circle.z) <= terrace.circle.r
    : inside(terrace.outline!, p(x, z))
  if (within) return level
  const curveDistance = terrace.circle ? hypot2(x - terrace.circle.x, z - terrace.circle.z) - terrace.circle.r
    : edgeDistance(edges!.curves, x, z)
  const curve = (s: number) => height < level
    ? lerp(height, level, transition(1 - s))
    : lerp(level, height, transition(s))
  let result = curveDistance < terrace.width ? curve(curveDistance / terrace.width) : height
  if (edges?.walls.length) {
    const d = edgeDistance(edges.walls, x, z)
    const wall = clamp(height, level - wallSteep * d, level + wallSteep * d)
    result = height < level ? Math.max(result, wall) : Math.min(result, wall)
  }
  return result
}

/** The ground before roads and the underground. */
function shaped(x: number, z: number) {
  if (!inside(islandRim, p(x, z))) {
    // Past the rim the ground rolls over a rounded lip, then drops away behind the cliff skirt.
    const out = distanceToPath(rimLoop, x, z)
    if (out >= rimLip) return beyond
    const edge = rimNearest(x, z)
    return ground(edge.x, edge.z) - lipDrop(out)
  }
  return ground(x, z)
}

/** The nearest point on the rim, a hair inside it. */
function rimNearest(x: number, z: number) {
  let best = { d: Infinity, x, z }
  for (let i = 0; i < rimLoop.length - 1; i++) {
    const a = rimLoop[i], b = rimLoop[i + 1]
    const dx = b.x - a.x, dz = b.z - a.z, span = dx * dx + dz * dz
    const t = span > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / span, 0, 1) : 0
    const cx = a.x + dx * t, cz = a.z + dz * t
    const d = hypot2(x - cx, z - cz)
    if (d < best.d) best = { d, x: cx, z: cz }
  }
  const pull = 0.4 / (best.d || 1)
  return p(best.x + (best.x - x) * pull, best.z + (best.z - z) * pull)
}

/** The ground inside the rim. */
function ground(x: number, z: number) {
  let height = tilt(z) + cityRise(x, z) + peakHeight(x, z) + windmillHill(x, z) + rolling(x, z)
  // Mirror Lake: a bowl under the water.
  const fromLake = hypot2(x - lake.x, z - lake.z)
  if (fromLake < lake.radius + 10) {
    const bowl = -3 + 4 * (fromLake / lake.radius) * (fromLake / lake.radius)
    height = fromLake < lake.radius ? bowl : lerp(1, height, smooth((fromLake - lake.radius) / 10))
  }
  for (const terrace of terraces) height = terraced(terrace, x, z, height)
  height = colosseumShape(x, z, height)
  height = ravineGround(x, z, height) + bankCrests.reduce((rise, crest) => rise + crest(x, z), 0)
  height = gorgeCut(x, z, height)
  // The silo's shaft.
  if (hypot2(x - silo.x, z - silo.z) < silo.radius) height = silo.floor
  for (const room of openRooms) {
    const distance = hypot2(Math.max(room.x0 - x, 0, x - room.x1), Math.max(room.z0 - z, 0, z - room.z1))
    if (distance < 24) height = lerp(room.roof, height, smooth(distance / 24))
  }
  return height
}

// --- Roads, graded into the ground. -----------------------------------------------------------------------------
interface RoadSpec {
  id: string
  points: readonly Point[]
  half: number
  grade?: number
  window?: number
  bank?: number
  levels?: readonly number[]
}
interface RoadSample { x: number; z: number; y: number; tx: number; tz: number; bank: number }
export interface Road { id: string; half: number; shoulder: number; samples: readonly RoadSample[] }

function gradeRoad(spec: RoadSpec, ground: (x: number, z: number) => number): Road {
  const authored = spec.points.map(({ x, z }, i) => vec(x, spec.levels?.[i] ?? 0, z))
  const points = railPath(authored, { spacing: 2 })
  const at = (i: number) => clamp(i, 0, points.length - 1)
  let heights = points.map(({ x, y, z }) => spec.levels ? y : ground(x, z))
  if (!spec.levels) {
    const window = spec.window ?? 4
    heights = heights.map((_, i) => {
      let sum = 0
      for (let k = -window; k <= window; k++) sum += heights[at(i + k)]
      return sum / (window * 2 + 1)
    })
    const grade = spec.grade ?? 0.35
    for (let i = 1; i < points.length; i++) {
      const run = hypot2(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
      heights[i] = clamp(heights[i], heights[i - 1] - grade * run, heights[i - 1] + grade * run)
    }
  }
  const tangents = points.map((_, i) => {
    const a = points[at(i - 1)], b = points[at(i + 1)]
    const dx = b.x - a.x, dz = b.z - a.z, size = hypot2(dx, dz) || 1
    return { tx: dx / size, tz: dz / size }
  })
  const samples = points.map(({ x, z }, i): RoadSample => {
    const before = tangents[at(i - 2)], after = tangents[at(i + 2)]
    const turn = (before.tx * after.tz - before.tz * after.tx) / 8
    return { x, z, y: heights[i], ...tangents[i], bank: clamp(-turn * (spec.bank ?? 0), -0.16, 0.16) }
  })
  return { id: spec.id, half: spec.half, shoulder: 10, samples }
}

/** A bucketed index of road segments, so each ground sample checks only the roads near it. */
function roadIndex(roads: readonly Road[]) {
  const size = 16
  const buckets = new Map<number, { road: Road; i: number }[]>()
  const key = (bx: number, bz: number) => bx * 4096 + bz
  for (const road of roads) {
    const n = road.samples.length
    for (let i = 0; i < n - 1; i++) {
      const a = road.samples[i], b = road.samples[i + 1]
      const reach = road.half + road.shoulder + 2
      for (let bx = Math.floor((Math.min(a.x, b.x) - reach) / size); bx <= Math.floor((Math.max(a.x, b.x) + reach) / size); bx++) {
        for (let bz = Math.floor((Math.min(a.z, b.z) - reach) / size); bz <= Math.floor((Math.max(a.z, b.z) + reach) / size); bz++) {
          const k = key(bx, bz)
          let list = buckets.get(k)
          if (!list) buckets.set(k, list = [])
          list.push({ road, i })
        }
      }
    }
  }
  /** The nearest road at (x, z): its height there, including bank, and how far out from its edge the point lies. */
  return (x: number, z: number) => {
    const list = buckets.get(key(Math.floor(x / size), Math.floor(z / size)))
    if (!list) return undefined
    let best: { distance: number; y: number; road: Road } | undefined
    for (const { road, i } of list) {
      const a = road.samples[i], b = road.samples[i + 1]
      const dx = b.x - a.x, dz = b.z - a.z, span = dx * dx + dz * dz
      const t = span > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / span, 0, 1) : 0
      const cx = a.x + dx * t, cz = a.z + dz * t
      const distance = hypot2(x - cx, z - cz)
      if (distance > road.half + road.shoulder || (best && distance >= best.distance)) continue
      const tx = lerp(a.tx, b.tx, t), tz = lerp(a.tz, b.tz, t)
      const lateral = clamp(tx * (z - cz) - tz * (x - cx), -road.half, road.half)
      best = { distance, y: lerp(a.y, b.y, t) + lerp(a.bank, b.bank, t) * lateral, road }
    }
    return best
  }
}

const roadSpecs: readonly RoadSpec[] = [
  { id: 'highlands-ridge', half: 5, grade: 0.43, window: 2, bank: 6, points: [
    p(-99, -91), p(-78, -83), p(-63, -70), p(-48, -58), p(-34, -53),
  ] },
  { id: 'bloom-roof', half: 5, grade: 0.55, window: 2, bank: 5, levels: [6, 9, 13, 18], points: [
    p(-82, 45), p(-71, 25), p(-56, 6), p(-47, -19),
  ] },
  { id: 'bloom-concourse', half: 5, grade: 0.4, window: 2, bank: 6, levels: [6, 11, 5, -3], points: [
    p(-73, 62), p(-48, 55), p(-23, 46), p(-6, 40),
  ] },
  { id: 'east-bank', half: 7, grade: 0.45, window: 2, bank: 6, levels: [20, 16, 12, 8, 6], points: [
    p(39, -54), p(37, -28), p(38, 8), p(67, 3), p(94, -4),
  ] },
  { id: 'runway', points: [p(92, -4), p(150, -4)], half: 6 },
  { id: 'bowl-west-exit', half: 7, bank: 6, levels: [-8, -7, 0, 7], points: [
    p(33, 104), p(24, 103), p(11, 95), p(-8, 78),
  ] },
  { id: 'south-rim', half: 5.5, bank: 7, points: [
    p(-132, 104), p(-110, 135), p(-72, 149), p(-27, 159), p(21, 164), p(56, 157), p(87, 142), p(91, 120),
  ] },
  { id: 'west-rim', half: 5, bank: 6, points: [
    p(-130, -78), p(-153, -63), p(-165, -49), p(-169, -13), p(-169, 26), p(-150, 54), p(-136, 82),
  ] },
]

// --- The underground. -------------------------------------------------------------------------------------------
interface Room {
  kind: 'room'; id: string; x0: number; x1: number; z0: number; z1: number; floor: number; roof: number; region: RegionId
  /**
   * An open cavern: no floor, only a chasm that drops out through the island's underside. Pilots cross on the tunnel
   * decks that narrow to bridges as they jut in, narrow walkways between them and pads under its sites. Nothing else
   * stands in it: the space is for flying.
   */
  open?: boolean
}
interface Tunnel { kind: 'tunnel'; id: string; path: readonly Vec3[]; half: number; height: number; region: RegionId; trough?: boolean }
type Void = Room | Tunnel

export const deepRooms: readonly Room[] = [
  { kind: 'room', open: true, id: 'pumpworks', x0: -105, x1: -57, z0: -62, z1: -22, floor: -24, roof: 12, region: 'underground' },
  // The Rift: the north loop's tunnel opened into a chasm, so the Pumpworks and the Switchyard read as one cave.
  { kind: 'room', open: true, id: 'rift', x0: -57, x1: -43, z0: -65, z1: -44, floor: -25, roof: 15, region: 'underground' },
  { kind: 'room', open: true, id: 'switchyard', x0: -50, x1: 5, z0: -101, z1: -62, floor: -25, roof: 19, region: 'underground' },
  { kind: 'room', open: true, id: 'machine-hall', x0: 53, x1: 112, z0: -67, z1: -28, floor: -22, roof: 9, region: 'underground' },
  { kind: 'room', open: true, id: 'cistern', x0: -58, x1: -10, z0: 60, z1: 110, floor: -27, roof: 5, region: 'underground' },
  { kind: 'room', open: true, id: 'vault', x0: 52, x1: 81, z0: 55, z1: 78, floor: -23, roof: 5, region: 'underground' },
]
export const rooms: readonly Room[] = [
  { kind: 'room', id: 'concourse', x0: -13, x1: 12, z0: 20, z1: 43, floor: -3, roof: plaza.y, region: 'underground' },
  { kind: 'room', open: true, id: 'grotto', x0: -132, x1: -80, z0: 16, z1: 66, floor: -18, roof: 4, region: 'underground' },
  // Its east end runs past the rim: the window onto the island's underside.
  { kind: 'room', id: 'cloudport-station', x0: 98, x1: 176, z0: -22, z1: 4, floor: -10, roof: 6, region: 'cloudport' },
  ...deepRooms,
]
const openRooms = rooms.filter(room => room.open)
/** The open cavern whose footprint holds (x, z) at least `margin` in from its sides. */
const openRoomAt = (x: number, z: number, margin = 0) => openRooms.find(room =>
  x > room.x0 + margin && x < room.x1 - margin && z > room.z0 + margin && z < room.z1 - margin)
const tunnel = (id: string, region: RegionId, halfWidth: number, height: number, ...path: Vec3[]): Tunnel =>
  ({ kind: 'tunnel', id, region, path, half: halfWidth, height })
export const tunnels: readonly Tunnel[] = [
  tunnel('deep-east', 'underground', 8, 11, vec(100, -10, -8), vec(72, -8, -2), vec(48, -6, 8), vec(33, -4, 13), vec(22, -3, 17)),
  tunnel('deep-west', 'underground', 8, 11, vec(-9, -3, 33), vec(-31, -6, 30), vec(-57, -11, 30), vec(-86, -18, 38)),
  tunnel('pump-branch', 'underground', 8, 10, vec(-103, -18, 29), vec(-103, -18, 17), vec(-113, -21, -3), vec(-96, -24, -20), vec(-89, -24, -31)),
  tunnel('north-loop', 'underground', 8, 11, vec(-66, -24, -48), vec(-52, -24, -49), vec(-46, -25, -66), vec(-38, -25, -77)),
  tunnel('crosscut', 'underground', 8, 11, vec(-4, -25, -83), vec(9, -25, -83), vec(30, -24, -70), vec(46, -22, -63), vec(58, -22, -59)),
  tunnel('station-branch', 'underground', 8, 10, vec(91, -22, -41), vec(105, -22, -43), vec(127, -16, -38), vec(146, -10, -24), vec(147, -10, -15)),
  tunnel('grotto-cistern', 'underground', 8, 11, vec(-94, -18, 53), vec(-75, -19, 53), vec(-64, -23, 59), vec(-51, -27, 65), vec(-47, -27, 75)),
  tunnel('south-loop', 'underground', 8, 12, vec(-20, -27, 81), vec(-8, -27, 83), vec(15, -26, 84), vec(35, -24, 68), vec(56, -23, 66)),
  tunnel('vault-ramp', 'underground', 8, 10, vec(57, -23, 57), vec(50, -23, 48), vec(40, -16, 36), vec(26, -10, 30), vec(15, -3, 31), vec(7, -3, 31)),
  tunnel('gorge-door', 'underground', 8, 11, vec(75, -23, 68), vec(83, -23, 72), vec(92, -18, 82), vec(98, -21.2, 92)),
  tunnel('north-portal', 'underground', 8, 10, vec(-20, -25, -70), vec(-20, -25, -58), vec(-19, -18, -42), vec(-13, -9, -33), vec(0, -1, -24), vec(4, -1.2, -17)),
  tunnel('hangar-mouth', 'peak', 7, 16, vec(mouth.x, mouth.floor, mouth.z), vec(32, mouth.floor, peak.z + 3), vec(12, mouth.floor, peak.z + 1)),
  { ...tunnel('flume', 'highlands', 4.5, 8,
    vec(-100, 35, -66), vec(-103, 31, -46), vec(-112, 24, -20), vec(-126, 17, 4), vec(-140, 12, 30), vec(-141, 8, 56),
    vec(-124, 4.5, 80), vec(-104, 2.5, 94), vec(-90, 0.8, 100)), trough: true },
]
const voids: readonly Void[] = [...rooms, ...tunnels]
/** Walks across the rooms, from one tunnel mouth to the next. In an open cavern each flat one is a narrow bridge. */
const roomWalks: readonly (readonly Vec3[])[] = [
  [vec(-103, -18, 29), vec(-102, -18, 41), vec(-99, -18, 52), vec(-94, -18, 53)],
  [vec(-89, -24, -31), vec(-87, -24, -43), vec(-77, -24, -43), vec(-66, -24, -48)],
  [vec(-38, -25, -77), vec(-26, -25, -82), vec(-16, -25, -82), vec(-4, -25, -83)],
  [vec(58, -22, -59), vec(69, -22, -49), vec(73, -22, -41), vec(91, -22, -41)],
  [vec(100, -10, -8), vec(126, -10, -9), vec(147, -10, -15)],
  [vec(135, -10, -16), vec(102, 6, -16), vec(101, 6, -18)],
  [vec(-120, -18, 29), vec(-120, 4, 65), vec(-119, 4, 69)],
  [vec(-120, -18, 29), vec(-111, -18, 34), vec(-102, -18, 41), vec(-86, -18, 38)],
  [vec(-47, -27, 75), vec(-40, -27, 78), vec(-31, -27, 79), vec(-20, -27, 81)],
  [vec(56, -23, 66), vec(64, -23, 64), vec(70, -23, 65), vec(75, -23, 68)],
  [vec(57, -23, 55), vec(56, -23, 66)],
  [vec(-9, -3, 33), vec(2, -3, 33), vec(13, -3, 31), vec(20, -3, 22), vec(22, -3, 17)],
  [vec(4, -1.2, -17), vec(7, -1, -11), vec(10, -3, 1)],
  [vec(-20, -25, -70), vec(-20, -25, -76), vec(-20, -25, -82)],
]
const undergroundWalkways = [...tunnels.filter(shape => shape.region === 'underground').map(shape => shape.path), ...roomWalks]
const voidBounds = new Map<Void, Pick<Room, 'x0' | 'x1' | 'z0' | 'z1'>>(voids.map(shape => {
  if (shape.kind === 'room') return [shape, shape] as const
  const { half, path } = shape
  return [shape, {
    x0: Math.min(...path.map(point => point.x)) - half, x1: Math.max(...path.map(point => point.x)) + half,
    z0: Math.min(...path.map(point => point.z)) - half, z1: Math.max(...path.map(point => point.z)) + half,
  }] as const
}))

/** Holes in room roofs: circles, and rectangles where stairs come up. */
const openings = {
  circles: [
    { id: 'concourse-well', x: -6, z: 27, r: 4.5 },
    { id: 'grotto-sinkhole', x: -100, z: 50, r: 7 },
    // Skylights: holes in the cavern roofs to dive through, most over a walkway or a pillar, some over the drop.
    { id: 'pumpworks-skylight', x: -82, z: -42, r: 6.5 },
    { id: 'pumpworks-shaft', x: -97, z: -54, r: 5.5 },
    { id: 'switchyard-skylight', x: -20, z: -84, r: 6.5 },
    { id: 'switchyard-shaft', x: -31, z: -95, r: 6 },
    { id: 'machine-skylight', x: 70, z: -46, r: 6.5 },
    { id: 'machine-shaft', x: 87, z: -60, r: 5.5 },
    { id: 'cistern-skylight', x: -36, z: 80, r: 6.5 },
    { id: 'cistern-shaft', x: -51, z: 93, r: 5.5 },
    { id: 'vault-skylight', x: 65, z: 66, r: 6 },
    { id: 'rift-skylight', x: -50, z: -55, r: 6 },
    { id: 'machine-east-skylight', x: 104, z: -36, r: 5.5 },
    { id: 'cistern-east-skylight', x: -19, z: 103, r: 5.5 },
  ],
  boxes: [
    { id: 'plaza-drop', x0: 5, x1: 12, z0: 33, z1: 39 },
    { id: 'grotto-mouth', x0: -126, x1: -113, z0: 27, z1: 65 },
    { id: 'station-stair', x0: 102, x1: 136, z0: -21, z1: -12 },
  ],
}
const opened = (x: number, z: number) =>
  openings.circles.some(hole => (x - hole.x) ** 2 + (z - hole.z) ** 2 < hole.r * hole.r)
  || openings.boxes.some(box => x > box.x0 && x < box.x1 && z > box.z0 && z < box.z1)

/** Floor height under a void at (x, z), how far outside its footprint the point lies, and where along it. */
function voidAt(shape: Void, x: number, z: number) {
  if (shape.kind === 'room') {
    const ox = Math.max(shape.x0 - x, 0, x - shape.x1), oz = Math.max(shape.z0 - z, 0, z - shape.z1)
    return { floor: shape.floor, outside: hypot2(ox, oz) }
  }
  const { path } = shape
  let best = { distance: Infinity, floor: path[0].y }
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1]
    const dx = b.x - a.x, dz = b.z - a.z, span = dx * dx + dz * dz
    const t = span > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / span, 0, 1) : 0
    const distance = hypot2(a.x + dx * t - x, a.z + dz * t - z)
    if (distance < best.distance) best = { distance, floor: a.y + (b.y - a.y) * t }
  }
  return { floor: best.floor, outside: Math.max(0, best.distance - shape.half) }
}
/**
 * The carved ground under the voids, a little below each floor so floor decks sit on it. Infinity where none. With
 * `above`, only voids whose carving stays above that height count: a tunnel's roof stops under a void stacked over it.
 */
function underCut(x: number, z: number, except?: Void, above = -Infinity) {
  let height = Infinity
  for (const shape of voids) {
    if (shape === except) continue
    const { x0, x1, z0, z1 } = voidBounds.get(shape)!
    if (x < x0 || x > x1 || z < z0 || z > z1) continue
    const { floor, outside } = voidAt(shape, x, z)
    const cut = shape.kind === 'room' && shape.open ? beyond : floor - 1.2
    if (outside <= 0 && cut > above) height = Math.min(height, cut)
  }
  return height
}

// --- The cliff skirt. -------------------------------------------------------------------------------------------
/** The rim, sampled about every 4 units, with the outward direction at each point. */
const rimPoints = (() => {
  const points: Point[] = []
  for (let i = 0; i < islandRim.length; i++) {
    const a = islandRim[i], b = islandRim[(i + 1) % islandRim.length]
    points.push(a, p((a.x + b.x) / 2, (a.z + b.z) / 2))
  }
  const n = points.length
  return points.map((point, i) => {
    const before = points[(i - 1 + n) % n], after = points[(i + 1) % n]
    const dx = after.x - before.x, dz = after.z - before.z, size = hypot2(dx, dz) || 1
    // Clockwise on the map (north is -z): heading east along the north rim, outward is -z.
    return { ...point, out: p(dz / size, -dx / size) }
  })
})()
/** Across the rim band, from inside the rim out to the skirt's edge. The ground rolls over the lip past 0. */
const bandAcross = [-4, -3, -2, -1.2, -0.5, 0, 0.6, 1.2, 1.8, 2.4]
/** How far the ground has fallen `out` units past the rim, over the lip. */
export const lipDrop = (out: number) => 9 * (out / rimLip) ** 2

/**
 * The island's sides: a band of convex wall pieces standing just outside the rim, under the lip, tapering in toward
 * the underside like the bottom of a floating island. Pilots can wall-kick off them. Each piece's top tucks under the
 * band's outer edge. Over the station's window the skirt stops below the station floor.
 */
function rimSkirt(band: readonly Vec3[][]): StageHull[] {
  const station = { x0: 150, x1: 190, z0: -22, z1: 4, floor: -10 }
  const taper = 0.32, thick = 1.5
  const n = rimPoints.length
  const ring = rimPoints.map(({ x: px, z: pz, out }, i) => {
    let top = band[i][band[i].length - 1].y - 0.05
    const x = px + out.x * skirtOffset, z = pz + out.z * skirtOffset
    if (x > station.x0 && x < station.x1 && z > station.z0 && z < station.z1) top = Math.min(top, station.floor - 1.4)
    const drop = top - paradisoUnderside
    return { x, z, top, out, reach: drop * taper }
  })
  return ring.map((a, i) => {
    const b = ring[(i + 1) % n]
    const corner = (c: typeof a, y: number, inset: number) => {
      const t = (c.top - y) / Math.max(1, c.top - paradisoUnderside)
      const pull = c.reach * t + inset
      return vec(c.x - c.out.x * pull, y, c.z - c.out.z * pull)
    }
    const vertices = [
      corner(a, a.top, 0), corner(b, b.top, 0), corner(b, paradisoUnderside, 0), corner(a, paradisoUnderside, 0),
      corner(a, a.top, thick), corner(b, b.top, thick), corner(b, paradisoUnderside, thick), corner(a, paradisoUnderside, thick),
    ]
    const quads = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]]
    return { vertices, faces: facingOut(vertices, quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]])), tone: 'cliff' }
  })
}

/** How far a shallow tunnel's cut curls up to the ground on either side. */
const trenchWall = 7
/**
 * The carved ground at (x, z) over open ground `open`. A tunnel too shallow for a roof runs as an open trench, and
 * its sides curl up like a halfpipe instead of stepping straight down; elsewhere the carving is the plain `underCut`.
 */
function carved(x: number, z: number, open: number) {
  let height = Math.min(open, underCut(x, z))
  for (const shape of tunnels) {
    const { x0, x1, z0, z1 } = voidBounds.get(shape)!
    if (x < x0 - trenchWall || x > x1 + trenchWall || z < z0 - trenchWall || z > z1 + trenchWall) continue
    const { floor, outside } = voidAt(shape, x, z)
    if (outside <= 0 || outside >= trenchWall) continue
    // Deep enough for a roof: no trench. Blend out over 4 units of depth so nothing steps where the roof begins.
    const shallow = clamp((shape.height + 5.5 - (open - floor)) / 4, 0, 1)
    if (shallow <= 0) continue
    // From the floor deck's top, so the deck meets the wall without a step.
    const wall = lerp(floor, open, transition(outside / trenchWall, 0.3))
    height = Math.min(height, lerp(open, wall, shallow))
  }
  return height
}

// --- Small builders. --------------------------------------------------------------------------------------------
/** A slab between two points along its top centerline, at any pitch, in any tone. */
const beam = (from: Vec3, to: Vec3, width: number, thickness: number, tone: StageTone): StageBox =>
  ({ ...ramp(from, to, width, thickness), tone })
/** Eroded bands share their outline at the joins. The upper ring is flat and supports landing. */
function rockBands(x: number, z: number, width: number, depth: number, turn: number,
  layers: readonly { y: number; scale: number; drift: number }[], tones: readonly StageTone[]) {
  const outline = [1, 0.8, 0.93, 0.86, 0.97, 0.79, 0.9, 0.86]
  const n = outline.length
  const rings = layers.map(({ y, scale, drift }) => outline.map((radius, i) => {
    const { cos, sin } = yawBasis(turn + i * Math.PI * 2 / n)
    return vec(x + drift + cos * width * scale * radius / 2, y, z + drift * 0.4 + sin * depth * scale * radius / 2)
  }))
  return rings.slice(1).map((upper, layer): StageHull => {
    const faces: number[] = []
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n
      faces.push(i, n + i, n + next, i, n + next, next)
    }
    for (let i = 1; i < n - 1; i++) faces.push(0, i, i + 1, n, n + i + 1, n + i)
    return { vertices: [...rings[layer], ...upper], faces, tone: tones[layer] }
  })
}
/** Winds each triangle of a convex hull so it faces away from the hull's middle. */
function facingOut(vertices: readonly Vec3[], triangles: readonly (readonly number[])[]) {
  const middle = vertices.reduce((sum, { x, y, z }) => vec(sum.x + x / vertices.length, sum.y + y / vertices.length, sum.z + z / vertices.length), vec())
  return triangles.flatMap(([a, b, c]) => {
    const p0 = vertices[a], p1 = vertices[b], p2 = vertices[c]
    const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z, vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const out = nx * (p0.x - middle.x) + ny * (p0.y - middle.y) + nz * (p0.z - middle.z)
    return out >= 0 ? [a, b, c] : [a, c, b]
  })
}

/** Strips across a tunnel roof: few enough to stay cheap, narrow enough that each follows the ground above it. */
const fillLanes = 4
/**
 * One strip of a tunnel roof: ceiling corners 0-3 and the ground above them 4-7, corner `k + 4` over corner `k`, going
 * round the strip. Its top takes the diagonal the convex hull takes, so the drawn and the solid roof agree.
 */
function fill(vertices: readonly Vec3[]): StageHull {
  const upper = vertices[4].y + vertices[6].y >= vertices[5].y + vertices[7].y
  const triangles = [
    [0, 1, 2], [0, 2, 3], ...upper ? [[4, 5, 6], [4, 6, 7]] : [[4, 5, 7], [5, 6, 7]],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ]
  return { vertices, faces: facingOut(vertices, triangles), tone: 'terrain' }
}
/**
 * The height of the convex top over a quad of corner heights `c` (going round, 0 and 3 at one end), at `u` along and
 * `v` across: the higher of its two triangulations.
 */
function hullTop(c: readonly number[], u: number, v: number) {
  const first = v >= u ? c[0] + v * (c[1] - c[0]) + u * (c[2] - c[1]) : c[0] + u * (c[3] - c[0]) + v * (c[2] - c[3])
  const second = u + v <= 1 ? c[0] + v * (c[1] - c[0]) + u * (c[3] - c[0]) : c[2] + (1 - u) * (c[1] - c[2]) + (1 - v) * (c[3] - c[2])
  return Math.max(first, second)
}
// --- Rounded pieces: the toybox shapes. ---------------------------------------------------------------------------
/** Hulls whose sides the client shades smooth. Their flat caps carry their own vertices, so they stay crisp. */
const roundedHulls = new WeakSet<StageSolid>()

/** Rounded to the same precision as the yaw table, so the server and every client build identical solids. */
const turnOf = (angle: number) => ({ cos: Math.round(Math.cos(angle) * 1e9) / 1e9, sin: Math.round(Math.sin(angle) * 1e9) / 1e9 })
const circle = (x: number, z: number, r: number, sides = 16, turn = 0) =>
  Array.from({ length: sides }, (_, i) => {
    const { cos, sin } = turnOf(turn + i / sides * Math.PI * 2)
    return p(x + cos * r, z + sin * r)
  })
const oval = (x: number, z: number, rx: number, rz: number, sides = 24) =>
  circle(0, 0, 1, sides).map(point => p(x + point.x * rx, z + point.z * rz))
/** A rectangle with round corners, `steps` points to each corner. */
function roundedRect(x: number, z: number, width: number, depth: number, corner: number, steps = 4): Point[] {
  const c = Math.min(corner, width / 2, depth / 2), hx = width / 2 - c, hz = depth / 2 - c
  return [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sz], quarter) =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const { cos, sin } = turnOf((quarter + i / steps) * Math.PI / 2)
      return p(x + sx * hx + Math.abs(cos) * sx * c, z + sz * hz + Math.abs(sin) * sz * c)
    }))
}

/**
 * A solid lofted through horizontal rings from the bottom up, each with the same number of points. Collision takes
 * its convex hull, so the rings should stay convex.
 */
function loft(rings: readonly { outline: readonly Point[]; y: number }[], tone: StageTone): StageHull {
  const n = rings[0].outline.length
  const vertices = rings.flatMap(({ outline, y }) => outline.map(({ x, z }) => vec(x, y, z)))
  const triangles: number[][] = []
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const a = r * n + i, b = r * n + (i + 1) % n
      triangles.push([a, a + n, b + n], [a, b + n, b])
    }
  }
  for (const { outline, y } of [rings[0], rings[rings.length - 1]]) {
    const start = vertices.length
    vertices.push(...outline.map(({ x, z }) => vec(x, y, z)))
    for (let i = 1; i < n - 1; i++) triangles.push([start, start + i, start + i + 1])
  }
  const hull: StageHull = { vertices, faces: facingOut(vertices, triangles), tone }
  roundedHulls.add(hull)
  return hull
}
/** A round column from `y0` to `y1`, tapering from radius `r0` to `r1`. */
const column = (x: number, z: number, y0: number, y1: number, r0: number, r1: number, tone: StageTone, sides = 16) =>
  loft([{ outline: circle(x, z, r0, sides), y: y0 }, { outline: circle(x, z, r1, sides), y: y1 }], tone)
/** A wheel-shaped solid: a round prism about a level axis along x or z, `width` thick. */
function drum(center: Vec3, radius: number, width: number, axis: 'x' | 'z', tone: StageTone, sides = 16): StageHull {
  const vertices = [-1, 1].flatMap(side => Array.from({ length: sides }, (_, i) => {
    const { cos, sin } = turnOf(i / sides * Math.PI * 2)
    const along = side * width / 2
    return axis === 'x' ? vec(center.x + along, center.y + sin * radius, center.z + cos * radius)
      : vec(center.x + cos * radius, center.y + sin * radius, center.z + along)
  }))
  const triangles: number[][] = []
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides
    triangles.push([i, next, sides + next], [i, sides + next, sides + i])
  }
  for (let i = 1; i < sides - 1; i++) triangles.push([0, i, i + 1], [sides, sides + i, sides + i + 1])
  const hull: StageHull = { vertices, faces: facingOut(vertices, triangles), tone }
  roundedHulls.add(hull)
  return hull
}
/** A level ellipsoid, `length` along x before `yaw`, lofted through horizontal rings. */
function ellipsoid(center: Vec3, length: number, radius: number, tone: StageTone, yaw = 0): StageHull {
  const { cos, sin } = turnOf(yaw)
  return loft([-0.94, -0.7, -0.35, 0, 0.35, 0.7, 0.94].map(t => {
    const k = Math.sqrt(1 - t * t)
    return {
      y: center.y + t * radius,
      outline: oval(0, 0, length / 2 * k, radius * k, 16).map(({ x, z }) => p(center.x + x * cos - z * sin, center.z + x * sin + z * cos)),
    }
  }), tone)
}
/** A flat-topped pad whose underside bevels in: a toy platform. */
const pad = (outline: (inset: number) => Point[], top: number, thickness: number, tone: StageTone) =>
  loft([{ outline: outline(0.7), y: top - thickness }, { outline: outline(0), y: top - thickness * 0.45 }, { outline: outline(0), y: top }], tone)
const disc = (x: number, z: number, top: number, r: number, tone: StageTone = 'deck', thickness = 1.2) =>
  pad(inset => circle(x, z, r - inset, 20), top, thickness, tone)
/**
 * A floating island's underside: rounded earth tapering from `outline` at `top` to a blunt tip `drop` below, its
 * profile bulging so it reads as a clod of ground rather than a wedge.
 */
function underside(outline: (scale: number) => Point[], top: number, drop: number): StageHull {
  const lean = p(drop * 0.06, drop * 0.04)
  return loft([[1, 0.15], [0.7, 0.5], [0.35, 0.8], [0.12, 0.95], [0, 1]].map(([depth, scale]) => ({
    y: top - drop * depth,
    outline: outline(scale).map(({ x, z }) => p(x + lean.x * depth, z + lean.z * depth)),
  })), 'cliff')
}
/**
 * A hangar's barrel roof, curving across x from eaves at `eave` up `rise` to its crown, `width` across and `depth`
 * along z, its flat underside 1.4 below the eaves.
 */
function barrel(x: number, z: number, width: number, depth: number, eave: number, rise: number, tone: StageTone): StageHull {
  const s = width / 2, radius = (s * s + rise * rise) / (2 * rise), steps = 12
  const arc = Array.from({ length: steps + 1 }, (_, k) => {
    const across = -s + 2 * s * k / steps
    return { across, y: eave + Math.sqrt(radius * radius - across * across) - (radius - rise) }
  })
  const vertices: Vec3[] = []
  const triangles: number[][] = []
  // The curved top: shared between neighbors, so it shades smooth.
  for (const side of [-1, 1]) vertices.push(...arc.map(({ across, y }) => vec(x + across, y, z + side * depth / 2)))
  for (let k = 0; k < steps; k++) triangles.push([k, k + 1, steps + 1 + k], [k + 1, steps + 2 + k, steps + 1 + k])
  // The gable ends, the fascias and the underside, each with its own vertices.
  for (const side of [-1, 1]) {
    const start = vertices.length
    vertices.push(...arc.map(({ across, y }) => vec(x + across, y, z + side * depth / 2)),
      vec(x + s, eave - 1.4, z + side * depth / 2), vec(x - s, eave - 1.4, z + side * depth / 2))
    for (let k = 0; k <= steps; k++) triangles.push([start + steps + 2, start + k, start + (k + 1) % (steps + 2)])
  }
  const corner = (across: number, y: number, side: number) => {
    vertices.push(vec(x + across, y, z + side * depth / 2))
    return vertices.length - 1
  }
  for (const across of [-s, s]) {
    const a = corner(across, eave, -1), b = corner(across, eave, 1), c = corner(across, eave - 1.4, 1), d = corner(across, eave - 1.4, -1)
    triangles.push([a, b, c], [a, c, d])
  }
  const a = corner(-s, eave - 1.4, -1), b = corner(s, eave - 1.4, -1), c = corner(s, eave - 1.4, 1), d = corner(-s, eave - 1.4, 1)
  triangles.push([a, b, c], [a, c, d])
  const hull: StageHull = { vertices, faces: facingOut(vertices, triangles), tone }
  roundedHulls.add(hull)
  return hull
}

const cannon = (id: string, position: Vec3, target: Vec3, flight: number): Cannon => ({ kind: 'cannon', id, position, radius: 3, target, flight })
/** A turbine: a boost ring with a nacelle, mounted on something, its axis the way it throws. */
const turbine = (id: string, position: Vec3, axis: Vec3, speed: number, radius = 4): Gadget =>
  ({ kind: 'ring', id, position, axis: direction(axis.x, axis.y, axis.z), radius, speed, kick: 4 })
const boost = (id: string, position: Vec3, heading: Point, speed = 40): Gadget =>
  ({ kind: 'boost', id, position, direction: direction(heading.x, 0, heading.z), radius: 3.2, speed, kick: 4 })

/** Everything the island builds: the map, plus what the client draws beyond the collision solids. */
export interface ParadisoBuild {
  map: ArenaMap
  /** The region each authored solid belongs to, for the client's colors. The terrain is absent. */
  cityStyles: ReadonlyMap<StageSolid, 'tower' | 'crown' | 'cat' | 'bolt'>
  regionOf: ReadonlyMap<StageSolid, RegionId>
  /** The ground a pilot stands on: the heightfield, with roofs and tunnel fills read at the ground above them. */
  surface: StageHeightfield
  /** Room roofs and tunnel fills: solids whose tops are part of the ground, shaded with it. */
  groundCover: ReadonlySet<StageSolid>
  /** The ground rolled over the rim's lip, rows along the rim and columns out across it, drawn over the stepped edge. */
  rimBand: readonly (readonly Vec3[])[]
  /** The graded roads, sampled every 2 units. */
  roads: readonly Road[]
  /** True on a road's paved width, for the client's paint. */
  onRoad(x: number, z: number): boolean
  /** Still water: Mirror Lake, and the Flume's channel. */
  water: { lake: typeof lake; flume: readonly Vec3[] }
  /** Rounded solids, whose curved sides the client shades smooth. */
  smooth: { has(solid: StageSolid): boolean }
  /** Sourced scenery models, placed over the collision that stands for them. */
  dressingCollisions: ReadonlyMap<Dressing, readonly StageSolid[]>
  dressing: readonly Dressing[]
  /** Solids a model draws in place of: the dressed client skips them, graybox still draws them. */
  dressed: { has(solid: StageSolid): boolean }
}

/**
 * A scenery model standing on the island: dressing only, over simple authored collision. The client fits the model's
 * bounds to `size` (x across, y up, z deep, in the model's own frame, before `yaw`); an axis left out scales with the
 * mean of the others. Models face +z at no yaw.
 */
export interface Dressing {
  model: string
  /** Where the middle of the model's base stands. */
  at: Vec3
  yaw: number
  size: { x?: number; y?: number; z?: number }
  /** Drawn unlit, as if it glows. */
  glow?: boolean
}

function build(): ParadisoBuild {
  // --- Roads, then the ground they shape. ----------------------------------------------------------------------
  const roads = roadSpecs.map(spec => gradeRoad(spec, shaped))
  const nearestRoad = roadIndex(roads)
  const open = (x: number, z: number) => {
    const height = shaped(x, z)
    if (height <= beyond) return height
    const road = nearestRoad(x, z)
    if (!road) return height
    if (road.distance <= road.road.half) return road.y
    return lerp(road.y, height, smooth((road.distance - road.road.half) / road.road.shoulder))
  }
  const exchangeGrade = (x: number, z: number) => {
    const dx = Math.max(-37 - x, 0, x + 7)
    const dz = Math.max(Math.abs(z - exchange.z) - 7, 0)
    return 4 + 0.78 * hypot2(dx, dz)
  }
  /** The open ground, kept low round the Exchange so its levels stay open. */
  const natural = (x: number, z: number) => {
    const height = open(x, z)
    return x > -59 && x < -3 && Math.abs(z - exchange.z) < 26 ? Math.min(height, exchangeGrade(x, z)) : height
  }

  // --- Ramps whose foot lands on the ground: from, to (each the middle of the slab's top edge), width, thickness. --
  const westFace = exchange.x - exchange.width / 2 + 1, eastFace = exchange.x + exchange.width / 2 - 1
  const landings = {
    exchangeWest: [vec(-51, 7, 6), vec(westFace, exchange.middle, 6), 9, 1.25],
    exchangeRoof: [vec(-47, 18, -19), vec(westFace, exchange.roof, -1), 10, 1.25],
    exchangeBloom: [vec(westFace, exchange.crossing, 12.5), vec(-56, 13, 15), 7, 1.2],
    exchangeEast: [vec(eastFace, exchange.crossing, 8), vec(39, 12, 8), 11, 1.4],
    exchangeLow: [vec(0, exchange.middle, 14), vec(7, 4, 19), 6, 1.2],
    plazaWest: [vec(-11, plaza.y, 40), vec(-25, 9, 45), 8, 1.2],
    concourse: [vec(7, rooms[0].floor, 40), vec(13, 2, 53), 7, 1.2],
    avenueDown: [vec(55, 12, 47), vec(82, 0, 36), 10, 1.25],
    hangarWest: [vec(73, 8, 8), vec(93, 13, 14), 10, 1.25],
    hangarEast: [vec(121, 13, 14), vec(146, 6, 12), 8, 1.25],
    hangarService: [vec(109, 6, -29), vec(118.5, 16, -40), 9, 1.3],
  } satisfies Record<string, [Vec3, Vec3, number, number]>
  /**
   * The ground rises to meet each ramp's foot and shoulders up along its sides while the slab runs low, so a pilot
   * rolls onto a ramp, or slides off one, with no lip, and no slab edge stands proud of the grass.
   */
  const feet = Object.values(landings).flatMap(([a, b, width]) => {
    const [foot, head] = Math.abs(a.y - natural(a.x, a.z)) <= Math.abs(b.y - natural(b.x, b.z)) ? [a, b] : [b, a]
    if (Math.abs(foot.y - natural(foot.x, foot.z)) > 2.5) return []
    const run = hypot2(head.x - foot.x, head.z - foot.z)
    return [{ foot, head, run, ux: (head.x - foot.x) / run, uz: (head.z - foot.z) / run, half: width / 2 }]
  })
  const landed = (x: number, z: number, height: number) => {
    for (const { foot, head, run, ux, uz, half } of feet) {
      const along = (x - foot.x) * ux + (z - foot.z) * uz
      if (along < -8 || along > run) continue
      const across = Math.abs((x - foot.x) * uz - (z - foot.z) * ux)
      if (across > half + 6) continue
      const top = lerp(foot.y, head.y, clamp(along / run, 0, 1)) - 0.05
      if (height >= top) continue
      const reach = (across <= half ? 1 : 1 - smooth((across - half) / 6)) * (along >= 0 ? 1 : 1 - smooth(-along / 8))
      height = lerp(height, top, reach * (1 - smooth((top - height - 0.5) / 3)))
    }
    return height
  }

  const cols = Math.round(half * 2 / cell)
  const columnX = (col: number) => (col / cols - 0.5) * half * 2 + shift
  const rowZ = (row: number) => (row / cols - 0.5) * half * 2 + shift
  const opens = new Float64Array((cols + 1) * (cols + 1))
  const grounds = new Float64Array((cols + 1) * (cols + 1))
  for (let col = 0; col <= cols; col++) {
    for (let row = 0; row <= cols; row++) {
      const x = columnX(col), z = rowZ(row), index = row + col * (cols + 1)
      opens[index] = natural(x, z)
      if (opens[index] > beyond) opens[index] = landed(x, z, opens[index])
      grounds[index] = opens[index] <= beyond ? beyond : carved(x, z, opens[index])
      // Grade the ground under the deck, leaving the independently authored
      // tunnel roofs along the south wall at their original height.
      const edge = Math.max(Math.abs(x - exchange.x) - exchange.width / 2,
        Math.abs(z - exchange.z) - exchange.depth / 2)
      if (edge < 5 && z < exchange.z + exchange.depth / 2 + 1) {
        const grade = exchange.lower - .3 + 1.1 * Math.max(0, edge - 1.7)
        grounds[index] = Math.min(grounds[index], grade)
      }
    }
  }
  const field: StageHeightfield = heightfield(vec(shift, 0, shift), { x: half * 2, z: half * 2 }, cell, (x, z) =>
    grounds[Math.round(((z - shift) / (half * 2) + 0.5) * cols) + Math.round(((x - shift) / (half * 2) + 0.5) * cols) * (cols + 1)])
  const openField: StageHeightfield = { ...field, heights: Float32Array.from(opens) }
  const openAt = (x: number, z: number) => sampleHeightfield(openField, x, z) ?? beyond

  const solids: StageSolid[] = [field]
  const regionOf = new Map<StageSolid, RegionId>()
  const groundCover = new Set<StageSolid>()
  const add = (region: RegionId, ...parts: StageSolid[]) => {
    for (const part of parts) {
      solids.push(part)
      regionOf.set(part, region)
    }
  }
  const dressing: Dressing[] = []
  const dressed = new Set<StageSolid>()
  const dressingCollisions = new Map<Dressing, readonly StageSolid[]>()
  /** A scenery model over `under`: collision whose look the model replaces. */
  const dress = (model: string, at: Vec3, size: Dressing['size'], yaw = 0, ...under: StageSolid[]) => {
    const item = { model, at, yaw, size }
    dressing.push(item)
    dressingCollisions.set(item, under)
    for (const solid of under) dressed.add(solid)
  }

  // --- Room roofs: cells over a room merge into slabs at the room's roof. --------------------------------------
  const roofed = new Uint8Array(cols * cols)
  for (const [index, room] of rooms.entries()) {
    const mark = index + 1
    for (let row = 0; row < cols; row++) {
      for (let col = 0; col < cols; col++) {
        const x0 = columnX(col), x1 = columnX(col + 1), z0 = rowZ(row), z1 = rowZ(row + 1)
        const touches = x1 > room.x0 && x0 < room.x1 && z1 > room.z0 && z0 < room.z1
        const x = (x0 + x1) / 2, z = (z0 + z1) / 2
        if (touches && inside(islandRim, p(x, z)) && !opened(x, z)) roofed[row * cols + col] = mark
      }
    }
    const used = new Uint8Array(roofed.length)
    const free = (row: number, col: number) => roofed[row * cols + col] === mark && !used[row * cols + col]
    for (let row = 0; row < cols; row++) {
      for (let col = 0; col < cols; col++) {
        if (!free(row, col)) continue
        let end = col
        while (end + 1 < cols && free(row, end + 1)) end++
        let last = row
        const runFits = (r: number) => {
          for (let c = col; c <= end; c++) if (!free(r, c)) return false
          return true
        }
        while (last + 1 < cols && runFits(last + 1)) last++
        for (let r = row; r <= last; r++) for (let c = col; c <= end; c++) used[r * cols + c] = 1
        const x0 = columnX(col), x1 = columnX(end + 1), z0 = rowZ(row), z1 = rowZ(last + 1)
        const roof = block((x0 + x1) / 2, room.roof - slab / 2, (z0 + z1) / 2, x1 - x0, slab, z1 - z0, 'deck')
        add(room.region, roof)
        groundCover.add(roof)
      }
    }
  }

  // --- Tunnel roofs: convex fills from the ceiling to the ground above, wherever the tunnel runs deep. Where a
  // tunnel opens into a room, its last fill reaches a little inside as the doorway's header.
  const coveredTunnel: { shape: Tunnel; a: Vec3; b: Vec3 }[] = []
  for (const shape of tunnels) {
    const centerline = railPath(shape.path, { spacing: 4 })
    const width = shape.half + 2.5
    const topAt = (x: number, z: number, ceiling: number) => Math.min(openAt(x, z), underCut(x, z, shape, ceiling))
    const deepEnough = ({ x, y, z }: Vec3) => topAt(x, z, y + shape.height) >= y + shape.height + 1.5
    for (let i = 0; i < centerline.length - 1; i++) {
      const a = centerline[i], b = centerline[i + 1]
      if (!deepEnough(a) || !deepEnough(b)) continue
      // Inside an open cavern the tunnel is only a ledge: no roof hangs over it, past a short header at the mouth.
      if (shape.region === 'underground' && openRoomAt(a.x, a.z, 3) && openRoomAt(b.x, b.z, 3)) continue
      const dx = b.x - a.x, dz = b.z - a.z, size = hypot2(dx, dz) || 1
      // Overlap the next fill a little along the tunnel so no seam opens on a bend.
      const ux = dx / size, uz = dz / size, nx = -uz, nz = ux
      const a0 = vec(a.x - ux * 0.8, a.y + shape.height, a.z - uz * 0.8), b0 = vec(b.x + ux * 0.8, b.y + shape.height, b.z + uz * 0.8)
      for (let lane = 0; lane < fillLanes; lane++) {
        const near = -width + 2 * width * lane / fillLanes, far = -width + 2 * width * (lane + 1) / fillLanes
        const corners = ([[a0, near], [a0, far], [b0, far], [b0, near]] as const).map(([end, across]) =>
          vec(end.x + nx * across, end.y, end.z + nz * across))
        // A hair under the ground at each corner, then lowered until no part of the top pokes through a dip between them.
        let tops = corners.map(({ x, y, z }) => Math.max(y + 0.3, topAt(x, z, y) - 0.15))
        let poke = 0
        for (let i = 0; i <= 4; i++) {
          for (let j = 0; j <= 4; j++) {
            const u = i / 4, v = j / 4
            const x = lerp(lerp(corners[0].x, corners[1].x, v), lerp(corners[3].x, corners[2].x, v), u)
            const z = lerp(lerp(corners[0].z, corners[1].z, v), lerp(corners[3].z, corners[2].z, v), u)
            poke = Math.max(poke, hullTop(tops, u, v) - (topAt(x, z, a0.y) - 0.08))
          }
        }
        tops = tops.map((top, k) => Math.max(corners[k].y + 0.3, top - poke))
        const cover = fill([...corners, ...corners.map(({ x, z }, k) => vec(x, tops[k], z))])
        add(shape.region, cover)
        groundCover.add(cover)
      }
      coveredTunnel.push({ shape, a, b })
    }
  }

  // --- The surface a pilot stands on: roofs and fills read at the open ground. ---------------------------------
  const covered = (x: number, z: number) => {
    const col = clamp(Math.floor(((x - shift) / (half * 2) + 0.5) * cols), 0, cols - 1)
    const row = clamp(Math.floor(((z - shift) / (half * 2) + 0.5) * cols), 0, cols - 1)
    if (roofed[row * cols + col]) return rooms[roofed[row * cols + col] - 1].roof
    return coveredTunnel.some(({ shape, a, b }) => {
      const dx = b.x - a.x, dz = b.z - a.z, span = dx * dx + dz * dz
      const t = span > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / span, 0, 1) : 0
      return hypot2(a.x + dx * t - x, a.z + dz * t - z) < shape.half + 2.5
    })
  }
  const navigationField: StageHeightfield = { ...field, heights: Float32Array.from(field.heights) }
  for (let col = 0; col <= cols; col++) {
    for (let row = 0; row <= cols; row++) {
      const cover = covered(columnX(col), rowZ(row))
      if (cover) navigationField.heights[heightIndex(field, row, col)] = typeof cover === 'number' ? cover : opens[row + col * (cols + 1)]
    }
  }
  const surfaceAt = (x: number, z: number) => sampleHeightfield(navigationField, x, z) ?? beyond
  // The rim band: the ground rolled smoothly over the lip, for the client to draw in place of the heightfield's
  // stepped edge, and the skirt under it.
  const rimBand = rimPoints.map(({ x, z, out }) => {
    const edge = surfaceAt(x - out.x * 0.4, z - out.z * 0.4)
    return bandAcross.map(across => {
      const px = x + out.x * across, pz = z + out.z * across
      return vec(px, across <= 0 ? surfaceAt(px, pz) : edge - lipDrop(across), pz)
    })
  })
  solids.push(...rimSkirt(rimBand))
  const at = (x: number, z: number, lift = 0) => vec(x, surfaceAt(x, z) + lift, z)
  /** The lowest ground under a round footprint, so anything standing on a slope meets the ground all round. */
  const footing = (x: number, z: number, r: number) => {
    let low = surfaceAt(x, z)
    for (let i = 0; i < 12; i++) {
      const { cos, sin } = turnOf(i / 12 * Math.PI * 2)
      for (const k of [0.5, 1]) low = Math.min(low, surfaceAt(x + cos * r * k, z + sin * r * k))
    }
    return low
  }
  /** The lowest ground under a rectangle `wx` by `wz`. */
  const rectFooting = (x: number, z: number, wx: number, wz: number) => {
    let low = Infinity
    for (const sx of [-0.5, -0.25, 0, 0.25, 0.5]) for (const sz of [-0.5, -0.25, 0, 0.25, 0.5]) low = Math.min(low, surfaceAt(x + sx * wx, z + sz * wz))
    return low
  }
  /** A box standing on the ground at (x, z), `height` tall. */
  const standing = (x: number, z: number, width: number, height: number, depth: number, tone: StageTone = 'facade', base = surfaceAt(x, z)) =>
    block(x, base + height / 2, z, width, height, depth, tone)
  const cityStyles = new Map<StageSolid, 'tower' | 'crown' | 'cat' | 'bolt'>()
  const cityPart = (part: StageBox, style: 'tower' | 'crown' | 'cat' | 'bolt' = 'tower') => {
    cityStyles.set(part, style)
    add('sunburst', part)
  }
  // Each storey specifies its ceiling, use, and optional setbacks from the lot.
  // Keep the centre clear on through routes.
  type Storey = [top: number, use: 'solid' | 'arcade' | 'hall' | 'loft', inset?: number, shift?: number, postInset?: number]
  const tower = (x: number, z: number, width: number, depth: number,
    roof: 'tower' | 'crown' | 'cat' | 'bolt', ...levels: Storey[]) => {
    let base = rectFooting(x, z, width, depth) - 1
    levels.forEach(([top, use, inset = 0, shift = 0, postInset = 0], i) => {
      const w = width - inset, d = depth - inset, cx = x + shift
      const h = top - base - 1, side = i % 2 ? -1 : 1
      cityPart(deck(cx, top, z, w, d, 1, i % 2 ? 'oxide' : 'deck'), i === levels.length - 1 ? roof : 'tower')
      const wall = (dx: number, dz: number, sx: number, sz: number, height = h, tone: StageTone = 'facade') =>
        cityPart(block(cx + dx, base + height / 2, z + dz, sx, height, sz, tone))
      if (h > 0 && use === 'solid') {
        wall(0, 0, w, d)
      } else if (h > 0 && use === 'arcade') {
        for (const sign of [-1, 1]) {
          const px = sign * (w / 2 - 1)
          wall(px - sign * postInset, sign * side * (d / 2 - 1), 2, 2, h, 'steel')
          wall(px, -sign * side * (d / 2 - 2.5), 2, 5)
        }
      } else if (h > 0) {
        // A wide central passage with recessed side rooms. The loft trades
        // one wall for a balcony reached by running up the inside west wall.
        for (const sign of [-1, 1]) {
          const wing = (w - 7) / 2
          for (const end of [-1, 1]) wall(sign * (3.5 + wing / 2), end * (d / 2 - .5), wing, 1)
          if (use === 'hall' || sign < 0) wall(sign * (w / 2 - .5), 0, 1, d - 2)
        }
        if (use === 'loft') {
          const px = cx - w / 2 + 3.5
          cityPart(deck(px, base + 4, z - d / 2 + 3.5, 4.5, 4, .65))
          add('sunburst', beam(vec(px, base, z + d / 2 - 2), vec(px, base + 4, z - d / 2 + 5.5), 4.5, .6, 'ramp'))
        } else {
          wall(side * (w / 2 - 3), 0, 4, 1.5, 2.6)
        }
      }
      base = top
    })
  }
  /** Steel posts under an elevated rail, about every `spacing` units, from the ground up to just below the rail. */
  const railPosts = (path: readonly Vec3[], spacing: number, skip: (point: Vec3) => boolean = () => false) => {
    const posts: StageBox[] = []
    let travelled = 0, next = spacing / 2
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i]
      const span = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + (b.z - a.z) ** 2)
      while (span > 0 && next <= travelled + span) {
        const t = (next - travelled) / span
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t
        const ground = surfaceAt(x, z), top = y - 0.45
        if (top - ground > 2 && ground > beyond + 1 && !skip(vec(x, y, z)) && !nearestRoad(x, z)) {
          posts.push(block(x, (top + ground - 1) / 2, z, 1.4, top - ground + 1, 1.4, 'steel'))
        }
        next += spacing
      }
      travelled += span
    }
    return posts
  }
  const rails: Rail[] = []
  const addRail = (kind: RailKind, id: string, points: readonly Vec3[], { spacing = 2 } = {}) => {
    const rail: Rail = { id, kind, path: railPath(points, { spacing }) }
    rails.push(rail)
    return rail
  }
  const gadgets: Gadget[] = []

  // --- Underground floors, the Concourse, the Grotto, the station, the Deep Line. -------------------------------
  for (const room of rooms) {
    if (room.open) continue
    // A room's floor stops at the rim, so a window opens onto the sky.
    const x1 = room.id === 'cloudport-station' ? 161 : room.x1
    add(room.region, deck((room.x0 + x1) / 2, room.floor, (room.z0 + room.z1) / 2, x1 - room.x0, room.z1 - room.z0, 1.2, 'floor'))
  }
  /**
   * Tunnel decks, cut into runs. Where a tunnel reaches into an open cavern its deck narrows to a bridge's width, so
   * the cavern stays a chasm crossed on narrow spans rather than a wide floor.
   */
  const decks: { path: Vec3[]; half: number; region: RegionId }[] = []
  for (const shape of tunnels) {
    if (shape.trough) continue
    const centerline = railPath(shape.path, { spacing: 2 })
    const narrow = centerline.map(point => shape.region === 'underground' && Boolean(openRoomAt(point.x, point.z, 1)))
    // A stub of a few points takes its neighbors' width, so no run is too short to stand on.
    for (let start = 0; start < narrow.length;) {
      let end = start
      while (end + 1 < narrow.length && narrow[end + 1] === narrow[start]) end++
      if (end - start < 3 && (start > 0 || end < narrow.length - 1)) narrow.fill(!narrow[start], start, end + 1)
      start = end + 1
    }
    let run: Vec3[] = []
    const close = (thin: boolean) => {
      if (run.length > 1) decks.push({ path: run, half: thin ? bridgeHalf : shape.half - 0.5, region: shape.region })
    }
    for (const [index, point] of centerline.entries()) {
      if (index > 0 && narrow[index] !== narrow[index - 1]) {
        close(narrow[index - 1])
        run = [run[run.length - 1]]
      }
      run.push(point)
    }
    close(narrow[narrow.length - 1])
  }
  for (const deck of decks) {
    add(deck.region, curvedRoad(deck.path, deck.half * 2, { thickness: 1.2, openEnd: 'both', spacing: 3, tone: 'floor' }))
  }
  const [, grotto, station] = rooms
  // The east face of the Concourse is open for the length of the plaza. Its west ramp joins the Bloom cut.
  add('underground',
    block(2, 3.5, 38, 2, 13, 2, 'wall'),
    block(-10, 3.5, 38, 2, 13, 2, 'wall'),
    beam(...landings.concourse, 'ramp'),
  )
  add('underground', beam(vec(-120, grotto.floor, 29), vec(-120, 4, 65), 9, 1.2, 'ramp'))
  add('cloudport',
    standing(124, 0, 36, 1.4, 5, 'deck', station.floor),
    beam(vec(135, station.floor, -16), vec(102, station.roof, -16), 7, 1.2, 'ramp'),
  )
  // Bridges: each flat walk across an open cavern is a narrow deck over the drop.
  const bridges = roomWalks.filter(walk => walk.every(point => point.y === walk[0].y) && walk.some(point => openRoomAt(point.x, point.z)))
  for (const walk of bridges) {
    add('underground', curvedRoad(walk, bridgeHalf * 2, { thickness: 1.2, openEnd: 'both', spacing: 3, tone: 'floor' }))
  }
  /** Open caverns' floor is gone: the abyss below them opens through the island's underside. */
  const abyss = paradisoUnderside - 2
  // A glowing crystal in each cavern, deep in the chasm under the crossings: light from below, nothing in the way.
  // The big one is in the Grotto.
  for (const { x, z, floor, size, r } of [
    { x: -110, z: 46, floor: grotto.floor, size: 22, r: 4.5 }, { x: -72, z: -34, floor: -24, size: 13, r: 3 },
    { x: -8, z: -95, floor: -25, size: 14, r: 3 }, { x: 91, z: -59, floor: -22, size: 13, r: 3 },
    { x: -16, z: 97, floor: -27, size: 14, r: 3 },
  ]) {
    const top = floor - 10 - size * 0.8
    const rock = column(x, z, abyss, top, r * 1.3, r, 'cliff', 10)
    const shard = column(x, z, top, top + size * 0.8, r * 1.2, r * 0.5, 'deck', 8)
    add('underground', rock, shard)
    dressed.add(shard)
    dressing.push({ model: 'crystal', at: vec(x, top - 0.5, z), yaw: x, size: { y: size }, glow: true })
  }
  addRail('subway', 'deep-line', [
    vec(144, -8.4, -9), vec(122, -8.4, -9), vec(100, -8.4, -8), vec(72, -6.4, -2), vec(48, -4.4, 8),
    vec(33, -2.4, 13), vec(22, -1.4, 17), vec(14, -1.4, 27), vec(-9, -1.4, 33),
    vec(-31, -4.4, 30), vec(-57, -9.4, 30), vec(-86, -16.4, 38), vec(-102, -16.4, 40),
  ], { spacing: 2.5 })

  // --- Launch Peak: the silo, the hangar mouth, the summit and the coaster. ------------------------------------
  // The hangar mouth's floor runs into the shaft as a ledge, and a ramp climbs to it from the slope outside.
  add('peak',
    beam(vec(66, surfaceAt(66, mouth.z), mouth.z), vec(mouth.x - 1, mouth.floor, mouth.z), 10, 1.3, 'ramp'),
  )
  gadgets.push(
    { kind: 'stream', id: 'silo-exhaust', from: vec(silo.x, silo.floor + 0.5, silo.z), to: vec(silo.x, peak.summit + 24, silo.z), radius: 9, speed: 34, grip: 3.2 },
    { kind: 'stream', id: 'silo-plume', from: vec(silo.x, peak.summit + 17, silo.z + 1), to: vec(-39, 84, 12), radius: 10, speed: 34, grip: 2.6 },
  )
  const coaster = [p(-2, -134), p(-9, -123), p(-11, -107), p(-12, -86), p(-15, -63)]
    .map(({ x, z }) => at(x, z, 1.25))
  const coasterRail = addRail('stunt', 'peak-coaster', coaster)
  add('peak', ...railPosts(coasterRail.path, 10))

  /** A round pier from the ground up to `top`, under a bridge or a deck. */
  const pier = (x: number, z: number, top: number, radius = 1.8, tone: StageTone = 'wall') =>
    column(x, z, footing(x, z, radius * 1.2) - 1, top, radius * 1.2, radius, tone, 12)
  /** Piers under a slab running from `from` to `to` along its top, wherever the drop beneath is worth one. */
  const piersUnder = (from: Vec3, to: Vec3, thickness: number, at: readonly number[], offset: Point = p(0, 0)) =>
    at.flatMap(t => {
      const x = lerp(from.x, to.x, t) + offset.x, z = lerp(from.z, to.z, t) + offset.z
      const top = lerp(from.y, to.y, t) - thickness
      return top - surfaceAt(x, z) > 3 ? [pier(x, z, top + 0.2)] : []
    })

  // Open ravine between the bridge and Exchange.
  const northBridge = [vec(-40, 23, -54), vec(38, 21, -54)] as const
  add('sunburst',
    beam(...northBridge, 12, 1.6, 'deck'),
    ...piersUnder(...northBridge, 1.6, [0.37, 0.79]),
  )
  tower(-25, -42, 18, 12, 'crown', [27, 'solid'], [38, 'hall'], [49, 'arcade'])
  tower(19, -42, 16, 12, 'tower', [23, 'arcade'], [33, 'hall'])
  const windUp = curvedRoad([vec(36, 21, -48), vec(36, 23.5, -41), vec(33, 26.5, -34), vec(26, 29.5, -30.5), vec(19, 32, -31.5),
    vec(17.5, 33, -36.4)], 7, { thickness: 1.2, tone: 'ramp', openEnd: 'both', bank: [0, 0.06, 0.1, 0.1, 0.06, 0] })
  add('sunburst', windUp, ...trestle(windUp, 8, surfaceAt, { minimum: 2 }))

  // Meridian Spire: a red-and-white lattice mast over a plain column, the Sunburst fan turning at its top. Nothing
  // floats round it: the Garden is reached by the silo's plume or the plaza cannon.
  const mastBase = footing(spire.x, spire.z, 5.5) - 1
  const mast = column(spire.x, spire.z, mastBase, spire.top, 3.2, 2.2, 'wall')
  add('sunburst', mast)
  dress('mast', vec(spire.x, mastBase, spire.z), { x: 11, y: spire.top + 4 - mastBase, z: 11 }, 0, mast)
  dressing.push({ model: 'sunburst', at: vec(spire.x, spire.top - 11, spire.z + 3.5), yaw: 0, size: { y: 24 }, glow: true })

  // Exchange floors open east-west at both bridge level and the level below. The long sides supply
  // wall-kick faces, with balcony landings and a roof slope for approaches from Bloom.
  const { x, z, width, depth, lower, middle, crossing, roof } = exchange
  // Fit the walls between slabs so each exterior face has a single owner.
  const levels = [lower, middle, crossing, roof]
  const thickness = 1.25
  for (const side of [z - depth / 2 + 1, z + depth / 2 - 1]) {
    for (let i = 1; i < levels.length; i++) {
      const base = levels[i - 1], height = levels[i] - thickness - base
      cityPart(block(x, base + height / 2, side, width, height, 2, 'facade'))
    }
  }
  add('sunburst',
    ...levels.map(y => deck(x, y, z, width, depth, thickness)),
    deck(-2.75, middle, 11, 8.5, 12, 1.2),
    beam(...landings.exchangeWest, 'ramp'),
    deck(-8, lower, 21.5, 12, 7, 1.1),
    deck(-16, 6, 25, 10, 8, 1.1),
    beam(...landings.exchangeRoof, 'ramp'),
    beam(...landings.exchangeBloom, 'ramp'),
    beam(...landings.exchangeEast, 'deck'),
    beam(...landings.exchangeLow, 'ramp'),
    beam(vec(-15, 6, 27), vec(-11, plaza.y, 34), 6, 1.2, 'ramp'),
    beam(...landings.plazaWest, 'ramp'),
  )
  // Two climbing runs flank the open valley to Launch Peak. The diagonal
  // return over the valley crosses well above the downhill flight line.
  // Set the Switchyard arcade posts back from the North Portal below.
  tower(-30, -77, 23, 22, 'bolt', [20, 'arcade', 0, 0, 5], [30, 'loft'], [41, 'solid', 3], [52, 'hall', 3], [63, 'arcade', 6], [74, 'solid', 9])
  tower(-37, -106, 18, 17, 'tower', [18, 'solid'], [29, 'hall'], [40, 'solid', 6, 3])
  tower(21, -79, 24, 22, 'tower', [18, 'arcade'], [29, 'loft'], [40, 'arcade'], [51, 'arcade', 3, 1])
  tower(44, -99, 21, 21, 'cat', [19, 'arcade'], [30, 'solid', 4], [41, 'solid', 4], [52, 'arcade', 4], [63, 'loft', 4], [74, 'solid', 5], [85, 'hall', 5])
  tower(52, -69, 16, 16, 'tower', [21, 'arcade'], [32, 'solid', 5, 2])
  add('sunburst',
    beam(vec(-26, 22.6, -60), vec(-26, 20, -66), 9, 1, 'ramp'),
    beam(vec(19, 33, -48), vec(19, 40, -69.5), 9, 1, 'ramp'),
    beam(vec(-25, 49, -46.5), vec(-25, 52, -67.5), 8, 1, 'deck'),
    beam(vec(-20, 52, -77), vec(10.5, 51, -79), 9, 1, 'deck'),
    beam(vec(27, 51, -85), vec(38, 52, -93), 8, 1, 'ramp'),
    beam(vec(-34, 41, -86.5), vec(-34, 40, -99), 7, 1, 'deck'),
    beam(vec(52, surfaceAt(52, -40) - 0.3, -40), vec(52, 21, -61), 8, 1, 'ramp'),
  )

  // Low outer steps lead back to the Exchange and the east gate.
  tower(-49, -12, 14, 14, 'tower', [22, 'solid'], [32, 'arcade', 4, 2])
  tower(-38, -26, 15, 13, 'crown', [24, 'arcade'], [34, 'solid', 2], [44, 'hall', 3])
  tower(24, -15, 19, 17, 'cat', [19, 'arcade'], [29, 'loft'], [39, 'hall'], [49, 'solid', 6], [59, 'arcade', 6])
  tower(-14, 65, 17, 15, 'bolt', [16, 'arcade'], [26, 'hall'], [36, 'solid', 4])
  tower(6, 72, 15, 14, 'tower', [14, 'solid'], [24, 'solid', 6, 3])
  tower(69, 24, 16, 15, 'tower', [19, 'arcade'], [29, 'arcade'], [39, 'solid', 4, 2])

  // Offset stair houses form a second landing above the main roof. Keep
  // the bridge approaches and the centre of each deck open.
  for (const [x, z, floor, w, h, d] of [
    [24, -45, 33, 6, 4, 5], [-36, -104, 40, 5, 6, 6],
    [56, -71, 32, 6, 4, 5], [7, 74, 24, 5, 3.5, 4],
    [74, 27, 39, 6, 7, 5], [-48, -14, 32, 6, 4, 5],
  ]) {
    cityPart(block(x, floor + h / 2, z, w, h, d, 'facade'))
    cityPart(deck(x, floor + h + .6, z, w, d, .6))
  }
  add('sunburst',
    beam(vec(-11, plaza.y, 49), vec(-14, 16, 57.5), 8, 1, 'ramp'),
    beam(vec(57.5, 20, 20), vec(61, 19, 20), 6, 1, 'ramp'),
  )
  // Gate legs frame the east approach. Both its roof and the side ledge are in jumping reach.
  add('sunburst',
    ...[41, 55].map(legX => {
      const base = rectFooting(legX, 20, 4, 10) - 0.5
      return block(legX, (base + 18) / 2, 20, 4, 18 - base, 10, 'facade')
    }),
    deck(48, 20, 20, 19, 12, 2),
    deck(40, 15, 28, 9, 9, 1.2),
  )

  // Sunset Avenue crosses the open channel on piers and runs down onto the ground on its east side. The stunt rail
  // underneath stands on posts outside the channel.
  const avenue = [vec(10, plaza.y, 47), vec(56, 12, 47)] as const, avenueDown = [landings.avenueDown[0], landings.avenueDown[1]] as const
  add('sunburst',
    deck(0, plaza.y, 46, 25, 8, 1.5),
    beam(...avenue, 12, 1.5, 'deck'),
    ...piersUnder(...avenue, 1.5, [0.09, 0.87], p(0, -4)),
    beam(...avenueDown, 10, 1.25, 'ramp'),
    ...piersUnder(...avenueDown, 1.25, [0.3, 0.6]),
  )
  const sunsetRail = addRail('stunt', 'sunset-bridge-rail', [
    vec(13, 11.8, 54.8), vec(22, 8.7, 56), vec(33, 6.3, 49), vec(43, 6.3, 50), vec(52, 7, 55), vec(59, 9.2, 56), vec(64, 9.3, 55),
  ])
  add('sunburst', ...railPosts(sunsetRail.path, 8, ({ x, z }) => surfaceAt(x, z) < 0))

  // The Garden: a rounded lawn on a clod of earth. Its east and west edges open onto different dives.
  const gardenOutline = (scale: number) => roundedRect(garden.x, garden.z, garden.width * scale, garden.depth * scale, 9 * scale)
  add('garden', pad(inset => roundedRect(garden.x, garden.z, garden.width - inset, garden.depth - inset, 9), garden.top, 2, 'deck'))
  solids.push(underside(gardenOutline, garden.top - 2, 9))
  // One giant tree on the lawn's west side, its canopy a perch, its roots hanging far below the island.
  const tree = { x: -59, z: 35 }
  const trunk = column(tree.x, tree.z, garden.top - 1, garden.top + 16, 2.4, 1.8, 'wall')
  const canopy = loft([[13, 4], [17, 10.5], [25, 11.5], [32, 7], [35, 2.5]].map(([y, r]) =>
    ({ outline: circle(tree.x + 1, tree.z, r, 16), y: garden.top + y })), 'deck')
  add('garden', trunk, canopy)
  dress('tree-giant', vec(tree.x, garden.top - 0.5, tree.z), { y: 36 }, 0.3, trunk, canopy)
  dressing.push({ model: 'roots', at: vec(garden.x - 4, garden.top - 34, garden.z), yaw: 1.1, size: { y: 30 } })
  gadgets.push(cannon('garden-cannon', vec(2, plaza.y + 0.02, 28), vec(-42, garden.top + 0.02, 21), 5))
  /** Each sky island's landmark, off its landing: Beacon's lighthouse, Windbreak's flag, Sunset Isle's Ferris wheel. */
  const skyLandmarks: Record<string, { model: string; dx: number; dz: number; height: number; reach: number; radius: number; yaw: number }> = {
    beacon: { model: 'lighthouse', dx: 9, dz: -7, height: 30, reach: 24, radius: 3.2, yaw: -2 },
    windbreak: { model: 'flag-giant', dx: -9, dz: -6, height: 26, reach: 25, radius: 0.9, yaw: 0.5 },
    'sunset-isle': { model: 'ferris', dx: 8, dz: 7, height: 32, reach: 0, radius: 0, yaw: 0 },
  }
  for (const island of skyIslands) {
    const { id, x, z, top, width, depth, drop, launch, landing, returnFrom } = island
    add('garden', pad(inset => oval(x, z, width / 2 - inset, depth / 2 - inset), top, 2.5, 'deck'))
    solids.push(underside(scale => oval(x, z, width / 2 * scale, depth / 2 * scale), top - 2.5, drop))
    const landmark = skyLandmarks[id]
    const base = vec(x + landmark.dx, top - 0.3, z + landmark.dz)
    const solid = landmark.model === 'ferris'
      ? drum(vec(base.x, top + 15, base.z), 13, 3, 'z', 'steel')
      : column(base.x, base.z, top - 1, top + landmark.reach, landmark.radius, landmark.radius * 0.8, 'wall')
    add('garden', solid)
    dress(landmark.model, base, { y: landmark.height }, landmark.yaw, solid)
    const takeoff = 'y' in launch ? vec(launch.x, launch.y + 0.02, launch.z) : at(launch.x, launch.z, 0.02)
    gadgets.push(
      cannon(id + '-out', takeoff, vec(x + 1, top + 0.02, z + 1), 4.1),
      cannon(id + '-back', vec(returnFrom.x, top + 0.02, returnFrom.z), at(landing.x, landing.z, 0.02), 4.5),
    )
  }

  // --- The Highlands: the plateau and the Flume. -----------------------------------
  const flume = tunnels.find(shape => shape.id === 'flume')!
  const flumeTrough = halfpipe(flume.path, 8, 3.5, { tone: 'ledge', spacing: 2 })
  // No leg stands over a skylight: it would hang through the cavern below into the sky.
  const flumeLegs = trestle(flumeTrough, 10, surfaceAt, { minimum: 2 }).filter(leg => leg.center.y - leg.size.y / 2 > paradisoUnderside)
  add('highlands', flumeTrough, ...flumeLegs)
  // A giant water wheel against the cliff beside the falls, turning with the water.
  const wheel = drum(vec(-91, 30, -47), 7.5, 5, 'x', 'wall')
  add('highlands', wheel)
  dress('watermill', vec(-91, 22, -47), { y: 16 }, 0, wheel)

  // --- Bloom Valley: the windmill on the hill, the lake. ------------------------------------------------------
  // The Big Windmill: a stone tower with a rounded cap, its sails facing east over the valley and turning.
  const mill = { x: -125, z: 105 }, millBase = footing(mill.x, mill.z, 5.6) - 1, millTop = millBase + 25
  const millTower = column(mill.x, mill.z, millBase, millTop, 5.6, 3.7, 'facade')
  const millCap = column(mill.x, mill.z, millTop, millTop + 6, 4.6, 0.4, 'oxide')
  add('bloom', millTower, millCap)
  dress('windmill', vec(mill.x, millBase, mill.z), { y: 38 }, Math.PI / 2, millTower, millCap)

  // The ravine's mouth stays open: the northwest bank is the wide floor exit, with an opposing slope around the east
  // rim and only a few pillars between fights.
  // A broken colonnade round the Colosseum's south rim, clear of the west exit and the gorge.
  for (const [angle, height] of [[0.9, 10], [1.3, 6], [1.7, 11], [2.1, 7], [2.5, 9]]) {
    const { cos, sin } = turnOf(angle)
    const cx = colosseum.x + cos * 34.5, cz = colosseum.z + sin * 34.5, base = footing(cx, cz, 2.2) - 1
    add('ruins', column(cx, cz, base, base + height, 2.2, 1.9, 'cliff', 12))
  }
  for (const { x, z, height, width, depth, turn } of sunsetSpires) {
    // The top stays where it was; the foot reaches down to the lowest ground under it, so no side hangs off a slope.
    const top = surfaceAt(x, z) - 4 + height, base = footing(x, z, Math.max(width, depth) * 0.66) - 2, rise = top - base
    add('ruins', ...rockBands(x, z, width, depth, turn, [
      { y: base, scale: 1.32, drift: 0 },
      { y: base + rise * 0.32, scale: 1, drift: -0.5 },
      { y: base + rise * 0.43, scale: 0.84, drift: 0 },
      { y: base + rise * 0.72, scale: 0.66, drift: 1 },
      { y: base + rise * 0.8, scale: 0.56, drift: 1.4 },
      { y: top, scale: 0.41, drift: 1.8 },
    ], ['cliff', 'ledge', 'wall', 'ledge', 'cliff']))
  }
  // Two hoodoo perches flank the mouth: the east one catches the arch turbine's throw.
  for (const { x, z, top, width, depth, turn } of [
    { x: 69, z: 90, top: 5, width: 13, depth: 11, turn: 0.7 }, { x: 35, z: 81, top: 3, width: 11, depth: 9, turn: 2.1 },
  ]) {
    const base = footing(x, z, Math.max(width, depth) * 0.58) - 2, height = top - base
    add('ruins', ...rockBands(x, z, width, depth, turn, [
      { y: base, scale: 1.15, drift: 0 }, { y: base + height * 0.45, scale: 0.86, drift: 0.4 },
      { y: top - 1.6, scale: 0.9, drift: 0.6 }, { y: top, scale: 1, drift: 0.6 },
    ], ['cliff', 'ledge', 'wall']))
  }
  // The giant cactus: a silhouette against the sky over the south rim.
  {
    const base = footing(72, 164, 3.4) - 1
    const stem = column(72, 164, base, base + 30, 3.4, 2.8, 'wall')
    add('ruins', stem)
    dress('cactus', vec(72, base, 164), { y: 34 }, 0.4, stem)
  }
  gadgets.push(
    turbine('arch-turbine', vec(55, 6, 75), vec(13, 5, 17), 33),
    boost('colosseum-boost', at(28, 104, 0.02), p(-1, -0.2), 30),
  )

  // Cloudport: barrel-roofed hangars the east bank rides onto, the mushroom control tower, and helipads stepping up
  // along the crane pier.
  const apron = 6
  /** A hangar: one solid body from the ground to just inside its barrel roof's flat underside, so nothing shows between. */
  const hangar = (cx: number, cz: number, w: number, d: number, eave: number) => {
    const base = rectFooting(cx, cz, w, d) - 0.5, top = eave - 1.3
    return [block(cx, (base + top) / 2, cz, w, top - base, d, 'wall'), barrel(cx, cz, w + 2, d + 2, eave, 4, 'steel')]
  }
  /** Where the rim crosses the line at `z`, heading east: piers start there, so they never lie flat on the apron. */
  const rimEast = (z: number) => {
    let x = 120
    while (inside(islandRim, p(x, z))) x += 0.25
    return x
  }
  /** A pier at the apron's height from just inside the rim out to `outer`, `depth` across. */
  const jetty = (z: number, outer: number, depth: number) => {
    const inner = rimEast(z) - 1.5
    return deck((inner + outer) / 2, apron, z, outer - inner, depth, 1.5)
  }
  add('cloudport',
    ...hangar(107, 14, 26, 17, 13),
    ...hangar(132, -40, 25, 18, 16),
    beam(...landings.hangarWest, 'ramp'),
    beam(...landings.hangarEast, 'ramp'),
    beam(...landings.hangarService, 'ramp'),
    column(101, -48, footing(101, -48, 4.4) - 1, 29.4, 4.4, 3.4, 'facade'),
    loft([{ outline: circle(101, -48, 5.5, 20), y: 28.4 }, { outline: circle(101, -48, 9.5, 20), y: 30.2 },
      { outline: circle(101, -48, 9.5, 20), y: 31 }], 'deck'),
    ...[[150, -37, 19, 6], [166, -42, 23, 5.5], [184, -39, 27, 6]].flatMap(([x, z, top, r]) => [
      column(x, z, apron - 0.5, top - 1, 1.5, 1.2, 'steel', 12), disc(x, z, top, r, 'deck', 1.4),
    ]),
    jetty(-4, 204, 12),
    jetty(-40, 190, 12),
  )
  // The blimp, moored off the control tower, high over the apron.
  const blimpHull = ellipsoid(vec(116, 45, -66), 38, 6.5, 'deck')
  add('cloudport', blimpHull)
  dress('blimp', vec(116, 37.2, -66), { z: 41 }, Math.PI / 2, blimpHull)
  // Onto the Avenue bridge's top, mid-span.
  gadgets.push(cannon('cloudport-catapult', vec(189, apron + 0.02, -6), vec(23, lerp(avenue[0].y, avenue[1].y, 13 / 46) + 0.02, 47), 5.4))
  const traversal = traversalNetwork(rails, gadgets)

  // Spawns, Practice and bots.
  const facing = (from: Vec3, x: number, z: number) => Math.atan2(from.x - x, from.z - z)
  const seat = (x: number, z: number): Seat => {
    const spawn = at(x, z, 0.018)
    return { spawn, yaw: facing(spawn, plaza.x, plaza.z) }
  }
  const seats = [seat(7, 26), seat(-100, 84), seat(20, 128), seat(145, -4), seat(-104, -86), seat(46, -52), seat(-64, 8), seat(80, 40)]
  const rumbleSeats = seats.map((_, index) => {
    const { cos: x, sin: z } = yawBasis(index * Math.PI / 4)
    const spawn = at(colosseum.x + x * 12, colosseum.z + z * 12, 0.02)
    return { spawn, yaw: facing(spawn, colosseum.x, colosseum.z) }
  })
  const spawn = vec(2, plaza.y + 0.018, 31)
  const spawnYaw = facing(spawn, exchange.x, exchange.z)
  const contains = ({ x, z }: Vec3) => Math.abs(x) < paradisoBounds.x && Math.abs(z) < paradisoBounds.z
  let routes: ReturnType<typeof terrainNavigation> | undefined
  /** Every site in the underground rooms: items, abilities, the Cistern Cache and the Switchyard excursion. */
  const caveSites = [
    vec(-84, -24, -43), vec(-38, -27, 78), vec(66, -23, 64), vec(72, -22, -48),
    vec(-92, -24, -43), vec(-83, -24, -39), vec(-20, -25, -82), vec(-14, -25, -83), vec(71, -22, -46),
    vec(79, -22, -42), vec(-42, -27, 78), vec(-36, -27, 79), vec(65, -23, 63), vec(69, -23, 62),
    vec(-46, -27, 77), vec(-42, -27, 78), vec(-38, -27, 77), vec(-34, -27, 78), vec(-30, -27, 79), vec(-20, -25, -80),
  ]
  // A pad under every site in an open cavern that no bridge or tunnel deck already carries.
  const carried = (point: Vec3) => [...bridges.map(path => ({ path, half: bridgeHalf })), ...decks].some(({ path, half }) =>
    path.some(({ y }) => Math.abs(y - point.y) < 1.5) && distanceToPath(path, point.x, point.z) < half - 0.5)
  const clusters: Vec3[][] = []
  for (const site of caveSites) {
    if (!openRoomAt(site.x, site.z) || carried(site)) continue
    const near = clusters.find(group => group.some(other => Math.hypot(other.x - site.x, other.z - site.z) < 9 && other.y === site.y))
    if (near) near.push(site)
    else clusters.push([site])
  }
  for (const group of clusters) {
    const x = group.reduce((sum, site) => sum + site.x, 0) / group.length, z = group.reduce((sum, site) => sum + site.z, 0) / group.length
    const r = Math.max(...group.map(site => Math.hypot(site.x - x, site.z - z))) + 3.4
    // A hair under the bridges' tops, so where a pad tucks under one the two never fight.
    add('underground', disc(x, z, group[0].y - 0.04, r, 'floor', 1.2))
  }
  const createStage = stageTemplate(solids, { fallDeath: paradisoFallDeath })
  const navigation = () => {
    const stage = createStage()
    try {
      return terrainNavigation({ field: navigationField, spacing: 8, maxGrade: groundGrade + 0.01,
        contains: point => point.y > paradisoFallDeath && contains(point), blockers: [],
        fixtures: [deepNavigation(stage, undergroundWalkways)] })
    } finally {
      stage.free()
    }
  }
  const practiceTargets: TargetDefinition[] = [
    { id: 'range', position: vec(4, plaza.y, 41) },
    { id: 'crossing', position: vec(20, 2, 20), patrol: { offset: vec(5.2, 0, 0), period: 1.8, airborne: true } },
  ]

  const map: ArenaMap = {
    id: 'paradiso', name: 'Paradiso',
    createStage, solids, bounds: paradisoBounds, contains,
    seats,
    extraSeats: [
      seat(1, 26), seat(-94, 84), seat(25, 133), seat(151, -4), seat(-95, -84), seat(46, -43), seat(-55, 8), seat(86, 40),
      seat(1, 32), seat(-106, 84), seat(15, 123), seat(150, 4), seat(-110, -86), seat(41, -57), seat(-70, 14), seat(72, 44),
    ],
    rumble: { center: vec(colosseum.x, colosseum.floor, colosseum.z), radius: colosseum.rimOuter,
      bottom: colosseum.floor - 5, top: colosseum.rim + 32, seats: rumbleSeats },
    supplies: [
      vec(1, plaza.y, 24), vec(-44, garden.top, 39), at(-104, 70), at(52, 112), at(120, -10), at(-100, -80), at(10, -100),
      ...skyIslands.map(({ x, z, top }) => vec(x, top, z)),
    ],
    loot: paradisoLoot({ roads, at, roomWalks }),
    objectives: [
      { name: 'Windbreak flag', position: vec(-226, 51, -36), radius: 5, reward: 2, rest: 45,
        action: { kind: 'carry', goal: vec(222, 61, 65), destination: 'Beacon Island', returnAfter: 16 } },
      { name: 'Sunburst Crown', position: vec(-25, 49, -42), radius: 5, reward: 1, rest: 65,
        action: { kind: 'hold', seconds: 8, visibility: 135 } },
    ],
    clinic: { position: vec(155, -10, -15), radius: 3, patch: 'weight', amount: -5 },
    meteorSites: [
      { name: 'Central Plaza', position: vec(1, plaza.y, 24) },
      { name: 'Garden', position: vec(-44, garden.top, 39) },
      { name: 'Western Reach', position: at(-104, 70) },
      { name: 'Colosseum', position: at(52, 112) },
      { name: 'Eastern Reach', position: at(120, -10) },
      { name: 'Northern Reach', position: at(-100, -80) },
      { name: 'Northern Road', position: at(10, -100) },
    ],
    eventSites: {
      dodgeball: [{
        name: 'Colosseum', position: at(46, 68, 10), direction: direction(0, -0.1, 36),
        points: [at(42, 87), at(40, 95), at(53, 101), at(46, 114), at(52, 117)],
      }],
      caches: [
        { name: 'Cistern', position: vec(-38, -25, 78),
          points: [vec(-46, -27, 77), vec(-42, -27, 78), vec(-38, -27, 77), vec(-34, -27, 78), vec(-30, -27, 79)] },
        { name: 'Beacon Island', position: vec(222, 63, 65),
          points: [vec(219, 61, 61), vec(221, 61, 64), vec(223, 61, 67), vec(225, 61, 69), vec(227, 61, 71)] },
      ],
      // Open districts a convoy of dropships can unload over: the centre and a ring of offsets to land in.
      convoys: [
        { name: 'Central Plaza', position: vec(1, plaza.y, 24) },
        { name: 'Garden', position: vec(-44, garden.top, 39) },
        { name: 'Western Reach', position: at(-104, 70) },
        { name: 'Eastern Reach', position: at(120, -10) },
        { name: 'Northern Road', position: at(10, -100) },
      ].map(site => ({ ...site, points: [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7], [5, 5], [-5, 5], [5, -5], [-5, -5]]
        .map(([x, z]) => vec(site.position.x + x, site.position.y, site.position.z + z)) })),
    },
    patrol: [at(24, 30), at(19, 17), at(36, 50), at(40, -10)],
    failures: [],
    routes: () => routes ??= navigation(),
    slopedShortcuts: true,
    traversal,
    practice: {
      spawn,
      starts: {
        stationary: { spawn, yaw: spawnYaw },
        crossing: { spawn: vec(-15, exchange.crossing + 0.018, exchange.z), yaw: facing(vec(-15, exchange.crossing, exchange.z), 38, exchange.z) },
        cover: { spawn: vec(1, -2.982, 33), yaw: facing(vec(1, -3, 33), 20, 33) },
        aerial: { spawn: vec(garden.x, garden.top + 0.018, garden.z), yaw: facing(vec(garden.x, garden.top, garden.z), plaza.x, plaza.z) },
      },
      excursions: {
        'Sunburst Skyline': { spawn: vec(19, 33.018, -42), yaw: 0 },
        'Underground Switchyard': { spawn: vec(-20, -24.982, -80), yaw: facing(vec(-20, -25, -80), 9, -83) },
        'Sunset Gorge': { spawn: at(106, 113, 0.018), yaw: facing(vec(106, 0, 113), 137, 128) },
        'Beacon Island': { spawn: vec(222, 61.018, 65), yaw: facing(vec(222, 61, 65), 117, 69) },
      },
      targets: practiceTargets,
      rigs: [
        { rig: 'kite', position: vec(-10, plaza.y + 1, 37) },
        { rig: 'anchor', position: vec(-6, plaza.y + 1, 37) },
        { rig: 'tether', position: vec(-2, plaza.y + 1, 37) },
        { rig: 'comet', position: vec(2, plaza.y + 1, 37) },
        { rig: 'keel', position: vec(2, plaza.y + 1, 24) },
      ],
    },
  }
  const roadWidth = (x: number, z: number) => {
    const road = nearestRoad(x, z)
    return road !== undefined && road.distance <= road.road.half
  }
  return {
    map, regionOf, cityStyles, roads, onRoad: roadWidth, surface: navigationField, groundCover, rimBand,
    water: { lake, flume: flume.path },
    smooth: roundedHulls, dressing, dressed, dressingCollisions,
  }
}

let built: ParadisoBuild | undefined
/** The island, built on first use: terrain, roofs and the navigation surface take a moment. */
export const paradiso = () => built ??= build()

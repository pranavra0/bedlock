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
import { deepNavigation } from './deep-navigation'
import type { RegionId } from './plan'

/**
 * The island is a heightfield with open cuts and banked approaches. Shared slabs and sweeps provide
 * the surfaces above the ravine and the roofs over Deep Line. See docs/paradiso-ravine.md.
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

// --- The island's rim, clockwise from the northwest. ------------------------------------------------------------
export const islandRim: readonly Point[] = [
  p(-153, -137), p(-78, -172), p(6, -192), p(76, -174), p(130, -132), p(159, -74), p(166, 10), p(172, 75),
  p(145, 139), p(105, 173), p(45, 184), p(-25, 190), p(-113, 167), p(-164, 127), p(-185, 49), p(-185, -52),
]

// --- Landforms. -------------------------------------------------------------------------------------------------
/** The ground falls from the Peak in the north to the south rim. */
const tilt = (z: number) => 4 - 0.03 * z
const swell = dunes(5101, 20, 4)
const ripple = dunes(5102, 7.4, 1)
const rolling = (x: number, z: number) => swell(x, z) + ripple(x, z)
const cityRise = mound(p(0, 0), 80, 12)

/** Launch Peak: a steep cone, wider to the south where the city climbs onto it, with a flat summit. */
export const peak = { x: 10, z: -115, height: 62, east: 52, south: 70, north: 46, summit: 70, summitRadius: 20 }
function peakHeight(x: number, z: number) {
  const dx = x - peak.x, dz = z - peak.z
  const rz = dz > 0 ? peak.south : peak.north
  const t = Math.sqrt(dx * dx / (peak.east * peak.east) + dz * dz / (rz * rz))
  return t >= 1 ? 0 : peak.height * smooth((1 - t) / 0.65)
}
/** The silo: a shaft from the summit down to its floor, inside the Peak. */
export const silo = { x: 10, z: -115, radius: 12, floor: 4 }
/** The hangar mouth: a slot cut into the Peak's south face, opening into the shaft as a ledge. */
const mouth = { x: 58, z: -111, floor: 16 }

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

/** The Ruins gorge, under Sunset Arch, breaking out through the east rim. */
export const gorgePath: readonly Point[] = [p(74, 62), p(94, 82), p(107, 112), p(137, 128), p(164, 151)]
const gorge = { floor: -22, half: 7, ledge: -5 }
function gorgeCut(x: number, z: number) {
  const reach = distanceToPath(gorgePath, x, z) - gorge.half
  const floor = lerp(-9, gorge.floor, smooth((z - 62) / 40))
  const ledge = floor + gorge.ledge - gorge.floor
  if (reach <= 0) return floor
  if (reach < 6) return lerp(floor, ledge, reach / 6)
  if (reach < 12) return ledge
  return ledge + (reach - 12) * 2.6
}
export const sunsetSpires = [
  { x: 107, z: 77, height: 41, width: 13, depth: 10, turn: 0.2 },
  { x: 85, z: 92, height: 27, width: 9, depth: 12, turn: 1.1 },
  { x: 124, z: 101, height: 35, width: 14, depth: 11, turn: 0.6 },
  { x: 97, z: 124, height: 34, width: 12, depth: 8, turn: 2.2 },
  { x: 126, z: 145, height: 48, width: 16, depth: 12, turn: 1.4 },
  { x: 151, z: 121, height: 25, width: 10, depth: 8, turn: 0.1 },
] as const
export const arch = { x: 52, z: 75, span: 22, crown: 36 }
export const exchange = { x: -21, z: 8, width: 28, depth: 24, lower: 2, middle: 9, crossing: 16, roof: 24 }
export const plaza = vec(2, 12, 31)
export const spire = { x: -20, z: -34, base: 18, deck: 70, top: 91 }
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
  const section = lerp(floor, bank, slope * slope * (2 - slope)) + roll * lerp(0.15, 0.8, slope)
  const blend = (1 - smooth((distance - half - 24) / 26)) * smooth((z + 101) / 14) * smooth((112 - z) / 17)
  return lerp(height, section, blend)
}

// --- Terraces: flat shelves with steep retaining faces. ---------------------------------------------------------
interface Terrace { id: string; level: number; circle?: { x: number; z: number; r: number }; outline?: readonly Point[]; steep: number; rough?: number }
const highlandsOutline: readonly Point[] = [
  p(-135, -112), p(-105, -128), p(-70, -118), p(-58, -92), p(-62, -62), p(-85, -48), p(-118, -55), p(-142, -80),
]
const apronOutline: readonly Point[] = [p(88, -60), p(150, -60), p(154, 26), p(88, 26)]
const grottoShelf: readonly Point[] = [p(-134, 16), p(-78, 16), p(-78, 68), p(-134, 68)]
export const terraces: readonly Terrace[] = [
  { id: 'highlands', level: 36, outline: highlandsOutline, steep: 2.5, rough: 0.5 },
  { id: 'apron', level: 6, outline: apronOutline, steep: 2 },
  { id: 'grotto-shelf', level: 4, outline: grottoShelf, steep: 1 },
  { id: 'summit', level: peak.summit, circle: { x: peak.x, z: peak.z, r: peak.summitRadius }, steep: 3 },
]
function terraceDistance(terrace: Terrace, x: number, z: number) {
  if (terrace.circle) return Math.max(0, hypot2(x - terrace.circle.x, z - terrace.circle.z) - terrace.circle.r)
  return inside(terrace.outline!, p(x, z)) ? 0 : distanceToPath(loopOf(terrace.outline!), x, z)
}

/** The ground before roads and the underground. */
function shaped(x: number, z: number) {
  if (!inside(islandRim, p(x, z))) return beyond
  let height = tilt(z) + cityRise(x, z) + peakHeight(x, z) + windmillHill(x, z) + rolling(x, z)
  // Mirror Lake: a bowl under the water.
  const fromLake = hypot2(x - lake.x, z - lake.z)
  if (fromLake < lake.radius + 10) {
    const bowl = -3 + 4 * (fromLake / lake.radius) * (fromLake / lake.radius)
    height = fromLake < lake.radius ? bowl : lerp(1, height, smooth((fromLake - lake.radius) / 10))
  }
  for (const terrace of terraces) {
    const d = terraceDistance(terrace, x, z)
    const level = terrace.level + (terrace.rough ?? 0) * rolling(x, z)
    height = d <= 0 ? level : clamp(height, level - terrace.steep * d, level + terrace.steep * d)
  }
  height = colosseumShape(x, z, height)
  height = ravineGround(x, z, height) + bankCrests.reduce((rise, crest) => rise + crest(x, z), 0)
  height = Math.min(height, gorgeCut(x, z))
  // The silo's shaft.
  if (hypot2(x - silo.x, z - silo.z) < silo.radius) height = silo.floor
  for (const room of deepRooms) {
    const distance = hypot2(Math.max(room.x0 - x, 0, x - room.x1), Math.max(room.z0 - z, 0, z - room.z1))
    if (distance < 12) height = lerp(room.roof, height, smooth(distance / 12))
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
  { id: 'east-bank', half: 5, grade: 0.45, window: 2, bank: 6, levels: [20, 16, 12, 8, 6], points: [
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
interface Room { kind: 'room'; id: string; x0: number; x1: number; z0: number; z1: number; floor: number; roof: number; region: RegionId }
interface Tunnel { kind: 'tunnel'; id: string; path: readonly Vec3[]; half: number; height: number; region: RegionId; trough?: boolean }
type Void = Room | Tunnel

export const deepRooms: readonly Room[] = [
  { kind: 'room', id: 'pumpworks', x0: -105, x1: -57, z0: -62, z1: -26, floor: -24, roof: 12, region: 'underground' },
  { kind: 'room', id: 'switchyard', x0: -43, x1: 5, z0: -101, z1: -65, floor: -25, roof: 19, region: 'underground' },
  { kind: 'room', id: 'machine-hall', x0: 53, x1: 99, z0: -67, z1: -34, floor: -22, roof: 9, region: 'underground' },
  { kind: 'room', id: 'cistern', x0: -58, x1: -13, z0: 68, z1: 101, floor: -27, roof: 5, region: 'underground' },
  { kind: 'room', id: 'vault', x0: 52, x1: 81, z0: 55, z1: 78, floor: -23, roof: 5, region: 'underground' },
]
export const rooms: readonly Room[] = [
  { kind: 'room', id: 'concourse', x0: -13, x1: 12, z0: 20, z1: 43, floor: -3, roof: plaza.y, region: 'underground' },
  { kind: 'room', id: 'grotto', x0: -128, x1: -84, z0: 22, z1: 62, floor: -18, roof: 4, region: 'underground' },
  // Its east end runs past the rim: the window onto the island's underside.
  { kind: 'room', id: 'cloudport-station', x0: 98, x1: 176, z0: -22, z1: 4, floor: -10, roof: 6, region: 'cloudport' },
  ...deepRooms,
]
const tunnel = (id: string, region: RegionId, halfWidth: number, height: number, ...path: Vec3[]): Tunnel =>
  ({ kind: 'tunnel', id, region, path, half: halfWidth, height })
export const tunnels: readonly Tunnel[] = [
  tunnel('deep-east', 'underground', 6, 11, vec(100, -10, -8), vec(72, -8, -2), vec(48, -6, 8), vec(33, -4, 13), vec(22, -3, 17)),
  tunnel('deep-west', 'underground', 6, 11, vec(-9, -3, 33), vec(-31, -6, 30), vec(-57, -11, 30), vec(-86, -18, 38)),
  tunnel('pump-branch', 'underground', 6, 10, vec(-103, -18, 29), vec(-103, -18, 17), vec(-113, -21, -3), vec(-96, -24, -20), vec(-89, -24, -31)),
  tunnel('north-loop', 'underground', 7, 11, vec(-66, -24, -48), vec(-52, -24, -49), vec(-46, -25, -66), vec(-38, -25, -77)),
  tunnel('crosscut', 'underground', 7, 11, vec(-4, -25, -83), vec(9, -25, -83), vec(30, -24, -70), vec(46, -22, -63), vec(58, -22, -59)),
  tunnel('station-branch', 'underground', 6, 10, vec(91, -22, -41), vec(105, -22, -43), vec(127, -16, -38), vec(146, -10, -24), vec(147, -10, -15)),
  tunnel('grotto-cistern', 'underground', 6, 11, vec(-94, -18, 53), vec(-75, -19, 53), vec(-64, -23, 59), vec(-51, -27, 65), vec(-47, -27, 75)),
  tunnel('south-loop', 'underground', 7, 12, vec(-20, -27, 81), vec(-8, -27, 83), vec(15, -26, 84), vec(35, -24, 68), vec(56, -23, 66)),
  tunnel('vault-ramp', 'underground', 6, 10, vec(57, -23, 57), vec(50, -23, 48), vec(40, -16, 36), vec(26, -10, 30), vec(15, -3, 31), vec(7, -3, 31)),
  tunnel('gorge-door', 'underground', 6, 11, vec(75, -23, 68), vec(83, -23, 72), vec(92, -18, 82), vec(98, -21.2, 92)),
  tunnel('north-portal', 'underground', 6, 10, vec(-20, -25, -70), vec(-20, -25, -58), vec(-19, -18, -42), vec(-13, -9, -33), vec(0, -1, -24), vec(4, -1.2, -17)),
  tunnel('hangar-mouth', 'peak', 7, 16, vec(mouth.x, mouth.floor, mouth.z), vec(32, mouth.floor, -112), vec(12, mouth.floor, -114)),
  { ...tunnel('flume', 'highlands', 4.5, 8,
    vec(-100, 35, -66), vec(-103, 31, -46), vec(-112, 24, -20), vec(-126, 17, 4), vec(-140, 12, 30), vec(-141, 8, 56),
    vec(-124, 4.5, 80), vec(-104, 2.5, 94), vec(-90, 0.8, 100)), trough: true },
]
const voids: readonly Void[] = [...rooms, ...tunnels]
const undergroundWalkways = [
  ...tunnels.filter(shape => shape.region === 'underground').map(shape => shape.path),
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
  [vec(57, -23, 57), vec(56, -23, 66)],
  [vec(-9, -3, 33), vec(2, -3, 33), vec(13, -3, 31), vec(20, -3, 22), vec(22, -3, 17)],
  [vec(4, -1.2, -17), vec(7, -1, -11), vec(10, -3, 1)],
] as const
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
    if (outside <= 0 && floor - 1.2 > above) height = Math.min(height, floor - 1.2)
  }
  return height
}

// --- Small builders. --------------------------------------------------------------------------------------------
/** A slab between two points along its top centerline, at any pitch, in any tone. */
const beam = (from: Vec3, to: Vec3, width: number, thickness: number, tone: StageTone): StageBox =>
  ({ ...ramp(from, to, width, thickness), tone })
/** A box turned `yaw` about the vertical: its depth runs along (sin yaw, cos yaw). */
function yawed(x: number, y: number, z: number, width: number, height: number, depth: number, yaw: number, tone: StageTone): StageBox {
  return { center: vec(x, y, z), size: vec(width, height, depth), tone, rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) } }
}
/** A square frame of four beams, its top at `y`. */
function frame(x: number, y: number, z: number, size: number, beamSize: number, tone: StageTone = 'steel'): StageBox[] {
  const s = size / 2 - beamSize / 2
  return [
    block(x, y - beamSize / 2, z - s, size, beamSize, beamSize, tone), block(x, y - beamSize / 2, z + s, size, beamSize, beamSize, tone),
    block(x - s, y - beamSize / 2, z, beamSize, beamSize, size - beamSize * 2, tone), block(x + s, y - beamSize / 2, z, beamSize, beamSize, size - beamSize * 2, tone),
  ]
}
/** A floating island's underside: an inverted pyramid hung below a deck. */
function keel(x: number, top: number, z: number, width: number, depth: number, drop: number): StageHull {
  const y = top - 1.2
  return {
    vertices: [vec(x - width / 2, y, z - depth / 2), vec(x + width / 2, y, z - depth / 2), vec(x + width / 2, y, z + depth / 2),
      vec(x - width / 2, y, z + depth / 2), vec(x, y - drop, z)],
    faces: [0, 2, 1, 0, 3, 2, 0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4],
    tone: 'cliff',
  }
}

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
/**
 * A tunnel roof: four ceiling corners, the ground above each, and the ground above the two ends of the centerline
 * (indices 8 and 9, between corners 4-5 and 6-7). Each triangle is wound to face away from the middle.
 */
function fill(vertices: readonly Vec3[]): StageHull {
  const triangles = [
    [0, 2, 1], [0, 3, 2],
    [4, 8, 9], [4, 9, 7], [8, 5, 6], [8, 6, 9],
    [0, 1, 5], [0, 5, 8], [0, 8, 4], [2, 3, 7], [2, 7, 9], [2, 9, 6],
    [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
  ]
  const middle = vertices.reduce((sum, { x, y, z }) => vec(sum.x + x / vertices.length, sum.y + y / vertices.length, sum.z + z / vertices.length), vec())
  const faces = triangles.flatMap(([a, b, c]) => {
    const p0 = vertices[a], p1 = vertices[b], p2 = vertices[c]
    const ux = p1.x - p0.x, uy = p1.y - p0.y, uz = p1.z - p0.z, vx = p2.x - p0.x, vy = p2.y - p0.y, vz = p2.z - p0.z
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const out = nx * (p0.x - middle.x) + ny * (p0.y - middle.y) + nz * (p0.z - middle.z)
    return out >= 0 ? [a, b, c] : [a, c, b]
  })
  return { vertices, faces, tone: 'terrain' }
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
  regionOf: ReadonlyMap<StageSolid, RegionId>
  /** The ground a pilot stands on: the heightfield, with roofs and tunnel fills read at the ground above them. */
  surface: StageHeightfield
  /** The graded roads, sampled every 2 units. */
  roads: readonly Road[]
  /** True on a road's paved width, for the client's paint. */
  onRoad(x: number, z: number): boolean
  /** Still water: Mirror Lake, and the Flume's channel. */
  water: { lake: typeof lake; flume: readonly Vec3[] }
  /** The Highlands waterfall, from the plateau's edge onto the Flume's head. */
  cascade: { x: number; z: number; top: number; bottom: number; width: number }
  /** Windmill hubs, for the client's turning sails. */
  windmills: readonly Vec3[]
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

  const cols = Math.round(half * 2 / cell)
  const columnX = (col: number) => (col / cols - 0.5) * half * 2 + shift
  const rowZ = (row: number) => (row / cols - 0.5) * half * 2 + shift
  const opens = new Float64Array((cols + 1) * (cols + 1))
  const grounds = new Float64Array((cols + 1) * (cols + 1))
  for (let col = 0; col <= cols; col++) {
    for (let row = 0; row <= cols; row++) {
      const x = columnX(col), z = rowZ(row), index = row + col * (cols + 1)
      opens[index] = open(x, z)
      if (x > -59 && x < -3 && Math.abs(z - exchange.z) < 26) {
        opens[index] = Math.min(opens[index], exchangeGrade(x, z))
      }
      grounds[index] = opens[index] <= beyond ? beyond : Math.min(opens[index], underCut(x, z))
    }
  }
  const field: StageHeightfield = heightfield(vec(shift, 0, shift), { x: half * 2, z: half * 2 }, cell, (x, z) =>
    grounds[Math.round(((z - shift) / (half * 2) + 0.5) * cols) + Math.round(((x - shift) / (half * 2) + 0.5) * cols) * (cols + 1)])
  const openField: StageHeightfield = { ...field, heights: Float32Array.from(opens) }
  const openAt = (x: number, z: number) => sampleHeightfield(openField, x, z) ?? beyond

  const solids: StageSolid[] = [field]
  const regionOf = new Map<StageSolid, RegionId>()
  const add = (region: RegionId, ...parts: StageSolid[]) => {
    for (const part of parts) {
      solids.push(part)
      regionOf.set(part, region)
    }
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
        add(room.region, block((x0 + x1) / 2, room.roof - slab / 2, (z0 + z1) / 2, x1 - x0, slab, z1 - z0, 'deck'))
      }
    }
  }

  // --- Tunnel roofs: convex fills from the ceiling to the ground above, wherever the tunnel runs deep. Where a
  // tunnel opens into a room, its last fill reaches a little inside as the doorway's header.
  const coveredTunnel: { shape: Tunnel; a: Vec3; b: Vec3 }[] = []
  for (const shape of tunnels) {
    const centerline = railPath(shape.path, { spacing: 5 })
    const width = shape.half + 2.5
    const topAt = (x: number, z: number, ceiling: number) => Math.min(openAt(x, z), underCut(x, z, shape, ceiling))
    const deepEnough = ({ x, y, z }: Vec3) => topAt(x, z, y + shape.height) >= y + shape.height + 1.5
    for (let i = 0; i < centerline.length - 1; i++) {
      const a = centerline[i], b = centerline[i + 1]
      if (!deepEnough(a) || !deepEnough(b)) continue
      const dx = b.x - a.x, dz = b.z - a.z, size = hypot2(dx, dz) || 1
      // Overlap the next fill a little along the tunnel so no seam opens on a bend.
      const ux = dx / size, uz = dz / size, sx = -uz * width, sz = ux * width
      const a0 = vec(a.x - ux * 0.8, a.y + shape.height, a.z - uz * 0.8), b0 = vec(b.x + ux * 0.8, b.y + shape.height, b.z + uz * 0.8)
      const corners = [vec(a0.x + sx, a0.y, a0.z + sz), vec(a0.x - sx, a0.y, a0.z - sz), vec(b0.x - sx, b0.y, b0.z - sz), vec(b0.x + sx, b0.y, b0.z + sz)]
      const tops = [...corners, a0, b0].map(({ x, y, z }) => vec(x, Math.max(y + 0.3, topAt(x, z, y)), z))
      add(shape.region, fill([...corners, ...tops]))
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
  const at = (x: number, z: number, lift = 0) => vec(x, surfaceAt(x, z) + lift, z)
  /** A box standing on the ground at (x, z), `height` tall. */
  const standing = (x: number, z: number, width: number, height: number, depth: number, tone: StageTone = 'facade', base = surfaceAt(x, z)) =>
    block(x, base + height / 2, z, width, height, depth, tone)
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
    // A room's floor stops at the rim, so a window opens onto the sky.
    const x1 = room.id === 'cloudport-station' ? 161 : room.x1
    add(room.region, deck((room.x0 + x1) / 2, room.floor, (room.z0 + room.z1) / 2, x1 - room.x0, room.z1 - room.z0, 1.2, 'floor'))
  }
  for (const shape of tunnels) {
    if (shape.trough) continue
    add(shape.region, curvedRoad(shape.path, shape.half * 2 - 1, { thickness: 1.2, openEnd: 'both', spacing: 3, tone: 'floor' }))
  }
  const [concourse, grotto, station] = rooms
  // The east face of the Concourse is open for the length of the plaza. Its west ramp joins the Bloom cut.
  add('underground',
    block(2, 3.5, 38, 2, 13, 2, 'wall'),
    block(-10, 3.5, 38, 2, 13, 2, 'wall'),
    beam(vec(7, concourse.floor, 40), vec(13, 2, 53), 7, 1.2, 'ramp'),
  )
  for (const [x, z, height] of [[-109, 27, 7], [-90, 48, 11]]) {
    add('underground', standing(x, z, 3, height, 3, 'oxide', grotto.floor))
  }
  add('underground', beam(vec(-120, grotto.floor, 29), vec(-120, 4, 65), 9, 1.2, 'ramp'))
  add('cloudport',
    standing(124, 0, 36, 1.4, 5, 'deck', station.floor),
    beam(vec(135, station.floor, -16), vec(102, station.roof, -16), 7, 1.2, 'ramp'),
  )
  // Landmarks leave the center aisles clear for running, slides and bouncing projectiles.
  add('underground',
    standing(-97, -54, 7, 19, 7, 'oxide', -24),
    standing(-77, -52, 8, 15, 8, 'steel', -24),
    standing(-93, -37, 12, 7, 4, 'ledge', -24),
    deck(-88, -11, -51, 24, 6, 1.4, 'steel'),
    standing(-34, -91, 15, 7, 6, 'ledge', -25),
    standing(-17, -95, 18, 8, 5, 'oxide', -25),
    standing(-6, -74, 9, 4, 4, 'ledge', -25),
    deck(-18, -12, -88, 40, 6, 1.4, 'steel'),
    standing(62, -43, 8, 13, 7, 'steel', -22),
    standing(79, -58, 6, 17, 10, 'oxide', -22),
    standing(89, -47, 5, 7, 9, 'ledge', -22),
    deck(76, -8, -50, 33, 6, 1.4, 'steel'),
    ...rockBands(-40, 89, 15, 13, 0.4, [
      { y: -28, scale: 1.1, drift: 0 }, { y: -20, scale: 0.9, drift: 0.5 },
      { y: -12, scale: 0.53, drift: 1.6 }, { y: -5, scale: 0.25, drift: 2.8 },
    ], ['cliff', 'ledge', 'cliff']),
    standing(-27, 95, 12, 5, 4, 'ledge', -27),
    deck(-43, -19, 95, 26, 6, 1.2, 'steel'),
    standing(62, 72, 7, 5, 6, 'ledge', -23),
    standing(72, 57, 5, 9, 4, 'oxide', -23),
    deck(65, -13, 70, 18, 6, 1.4, 'steel'),
  )
  addRail('subway', 'deep-line', [
    vec(144, -8.4, -9), vec(122, -8.4, -9), vec(100, -8.4, -8), vec(72, -6.4, -2), vec(48, -4.4, 8),
    vec(33, -2.4, 13), vec(22, -1.4, 17), vec(14, -1.4, 27), vec(-9, -1.4, 33),
    vec(-31, -4.4, 30), vec(-57, -9.4, 30), vec(-86, -16.4, 38), vec(-102, -16.4, 40),
  ], { spacing: 2.5 })

  // --- Launch Peak: the silo, the hangar mouth, the summit and the coaster. ------------------------------------
  // The hangar mouth's floor runs into the shaft as a ledge; its lintel marks the door.
  add('peak',
    ...[-1, 1].map(side => standing(mouth.x, mouth.z + side * 8, 3, 17, 2, 'steel', mouth.floor)),
    block(mouth.x, mouth.floor + 15, mouth.z, 3, 2, 18, 'oxide'),
    beam(vec(66, surfaceAt(66, mouth.z), mouth.z), vec(mouth.x - 1, mouth.floor, mouth.z), 10, 1.3, 'ramp'),
  )
  gadgets.push(
    { kind: 'stream', id: 'silo-exhaust', from: vec(silo.x, silo.floor + 0.5, silo.z), to: vec(silo.x, 94, silo.z), radius: 9, speed: 34, grip: 3.2 },
    { kind: 'stream', id: 'silo-plume', from: vec(silo.x, 87, silo.z + 1), to: vec(-39, 84, 12), radius: 10, speed: 34, grip: 2.6 },
  )
  const coaster = [p(-2, -96), p(-10, -88), p(-12, -77), p(-12, -69), p(-15, -63)]
    .map(({ x, z }) => at(x, z, 1.25))
  const coasterRail = addRail('stunt', 'peak-coaster', coaster)
  add('peak', ...railPosts(coasterRail.path, 10))

  // North crossing: a broad graded bridge and a staggered line of roofs on its south side.
  add('sunburst',
    beam(vec(-40, 23, -54), vec(38, 21, -54), 12, 1.6, 'deck'),
    deck(-23, 27, -43, 21, 14, 1.4),
    deck(-1, 30, -41, 14, 13, 1.4),
    deck(18, 33, -44, 13, 14, 1.4),
    standing(-30, -44, 4, 15, 5, 'facade', 12),
    standing(21, -46, 4, 16, 5, 'facade', 17),
    beam(vec(34, 20, -44), vec(34, 27, -31), 8, 1.4, 'ramp'),
    beam(vec(34, 27, -31), vec(25, 33, -42), 8, 1.4, 'ramp'),
    deck(34, 27, -30, 11, 9, 1.4),
  )

  // The Spire's offset decks keep the middle open for a second pass or a drop to the next perch.
  const spireDecks = [
    vec(-24, 24, -30), vec(-15, 30, -26), vec(-25, 36, -33), vec(-16, 42, -38),
    vec(-25, 48, -33), vec(-15, 54, -25), vec(-24, 61, -27), vec(-25, spire.deck, -19),
  ]
  add('sunburst',
    ...[-1, 1].map(side => standing(spire.x + side * 8, spire.z, 2.5, 60, 3, 'steel', 12)),
    ...spireDecks.map(({ x, y, z }) => deck(x, y, z, 13, 10, 1.2)),
    beam(vec(-34, 21, -37), spireDecks[0], 7, 1.2, 'ramp'),
    ...frame(spire.x, 47, spire.z, 21, 1.2),
    block(-28, 79, -34, 2.5, 24, 3, 'steel'),
    deck(-31, 75, -6, 15, 11, 1.3),
    block(-22, 72, -15, 2.5, 4, 2.5, 'steel'),
  )
  gadgets.push(turbine('spire-turbine', vec(-24, 74.5, -14), vec(-20, 5, 58), 38))

  // Exchange floors open east-west at both bridge level and the level below. The long sides supply
  // wall-kick faces, with balcony landings and a roof slope for approaches from Bloom.
  const { x, z, width, depth, lower, middle, crossing, roof } = exchange
  const west = x - width / 2, east = x + width / 2
  add('sunburst',
    ...[lower, middle, crossing, roof].map(y => deck(x, y, z, width, depth, 1.25)),
    ...[z - depth / 2 + 1, z + depth / 2 - 1].map(side => block(x, 12, side, width, 22, 2, 'facade')),
    deck(-3, middle, 11, 9, 12, 1.2),
    beam(vec(-51, 7, 6), vec(west + 1, middle, 6), 9, 1.25, 'ramp'),
    deck(-8, lower, 21, 12, 8, 1.1),
    deck(-16, 6, 25, 10, 8, 1.1),
    beam(vec(-47, 18, -19), vec(west + 1, roof, -1), 10, 1.25, 'ramp'),
    beam(vec(west + 1, crossing, 15), vec(-56, 13, 15), 7, 1.2, 'ramp'),
    beam(vec(east - 1, crossing, 8), vec(39, 12, 8), 11, 1.4, 'deck'),
    beam(vec(0, middle, 14), vec(7, 4, 19), 6, 1.2, 'ramp'),
    beam(vec(-15, 6, 27), vec(-11, plaza.y, 34), 6, 1.2, 'ramp'),
    beam(vec(-11, plaza.y, 40), vec(-25, 9, 45), 8, 1.2, 'ramp'),
  )
  for (const [cx, cz, top] of [[-49, -12, 22], [-38, -25, 24], [33, -11, 19], [52, 19, 18]]) {
    add('sunburst', standing(cx, cz, 11, top - surfaceAt(cx, cz), 12))
  }
  // Gate legs frame the east approach. Both its roof and the side ledge are in jumping reach.
  add('sunburst',
    standing(41, 20, 4, 8, 10, 'facade', 10),
    standing(55, 20, 4, 8, 10, 'facade', 10),
    deck(48, 20, 20, 19, 12, 2),
    deck(40, 15, 28, 9, 9, 1.2),
  )

  // Sunset Avenue crosses over daylight and opens onto a low catch deck on its east side.
  add('sunburst',
    deck(0, plaza.y, 46, 25, 8, 1.5),
    beam(vec(10, plaza.y, 47), vec(56, 12, 47), 12, 1.5, 'deck'),
    beam(vec(55, 12, 47), vec(73, 7, 40), 10, 1.25, 'ramp'),
    deck(63, 8, 51, 15, 14, 1.3),
    deck(50, 3, 59, 13, 9, 1.3),
    beam(vec(5, 10, 53), vec(10, 4, 67), 8, 1.2, 'ramp'),
  )
  addRail('stunt', 'sunset-bridge-rail', [
    vec(13, 11.8, 54.8), vec(22, 8.7, 56), vec(33, 6.3, 49), vec(43, 6.3, 50), vec(52, 7, 55), vec(59, 9.2, 56), vec(64, 9.3, 55),
  ])

  // Garden deck and approach from the Spire. Use both edges for exits back into the city.
  add('garden',
    deck(garden.x, garden.top, garden.z, garden.width, garden.depth, 1.2),
    keel(garden.x, garden.top, garden.z, garden.width, garden.depth, 12),
    beam(vec(-32, 77, 2), vec(-32, garden.top, 17), 13, 1.2, 'deck'),
    block(-48, garden.top + 2, 31, 9, 4, 6, 'wall'),
    block(-56, garden.top + 1.75, 23, 3, 3.5, 9, 'wall'),
  )
  gadgets.push(cannon('garden-cannon', vec(2, plaza.y + 0.02, 28), vec(-42, garden.top + 0.02, 21), 5))
  for (const island of skyIslands) {
    const { id, x, z, top, width, depth, drop, launch, landing, returnFrom } = island
    add('garden', ...rockBands(x, z, width, depth, 0.34, [
      { y: top - drop, scale: 0.13, drift: -4 },
      { y: top - drop * 0.62, scale: 0.52, drift: -2 },
      { y: top - 3, scale: 1.05, drift: 0 }, { y: top, scale: 1, drift: 0.4 },
    ], ['cliff', 'wall', 'deck']))
    const takeoff = 'y' in launch ? vec(launch.x, launch.y + 0.02, launch.z) : at(launch.x, launch.z, 0.02)
    gadgets.push(
      cannon(id + '-out', takeoff, vec(x + 1, top + 0.02, z + 1), 4.1),
      cannon(id + '-back', vec(returnFrom.x, top + 0.02, returnFrom.z), at(landing.x, landing.z, 0.02), 4.5),
    )
  }
  add('garden',
    block(-226, 54, -31, 9, 6, 2, 'wall'),
    block(-230, 52.5, -27, 2.5, 3, 7, 'wall'),
    ...frame(226, 72, 63, 10, 1.2),
    block(225, 66, 61, 2, 10, 2, 'steel'),
    block(230, 66, 65, 2, 10, 2, 'steel'),
    block(73, 49, 226, 6, 4, 7, 'wall'),
    block(58, 48, 225, 4, 2, 8, 'wall'),
  )

  // --- The Highlands: the plateau and the Flume. -----------------------------------
  const flume = tunnels.find(shape => shape.id === 'flume')!
  const flumeTrough = halfpipe(flume.path, 8, 3.5, { tone: 'ledge', spacing: 2 })
  add('highlands', flumeTrough, ...trestle(flumeTrough, 10, surfaceAt, { minimum: 2 }))
  add('highlands', standing(-118, -96, 3, 8, 14, 'wall'), standing(-90, -110, 14, 6, 3, 'wall'), standing(-80, -74, 3, 10, 3, 'wall'))

  // --- Bloom Valley: windmills on the hill, low ruins for cover, the lake. -------------------------------------
  const windmills = [p(-132, 98), p(-116, 102), p(-126, 114)].map(({ x, z }) => {
    const base = surfaceAt(x, z)
    add('bloom', standing(x, z, 5, 24, 5, 'facade', base))
    return vec(x, base + 21, z + 3)
  })
  for (const { x, y, z } of windmills) add('bloom', block(x, y, z, 1.2, 20, 0.8, 'steel'), block(x, y, z, 20, 1.2, 0.8, 'steel'))
  for (const [x, z, width, height, depth] of [[-150, 0, 3, 4, 14], [-100, 120, 14, 3, 3], [-62, 130, 3, 5, 12], [-40, 92, 12, 4, 3],
    [-146, 84, 10, 3, 3], [-72, 52, 3, 6, 10], [-110, 128, 12, 4, 3]]) {
    add('bloom', standing(x, z, width, height, depth, 'wall'))
  }

  // Sunset Arch frames one side of the mouth. The northwest bank is the wide floor exit, with an
  // opposing slope around the east rim and only a few pillars between fights.
  const archPoints = Array.from({ length: 13 }, (_, i) => {
    const { cos, sin } = yawBasis(i / 24 * Math.PI * 2)
    return vec(arch.x + cos * arch.span, 1 + arch.crown * sin, arch.z)
  })
  for (let i = 1; i < archPoints.length; i++) add('ruins', beam(archPoints[i - 1], archPoints[i], 5, 4, 'cliff'))
  for (const [cx, cz, height] of [[18, 119, 9], [39, 137, 7], [71, 126, 10], [79, 98, 6], [16, 140, 5]]) {
    add('ruins', standing(cx, cz, 3.5, height, 3.5, 'cliff'))
  }
  for (const { x, z, height, width, depth, turn } of sunsetSpires) {
    const base = surfaceAt(x, z) - 4
    add('ruins', ...rockBands(x, z, width, depth, turn, [
      { y: base, scale: 1.32, drift: 0 },
      { y: base + height * 0.32, scale: 1, drift: -0.5 },
      { y: base + height * 0.43, scale: 0.84, drift: 0 },
      { y: base + height * 0.72, scale: 0.66, drift: 1 },
      { y: base + height * 0.8, scale: 0.56, drift: 1.4 },
      { y: base + height, scale: 0.41, drift: 1.8 },
    ], ['cliff', 'ledge', 'wall', 'ledge', 'cliff']))
  }
  add('ruins',
    deck(69, 5, 90, 12, 9, 1.4),
    deck(35, 3, 81, 11, 8, 1.4),
    yawed(84, surfaceAt(84, 124) + 3, 124, 10, 10, 34, 1.25, 'steel'),
  )
  gadgets.push(
    turbine('arch-turbine', vec(55, 6, 75), vec(13, 5, 17), 33),
    boost('colosseum-boost', at(28, 104, 0.02), p(-1, -0.2), 30),
  )

  // Cloudport's low roofs continue the east bank. Service decks step up toward the piers.
  const apron = 6
  const hangar = (cx: number, cz: number, w: number, d: number, top: number) => [
    standing(cx, cz - d / 2, w, top - apron, 2, 'wall', apron),
    standing(cx, cz + d / 2, w, top - apron, 2, 'wall', apron),
    deck(cx, top, cz, w + 2, d + 2, 1.4, 'steel'),
  ]
  add('cloudport',
    ...hangar(107, 14, 26, 17, 13),
    ...hangar(132, -40, 25, 18, 16),
    beam(vec(73, 8, 8), vec(95, 13, 14), 10, 1.25, 'ramp'),
    beam(vec(121, 13, 14), vec(146, apron, 12), 8, 1.25, 'ramp'),
    beam(vec(109, apron, -29), vec(122, 16, -40), 9, 1.3, 'ramp'),
    standing(101, -48, 9, 23, 9, 'facade', apron),
    deck(101, 31, -48, 17, 15, 2),
    deck(150, 19, -37, 15, 11, 1.4),
    deck(166, 23, -42, 13, 9, 1.4),
    deck(184, 27, -39, 16, 8, 1.4),
    standing(153, -40, 2.4, 13, 2.4, 'steel', apron),
    standing(167, -44, 2.4, 17, 2.4, 'steel', apron),
    standing(184, -42, 2.4, 21, 2.4, 'steel', apron),
    block(169, 21, -36, 30, 2, 2, 'oxide'),
    deck(176, apron, -4, 56, 12, 1.5),
    deck(169, apron, -40, 42, 12, 1.5),
  )
  gadgets.push(cannon('cloudport-catapult', vec(189, apron + 0.02, -6), vec(23, 12.02, 47), 5.4))
  const traversal = traversalNetwork(rails, gadgets)

  // Spawns, Practice and bots.
  const facing = (from: Vec3, x: number, z: number) => Math.atan2(from.x - x, from.z - z)
  const seat = (x: number, z: number): Seat => {
    const spawn = at(x, z, 0.018)
    return { spawn, yaw: facing(spawn, plaza.x, plaza.z) }
  }
  const seats = [seat(7, 26), seat(-100, 84), seat(20, 128), seat(145, -4), seat(-104, -86), seat(46, -52), seat(-64, 8), seat(80, 40)]
  const spawn = vec(2, plaza.y + 0.018, 31)
  const spawnYaw = facing(spawn, exchange.x, exchange.z)
  const contains = ({ x, z }: Vec3) => Math.abs(x) < paradisoBounds.x && Math.abs(z) < paradisoBounds.z
  let routes: ReturnType<typeof terrainNavigation> | undefined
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
    seats, mechSpawn: at(colosseum.x, colosseum.z, 0.02), assaultSpawns: seats.map(({ spawn }) => spawn),
    supplies: [
      vec(1, plaza.y, 24), vec(-44, garden.top, 39), at(-104, 70), at(52, 112), at(120, -10), at(-100, -80), at(10, -100),
      ...skyIslands.map(({ x, z, top }) => vec(x, top, z)),
    ],
    abilitySites: [
      at(-104, 70), vec(-84, -24, -43), vec(-38, -27, 78), vec(1, plaza.y, 24),
      at(52, 112), vec(66, -23, 64), vec(72, -22, -48), at(120, -10), vec(222, 61, 65),
    ],
    patchSites: [
      vec(-92, -24, -43), vec(-83, -24, -39), vec(-20, -25, -82), vec(-14, -25, -83), vec(71, -22, -46),
      vec(79, -22, -42), vec(-42, -27, 78), vec(-36, -27, 79), vec(65, -23, 63), vec(69, -23, 62),
      at(-121, 139), at(-73, 149), at(21, 164), at(94, 91), at(106, 114), at(138, 128),
      vec(-223, 51, -35), vec(221, 61, 65), vec(66, 47, 225),
    ],
    fieldEvents: [
      { at: 0.31, sites: [{
        name: 'Dodgeball Run at the Colosseum', position: at(46, 68, 10), dodgeball: { direction: direction(0, -0.1, 36) },
        patches: [at(42, 87), at(40, 95), at(53, 101), at(46, 114), at(52, 117)],
      }] },
      { at: 0.78, sites: [
        { name: 'Cistern Cache', position: vec(-38, -25, 78),
          patches: [vec(-46, -27, 77), vec(-42, -27, 78), vec(-38, -27, 77), vec(-34, -27, 78), vec(-30, -27, 79)] },
        { name: 'Beacon Island Cache', position: vec(222, 63, 65),
          patches: [vec(219, 61, 61), vec(221, 61, 64), vec(223, 61, 67), vec(225, 61, 69), vec(227, 61, 71)] },
      ] },
    ],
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
        aerial: { spawn: vec(-25, spire.deck + 0.018, -19), yaw: facing(vec(-25, spire.deck, -19), garden.x, garden.z) },
      },
      excursions: {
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
    map, regionOf, roads, onRoad: roadWidth, surface: navigationField,
    water: { lake, flume: flume.path },
    cascade: { x: -100, z: -52, top: 36, bottom: surfaceAt(-100, -46), width: 7 },
    windmills,
  }
}

let built: ParadisoBuild | undefined
/** The island, built on first use: terrain, roofs and the navigation surface take a moment. */
export const paradiso = () => built ??= build()

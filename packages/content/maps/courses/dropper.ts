import type { DropLayer, DropVenue } from '../../match/finals'
import { vec, type Vec3 } from '../../../shared/movement/math'
import type { StageBox, StageSolid, StageTone } from '../../../shared/physics/stage'
import type { Seat } from '../arena'

/**
 * Long Drop's course: a closed shaft, 24 units square and ~200 deep, with red hazard plates across it. Pilots step
 * off a ledge at the top and fall through the holes to the pool at the bottom. A capped updraft holds the fall to
 * a little over `fallSpeed`, so every layer is a read rather than a reflex. Built far out in the world, away from every map.
 */
const anchor = vec(0, 0, 1300)
const half = 12
const plate = 1.5
const top = 205
const pool = 10
const roof = 216
/** Fastest fall in the shaft: an updraft that never lifts, only caps the drop (an AirStream with negative speed). */
const fallSpeed = 20

interface Hole { x: number; z: number; w: number; d: number }
interface LayerPlan { y: number; holes: readonly Hole[]; aims: readonly { x: number; z: number }[] }

/** Top to bottom. Each layer's holes, and where a bot aims (inside a hole, toward the next layer's). */
const plan: readonly LayerPlan[] = [
  // A roomy hole across from the ledge.
  { y: 180, holes: [{ x: 3, z: 3, w: 8, d: 8 }], aims: [{ x: 3, z: 3 }] },
  // Bars: three slots running wall to wall.
  { y: 155, holes: [{ x: 0, z: -8, w: 24, d: 3.4 }, { x: 0, z: -1, w: 24, d: 3.4 }, { x: 0, z: 6, w: 24, d: 3.4 }],
    aims: [{ x: 0, z: -1 }, { x: 0, z: 6 }, { x: 0, z: -8 }] },
  // Three small holes.
  { y: 130, holes: [{ x: -7, z: -6, w: 4.5, d: 4.5 }, { x: 7, z: -2, w: 4.5, d: 4.5 }, { x: -2, z: 8, w: 4.5, d: 4.5 }],
    aims: [{ x: -7, z: -6 }, { x: 7, z: -2 }, { x: -2, z: 8 }] },
  // The zigzag: through the east side, then swing west under the next plate.
  { y: 112, holes: [{ x: 6.5, z: 0, w: 11, d: 24 }], aims: [{ x: 3.4, z: 0 }] },
  { y: 94, holes: [{ x: -6.5, z: 0, w: 11, d: 24 }], aims: [{ x: -3.4, z: 0 }] },
  // The needle.
  { y: 72, holes: [{ x: 3, z: -4, w: 3.6, d: 3.6 }], aims: [{ x: 3, z: -4 }] },
  // Four corners: a long move from the needle.
  { y: 50, holes: [-1, 1].flatMap(x => [-1, 1].map(z => ({ x: x * 8.5, z: z * 8.5, w: 4.5, d: 4.5 }))),
    aims: [-1, 1].flatMap(x => [-1, 1].map(z => ({ x: x * 8.5, z: z * 8.5 }))) },
  // Two slits.
  { y: 28, holes: [{ x: -5, z: 0, w: 2.6, d: 24 }, { x: 2, z: 0, w: 2.6, d: 24 }], aims: [{ x: 2, z: 0 }, { x: -5, z: 0 }] },
]

const at = (x: number, y: number, z: number) => vec(anchor.x + x, anchor.y + y, anchor.z + z)
const box = (x: number, y: number, z: number, w: number, h: number, d: number, tone: StageTone): StageBox =>
  ({ center: at(x, y, z), size: vec(w, h, d), tone })

/**
 * The shaft's cross-section minus `holes`, as boxes: the plane is cut on every hole edge and each row's solid cells
 * merge into one strip.
 */
function plateLayer(y: number, holes: readonly Hole[]): StageBox[] {
  const cuts = (values: number[]) => [...new Set([-half, half, ...values.map(v => Math.max(-half, Math.min(half, v)))])].sort((a, b) => a - b)
  const xs = cuts(holes.flatMap(h => [h.x - h.w / 2, h.x + h.w / 2]))
  const zs = cuts(holes.flatMap(h => [h.z - h.d / 2, h.z + h.d / 2]))
  const open = (x: number, z: number) => holes.some(h => Math.abs(x - h.x) < h.w / 2 && Math.abs(z - h.z) < h.d / 2)
  const boxes: StageBox[] = []
  for (let row = 0; row < zs.length - 1; row++) {
    const z0 = zs[row], z1 = zs[row + 1]
    let start: number | undefined
    for (let column = 0; column <= xs.length - 1; column++) {
      const solid = column < xs.length - 1 && !open((xs[column] + xs[column + 1]) / 2, (z0 + z1) / 2)
      if (solid && start === undefined) start = xs[column]
      if (!solid && start !== undefined) {
        const end = xs[column]
        boxes.push(box((start + end) / 2, y - plate / 2, (z0 + z1) / 2, end - start, plate, z1 - z0, 'oxide'))
        start = undefined
      }
    }
  }
  return boxes
}

const layers: DropLayer[] = plan.map(({ y, holes, aims }) => ({
  y: anchor.y + y, plates: plateLayer(y, holes), aims: aims.map(({ x, z }) => at(x, y, z)),
}))

const facing = (from: Vec3, to: Vec3) => Math.atan2(from.x - to.x, from.z - to.z)
/** Eight seats on a ring in open air, facing the middle: a checkpoint `drop` under a cleared layer. */
const ring = (y: number): Seat[] => Array.from({ length: 8 }, (_, index) => {
  const angle = index * Math.PI / 4
  const spawn = at(Math.cos(angle) * 5, y, Math.sin(angle) * 5)
  return { spawn, yaw: facing(spawn, at(0, y, 0)) }
})

const walls = 2
const height = roof - pool + 4
const middle = (roof + pool) / 2
const solids: StageSolid[] = [
  box(0, pool - 1, 0, half * 2, 2, half * 2, 'deck'),
  box(0, roof + 0.5, 0, half * 2 + walls * 2, 1, half * 2 + walls * 2, 'wall'),
  box(-half - walls / 2, middle, 0, walls, height, half * 2 + walls * 2, 'wall'),
  box(half + walls / 2, middle, 0, walls, height, half * 2 + walls * 2, 'wall'),
  box(0, middle, -half - walls / 2, half * 2, height, walls, 'wall'),
  box(0, middle, half + walls / 2, half * 2, height, walls, 'wall'),
  // The start ledge along the south wall.
  box(0, top - 1, -half + 2.5, half * 2, 2, 5, 'deck'),
  ...layers.flatMap(layer => layer.plates),
]

export const dropper: DropVenue = {
  name: 'The Dropper',
  solids,
  gadgets: [{ kind: 'stream', id: 'dropper-drag', from: at(0, pool, 0), to: at(0, roof, 0), radius: half * 1.5, speed: -fallSpeed, grip: 10 }],
  box: { min: at(-half - 30, -20, -half - 30), max: at(half + 30, roof + 30, half + 30) },
  floor: anchor.y,
  seats: Array.from({ length: 8 }, (_, index) => ({ spawn: at(-9.1 + index * 2.6, top + 0.02, -half + 2.5), yaw: Math.PI })),
  layers,
  checkpoints: [2, 5, 7].map(after => ({ after, seats: ring(plan[after - 1].y - 6) })),
  finish: anchor.y + pool + 8,
}

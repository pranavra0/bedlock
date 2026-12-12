import type { SumoVenue } from '../../match/finals'
import { vec, type Vec3 } from '../../../shared/movement/math'
import type { StageBox, StageTone } from '../../../shared/physics/stage'
import type { Seat } from '../arena'

/**
 * Sumo's stage (docs/match-flow-plan.md §2a): one flat platform floating in open air, with clean ledges and no walls,
 * and two small side platforms a little higher off its ends. A box of blast zones surrounds it; leaving the box is a
 * ring-out. Built far out in the world, away from every map and the other courses.
 */
const anchor = vec(0, 140, -1300)
const at = (x: number, y: number, z: number) => vec(anchor.x + x, anchor.y + y, anchor.z + z)
const box = (x: number, y: number, z: number, w: number, h: number, d: number, tone: StageTone): StageBox =>
  ({ center: at(x, y, z), size: vec(w, h, d), tone })

/** The main platform's half extents: 40 × 24. Its top is the anchor's height. */
const half = { x: 20, z: 12 }
/** Blast zones measured from the platform's top center: below, out to every side, above. */
const blast = { below: 30, side: 60, above: 50 }

const facing = (from: Vec3, to: Vec3) => Math.atan2(from.x - to.x, from.z - to.z)
/** Eight seats in two rows across the main platform, facing the middle. */
const seats: Seat[] = Array.from({ length: 8 }, (_, index) => {
  const spawn = at(-13.5 + (index % 4) * 9, 0.02, index < 4 ? -5 : 5)
  return { spawn, yaw: facing(spawn, at(0, 0, 0)) }
})

export const sumoStage: SumoVenue = {
  name: 'Sumo Stage',
  solids: [
    box(0, -1, 0, half.x * 2, 2, half.z * 2, 'deck'),
    box(-half.x - 7, 3.25, 0, 8, 1.5, 7, 'ledge'),
    box(half.x + 7, 3.25, 0, 8, 1.5, 7, 'ledge'),
  ],
  gadgets: [],
  box: { min: at(-blast.side, -blast.below, -blast.side), max: at(blast.side, blast.above, blast.side) },
  floor: anchor.y - blast.below,
  seats,
  center: anchor,
  half,
}

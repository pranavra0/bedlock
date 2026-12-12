import type { GateVenue } from '../../match/finals'
import { vec, type Vec3 } from '../../../shared/movement/math'
import type { StageSolid } from '../../../shared/physics/stage'
import { direction, type Gadget } from '../../traversal/network'
import { block, curvedRoad, halfpipe } from '../architecture'
import type { Seat } from '../arena'

/**
 * Gate Run's course: a floating loop track in the sky, built far out in the world, away from every map. A start
 * straight with a boost pad, a banked sweeper, a kicker over a gap with a turbine to carry you, a halfpipe, and a
 * slalom back to the start. Off the track is a long fall: the pilot rejoins at the last gate passed.
 */
const anchor = vec(1300, 90, 0)
const at = (x: number, y: number, z: number) => vec(anchor.x + x, anchor.y + y, anchor.z + z)
const width = 14

// The road: from the halfpipe's end round the west slalom, down the start straight, through the sweeper, up the kicker.
const road = curvedRoad([
  at(-88, 0, -47), at(-108, 0, -25), at(-114, 0, 0), at(-111, 0, 25), at(-98, 0, 48), at(-75, 0, 60), at(-40, 0, 60),
  at(0, 0, 60), at(40, 0, 60), at(78, 0, 50), at(100, 1, 20), at(96, 2, -15), at(76, 3, -40), at(56, 4, -55), at(35, 8, -61),
], width, { thickness: 1.2, openEnd: 'both', bank: [0, 0, 0, 0, 0, 0, 0, 0, 0, -0.12, -0.18, -0.18, -0.12, 0, 0] })
// Over the gap, then a halfpipe that bends back toward the slalom.
const pipe = halfpipe([at(8, 3, -61), at(-25, 2, -63), at(-60, 1, -60), at(-88, 0, -47)], width, 4.5)

// Pylons to weave on the west bend.
const pylons = [[-108, -25, 3], [-114, 0, -3.5], [-111, 25, 3]].map(([x, z, side]) =>
  block(anchor.x + x + side, anchor.y + 1.6, anchor.z + z, 2, 3.2, 2, 'oxide'))

const solids: StageSolid[] = [road, pipe, ...pylons]

const gadgets: Gadget[] = [
  { kind: 'boost', id: 'ring-course-straight', position: at(-20, 0.3, 60), direction: direction(1, 0, 0), radius: 3, speed: 32, kick: 6 },
  { kind: 'ring', id: 'ring-course-gap', position: at(22, 8, -61), axis: direction(-1, 0, 0), radius: 5, speed: 34, kick: 8 },
]

/** Each gate's ring, and the track point a pilot rejoins at after passing it (the gap's gate rejoins past the gap). */
const plan: readonly [ring: Vec3, rejoin: Vec3][] = [
  [at(-40, 4, 60), at(-40, 0.6, 60)],
  [at(40, 4, 60), at(40, 0.6, 60)],
  [at(100, 5, 20), at(100, 1.6, 20)],
  [at(76, 7, -40), at(76, 3.6, -40)],
  [at(22, 8, -61), at(-2, 3.4, -62)],
  [at(-60, 5, -60), at(-60, 1.4, -60)],
  [at(-114, 4, 0), at(-114, 0.6, 6)],
  [at(-98, 4, 48), at(-98, 0.6, 48)],
]
const facing = (from: Vec3, to: Vec3) => Math.atan2(from.x - to.x, from.z - to.z)

export const ringCourse: GateVenue = {
  name: 'Sky Loop',
  solids,
  gadgets,
  box: { min: at(-160, -40, -110), max: at(150, 60, 110) },
  floor: anchor.y - 30,
  gates: plan.map(([ring]) => ring),
  line: [...road.path, ...pipe.path],
  rejoin: plan.map(([, rejoin], index) => ({ spawn: rejoin, yaw: facing(rejoin, plan[(index + 1) % plan.length][0]) })),
  seats: Array.from({ length: 8 }, (_, index): Seat => ({
    spawn: at(-72 + Math.floor(index / 4) * 4, 0.6, 55 + (index % 4) * 3), yaw: facing(at(0, 0, 0), at(1, 0, 0)),
  })),
}

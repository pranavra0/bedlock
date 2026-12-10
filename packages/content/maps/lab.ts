import type { TargetDefinition } from '../../shared/combat/practice-targets'
import { vec, type Vec3 } from '../../shared/movement/math'
import { sampleHeightfield } from '../../shared/physics/heightfield'
import { stageTemplate, type StageSolid } from '../../shared/physics/stage'
import {
  cannonVelocity, direction, railPath, traversalNetwork, type Course, type Gadget, type Rail,
} from '../traversal/network'
import { block, curvedRoad, deck, halfpipe, heightfield, islandSides } from './architecture'
import type { ArenaMap, Seat } from './arena'
import { groundGrade, mound, yawBasis } from './landforms'
import { terrainNavigation } from './terrain-navigation'

/**
 * The movement laboratory (docs/paradiso.md, slice 2): a 640-unit flat test ground where every piece of Paradiso's
 * traversal infrastructure stands on its own, so it can be tuned against every rig before the island is built.
 *
 *   north (-z)
 *   ┌──────────────┬──────────────┐
 *   │ urban grid,  │ coaster tower │   The express loop (radius 230, y 38) rings the middle.
 *   │ wall canyon, │ coaster and   │   The garden floats at y 140 north of center, with the
 *   │ tether arch  │ sky rail      │   updraft, the cannon and the ring ladder leading up to it.
 *   ├──────────────┼──────────────┤ strip
 *   │ halfpipe,    │ launch field, │   The speed strip runs 600 units down the east edge.
 *   │ slide hill,  │ ring run,     │
 *   │ banked turn  │ long jump     │   Spawn sits south of center facing north.
 *   └──────────────┴──────────────┘
 *   south (+z)
 */

const half = 320
const size = half * 2
const floor = -40
const gravity = 12

// The slide hill: a long round hill for downhill slides and terrain launches.
const slideHill = mound({ x: -120, z: 90 }, 75, 26)
const field = heightfield(vec(), { x: size, z: size }, 4, (x, z) => slideHill(x, z))
const ground = (x: number, z: number) => sampleHeightfield(field, x, z) ?? 0
const grounded = (x: number, z: number, lift = 0.018) => vec(x, ground(x, z) + lift, z)

// --- Express loop: the Ring Line at its planned height, on posts every eight steps. -----------------------------
const loopRadius = 230
const loopHeight = 38
const loopPoint = (step: number, radius = loopRadius, y = loopHeight) => {
  const { cos, sin } = yawBasis(step / 64 * Math.PI * 2)
  return vec(radius * cos, y, radius * sin)
}
const expressLoop: Rail = { id: 'express-loop', kind: 'express', loop: true,
  path: railPath(Array.from({ length: 64 }, (_, step) => loopPoint(step)), { loop: true, spacing: 3 }) }
const loopPosts = Array.from({ length: 16 }, (_, index) => {
  const { x, z } = loopPoint(index * 4)
  return block(x, (loopHeight - 0.45) / 2, z, 1.4, loopHeight - 0.45, 1.4, 'steel')
})
// An on-ramp from beside the spawn, riding up and over the loop's south side and dropping onto it heading west.
const onRamp: Rail = { id: 'on-ramp', kind: 'urban', path: railPath([
  vec(40, 1.6, 150), vec(64, 5, 172), vec(80, 16, 205), vec(60, 32, 228), vec(28, 38.9, 230.5), vec(6, 38.9, 230.5),
]) }

// --- Urban grid (northwest): pillars of mixed height, a weaving low rail, a wall-kick canyon and a tether arch. ---
const pillarLines = [-230, -190, -150, -110]
const pillars: StageSolid[] = []
for (const [i, x] of pillarLines.entries()) {
  for (const [j, z] of pillarLines.entries()) {
    const fromLoop = Math.abs(Math.sqrt(x * x + z * z) - loopRadius)
    // Pillars under the express loop stay below it.
    const height = fromLoop < 16 ? 24 : 18 + ((i * 3 + j * 5) % 4) * 8
    pillars.push(block(x, height / 2, z, 10, height, 10, 'facade'))
  }
}
const weave: Rail = { id: 'weave', kind: 'urban', path: railPath([
  vec(-292, 1.6, -210), vec(-250, 3, -210), vec(-212, 5, -206), vec(-210, 6, -172), vec(-176, 7, -170),
  vec(-170, 8, -134), vec(-130, 9, -130), vec(-90, 6, -128), vec(-60, 2.4, -126),
]) }
const canyon = [block(-286, 25, -50, 2, 50, 70, 'wall'), block(-272, 25, -50, 2, 50, 70, 'wall')]
const arch = [block(-62, 25, -262, 6, 50, 6, 'wall'), block(-18, 25, -262, 6, 50, 6, 'wall'), block(-40, 52.5, -262, 50, 5, 6, 'wall')]

// --- Garden: the sky layer, at Celestial Gardens height. ------------------------------------------------------
const gardenTop = 140
const garden = [deck(0, gardenTop, -200, 60, 70, 3), deck(18, gardenTop + 18, -222, 16, 16, 2)]

// --- Coaster (northeast): a tower to climb, a stunt coaster off its top and a sky rail down from the garden. --
const tower = block(140, 30, -140, 14, 60, 14, 'facade')
const coaster: Rail = { id: 'coaster', kind: 'stunt', path: railPath([
  vec(134, 60.9, -140), vec(150, 60.6, -140), vec(172, 57, -140), vec(200, 30, -150), vec(225, 6, -172),
  vec(245, 8, -205), vec(250, 30, -235), vec(235, 46, -262), vec(205, 48, -278), vec(175, 26, -280),
  vec(150, 8, -262), vec(122, 8, -232), vec(106, 9, -212), vec(94, 14, -204), vec(80, 22, -196),
]) }
const skyRail: Rail = { id: 'sky-rail', kind: 'sky', path: railPath([
  vec(27, gardenTop + 1.2, -200), vec(60, gardenTop - 4, -196), vec(95, 112, -180), vec(112, 84, -158),
  vec(120, 68, -142), vec(134, 62, -140), vec(152, 61.6, -140),
]) }

// --- Launch field (southeast): pillars of three heights with pads, a long jump and a low ring run. ----------
const steps = [{ x: 80, top: 15 }, { x: 110, top: 35 }, { x: 140, top: 80 }]
const stepPillars = steps.map(({ x, top }) => block(x, top / 2, 80, 12, top, 12, 'facade'))
const longJumpDeck = [block(60, 5.5, 262, 24, 11, 20, 'facade')]
/** A launch pad that lands on `target`, topping out `clearance` above it so it drops onto a ledge instead of into its face. */
const pad = (id: string, at: Vec3, target: Vec3, clearance = 7): Gadget => {
  const flight = (Math.sqrt(2 * gravity * (target.y - at.y + clearance)) + Math.sqrt(2 * gravity * clearance)) / gravity
  return { kind: 'launch', id, position: at, radius: 2.4, velocity: cannonVelocity({ position: at, target, flight }, gravity) }
}

// --- Momentum terrain (southwest): a halfpipe and a banked turn. ----------------------------------------------
const pipe = halfpipe([vec(-262, 0.02, 20), vec(-262, 0.02, 130), vec(-262, 0.02, 240)], 26, 10)
const bankedTurn = curvedRoad([
  vec(-200, 0.04, 200), vec(-196, 0.04, 240), vec(-160, 0.04, 282), vec(-120, 0.04, 282), vec(-86, 0.04, 240), vec(-82, 0.04, 200),
], 16, { bank: [0, 0.3, 0.45, 0.45, 0.3, 0], thickness: 1, openEnd: 'both', spacing: 3 })

// --- Gadgets. -------------------------------------------------------------------------------------------------
const toward = (from: Vec3, to: Vec3) => direction(to.x - from.x, to.y - from.y, to.z - from.z)
const ladderX = -70, ladderZ = -195
const ladderLean = direction(0.05, 1, 0)
const gadgets: Gadget[] = [
  // Speed strip boosters, then the ring run's booster.
  ...[30, 38, 46].map((speed, index): Gadget => ({ kind: 'boost', id: `strip-boost-${index}`,
    position: grounded(285, 292 - index * 18, 0), direction: vec(0, 0, -1), radius: 3.2, speed, kick: 4 })),
  { kind: 'boost', id: 'ring-run-boost', position: grounded(70, 200, 0), direction: vec(1, 0, 0), radius: 3.2, speed: 32, kick: 4 },
  ...Array.from({ length: 8 }, (_, index): Gadget => ({ kind: 'ring', id: `ring-run-${index}`,
    position: grounded(92 + index * 20, 200, 2.2), axis: vec(1, 0, 0), radius: 4, speed: 40, kick: 2 })),
  // Launch pads onto the three step pillars and the coaster tower, and the long jump.
  ...steps.map(({ x, top }, index) => pad(`step-pad-${index}`, grounded(x, 100, 0), vec(x, top + 0.02, 82))),
  pad('tower-pad', grounded(140, -122, 0), vec(140, 60.02, -142), 8),
  pad('long-jump', grounded(60, 150, 0), vec(60, 11.02, 258), 8),
  // Straight-up pads under the express loop: rise past it and land on it.
  ...[10, 42].map((step, index): Gadget => {
    const { x, z } = loopPoint(step)
    return { kind: 'launch', id: `loop-pad-${index}`, position: grounded(x, z, 0), radius: 2.4, velocity: vec(0, 32, 0) }
  }),
  // The routes up to the garden: the cannon, the updraft and the ring ladder.
  { kind: 'cannon', id: 'cannon', position: grounded(0, 110, 0), radius: 3, target: vec(0, gardenTop + 0.02, -180), flight: 6 },
  { kind: 'stream', id: 'updraft', from: vec(0, -2, -150), to: vec(0, gardenTop + 14, -150), radius: 7, speed: 26, grip: 3 },
  { kind: 'launch', id: 'ladder-pad', position: grounded(ladderX, ladderZ, 0), radius: 2.4, velocity: vec(0, 30, 0) },
  ...[20, 40, 60, 80, 100].map((y, index): Gadget => ({ kind: 'ring', id: `ladder-${index}`,
    position: vec(ladderX + y * 0.05, y, ladderZ), axis: ladderLean, radius: 4.5, speed: 32, kick: 2 })),
  // The last ring turns the climb toward the garden, topping out just over its west edge.
  { kind: 'ring', id: 'ladder-top', position: vec(ladderX + 4, 118, ladderZ), axis: direction(1, 1, 0), radius: 5, speed: 34, kick: 0 },
  // A wind tunnel: a level stream along the canyon floor between the walls.
  { kind: 'stream', id: 'canyon-wind', from: vec(-279, 2, -10), to: vec(-279, 2, -90), radius: 5, speed: 34, grip: 2.5 },
  // A boost pad at the bottom of the slide hill, aimed out across the valley.
  { kind: 'boost', id: 'hill-boost', position: grounded(-120, 168, 0), direction: vec(0, 0, 1), radius: 3.2, speed: 30, kick: 4 },
  // A ring over the coaster's lowest dip, which a rider passes through.
  { kind: 'ring', id: 'coaster-ring', position: vec(225, 6.5, -172), axis: toward(vec(200, 30, -150), vec(245, 8, -205)), radius: 4, speed: 48, kick: 4 },
]

const strip = { x: 285, from: 300, to: -300 }
const courses: Course[] = [
  { id: 'strip', name: 'Strip 500', start: { position: vec(strip.x, 0, 250), axis: vec(0, 0, -1), half: 20 },
    finish: { position: vec(strip.x, 0, -250), axis: vec(0, 0, -1), half: 20 } },
  { id: 'crossing', name: 'Crossing 580', start: { position: vec(0, 0, 290), axis: vec(0, 0, -1), half: half },
    finish: { position: vec(0, 0, -290), axis: vec(0, 0, -1), half: half } },
  { id: 'loop', name: 'Express lap', start: { position: loopPoint(0), axis: vec(0, 0, 1), half: 12 } },
]

/** Distance posts down the speed strip, every 50 units, for the client to draw. */
export const labMarkers = Array.from({ length: 13 }, (_, index) => ({
  position: grounded(strip.x + 14, strip.from - index * 50, 0), major: index % 2 === 0,
}))

export const labTraversal = traversalNetwork([expressLoop, onRamp, weave, coaster, skyRail], gadgets, courses)

const solids: StageSolid[] = [
  field, ...islandSides(field, floor, 'cliff'),
  ...loopPosts, ...pillars, ...canyon, ...arch, ...garden, tower, ...stepPillars, ...longJumpDeck, pipe, bankedTurn,
]

const spawn = grounded(0, 150)
const seats: Seat[] = Array.from({ length: 8 }, (_, index) => {
  const { cos, sin } = yawBasis(index / 8 * Math.PI * 2)
  const point = grounded(cos * 36, 150 + sin * 36)
  return { spawn: point, yaw: Math.atan2(point.x, point.z - 150) }
})
const contains = ({ x, z }: Vec3) => Math.abs(x) < half && Math.abs(z) < half
let routes: ReturnType<typeof terrainNavigation> | undefined
const practiceTargets: TargetDefinition[] = [
  { id: 'range', position: grounded(14, 118, 0) },
  { id: 'crossing', position: grounded(-24, 112, 2.4), patrol: { offset: vec(5.2, 0, 0), period: 1.8, airborne: true } },
]

export const labMap: ArenaMap = {
  id: 'lab', name: 'Movement Lab',
  createStage: stageTemplate(solids), solids, bounds: { x: half, z: half }, contains,
  seats, mechSpawn: grounded(0, 60), assaultSpawns: seats.map(({ spawn }) => spawn),
  supplies: [grounded(30, 120, 0), grounded(-30, 120, 0), grounded(0, 190, 0), grounded(-120, 90, 0), grounded(140, 40, 0)],
  patrol: [grounded(0, 120, 0), grounded(-60, 60, 0), grounded(60, 60, 0), grounded(0, 20, 0)],
  failures: [],
  routes: () => routes ??= terrainNavigation({ field, spacing: 8, maxGrade: groundGrade + 0.01, contains, blockers: [], fixtures: [] }),
  slopedShortcuts: true,
  traversal: labTraversal,
  practice: {
    spawn,
    starts: {
      stationary: { spawn, yaw: 0 },
      crossing: { spawn: grounded(-24, 130), yaw: 0 },
      cover: { spawn: grounded(24, 130), yaw: 0 },
      aerial: { spawn: grounded(0, 120, 10), yaw: 0 },
    },
    targets: practiceTargets,
    rigs: [
      { rig: 'kite', position: grounded(-20, 136, 1) },
      { rig: 'anchor', position: grounded(-10, 136, 1) },
      { rig: 'tether', position: grounded(0, 136, 1) },
      { rig: 'comet', position: grounded(10, 136, 1) },
      { rig: 'keel', position: grounded(20, 136, 1) },
    ],
  },
}

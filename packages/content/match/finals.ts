import type { Seat } from '../maps/arena'
import type { Patch } from '../patches/pilot'
import type { Rig } from '../rigs/pilot'
import type { Vec3 } from '../../shared/movement/math'
import type { StageBox, StageSolid } from '../../shared/physics/stage'
import type { Gadget } from '../traversal/network'

/**
 * Finals (docs/match-flow-plan.md §2). One is drawn per round, revealed at T−60, and decides the match. Each names
 * the patch kinds it reads and the rigs it favors, and runs at a venue the map authors (`ArenaMap.finals`). A map
 * without a venue for a final never draws it. `ffaRules.finalWeights` weights the draw.
 */
interface FinalBase {
  name: string
  /** One plain line for the HUD. */
  rules: string
  patches: readonly Patch[]
  favors: readonly (Rig | 'standard')[]
  duration: number
  /** Seconds before a pilot who dies rejoins, or Infinity for one attempt. */
  respawn: number
}

const final = <T extends FinalBase>(definition: T) => definition

/**
 * Sumo (§2a): no health. Hits build percent, percent makes you fly farther, and only ring-outs score. Runs on its own
 * floating stage (`maps/courses/sumo-stage.ts`).
 */
export const sumo = final({
  name: 'Sumo', rules: 'Hits build % and % flies farther · ring a rival out for 1 pt · falling off on your own costs 1',
  patches: ['weight', 'edge', 'drone'], favors: ['tether', 'anchor'],
  duration: 75, respawn: 2,
  points: { ringOut: 1, selfDestruct: -1 },
  /** Seconds a hit or hostile push stays credited to its pilot for a ring-out. */
  credit: 6,
  /**
   * The damage model installed on every pilot: each point of damage adds `scale` percent, and each point of percent
   * adds `growth` to hostile impulses and the launch cap.
   */
  percent: { growth: 0.012, scale: 0.6 },
  /** Spawn protection after a ring-out, in seconds. */
  protection: 1.2,
})

/**
 * The Dropper: fall down a shaft of hazard plates to the pool at the bottom. Touching a plate splats you back to the
 * last checkpoint; the walls are safe. Deepest wins, the first one down breaks ties. Runs on its own course map.
 */
export const drop = final({
  name: 'Long Drop', rules: 'Fall to the bottom first · touching a red plate splats you to the last checkpoint · walls are safe',
  patches: ['lift', 'turn'], favors: ['anchor', 'kite'],
  duration: 60, respawn: 0.9,
  /** How close counts as touching a plate. */
  touch: 0.12,
})

/** A ring course on its own track in the sky: each gate in order scores, and the course loops. */
export const gates = final({
  name: 'Gate Run', rules: '1 pt per gate, in order · the course loops · falling off puts you back at your last gate',
  patches: ['thrust', 'turn', 'stride'], favors: ['comet', 'keel', 'kite'],
  duration: 75, respawn: 1.2,
  radius: 7,
})

/** Targets thrown across the Colosseum: shoot or bat them. Gold ones score more. */
export const gallery = final({
  name: 'Gunbot Gallery', rules: '1 pt per target · 3 per gold target · shoot or blade them',
  patches: ['drone', 'edge'], favors: ['anchor', 'standard'],
  duration: 60, respawn: 2,
  /** A volley every `every` seconds of `volley` targets, `gold` of them gold. */
  every: 1.6, volley: 3, gold: 0.18,
  points: { target: 1, gold: 3 },
  health: 18, goldHealth: 30, radius: 0.9,
  /** Thrown from the rim toward the middle at `speed`, with `lift` upward, falling at `gravity`, for `lifetime` seconds. */
  speed: 9, lift: 13, gravity: 7, lifetime: 7,
})

export const finals = { sumo, drop, gates, gallery }
export type FinalId = keyof typeof finals
export const finalIds = Object.keys(finals) as FinalId[]
export type FinalDefinition = typeof finals[FinalId]

/** The Colosseum: a ring-out volume and a seat for each pilot. The Gallery runs here. */
export interface FinalVenue {
  center: Vec3
  radius: number
  bottom: number
  top: number
  seats: readonly Seat[]
}

/**
 * A course map: a self-contained arena for one final, built far from the scramble map in the same world (see
 * `maps/courses`). Below `floor` a pilot has fallen off.
 */
export interface CourseArena {
  name: string
  solids: readonly StageSolid[]
  gadgets: readonly Gadget[]
  box: { min: Vec3; max: Vec3 }
  floor: number
}

/** Gate Run: seats at the start, gates in order, and where a pilot rejoins after passing each gate. */
export interface GateVenue extends CourseArena {
  seats: readonly Seat[]
  gates: readonly Vec3[]
  rejoin: readonly Seat[]
  /** The track's centerline in racing order, round the loop: bots follow it between gates. */
  line: readonly Vec3[]
}

/** One plate layer of the Dropper: its top, the plates that splat, and the points bots fall toward. */
export interface DropLayer { y: number; plates: readonly StageBox[]; aims: readonly Vec3[] }

/** The Dropper: seats on the start ledge, layers top down, checkpoints after `after` layers, the finish line. */
export interface DropVenue extends CourseArena {
  seats: readonly Seat[]
  layers: readonly DropLayer[]
  checkpoints: readonly { after: number; seats: readonly Seat[] }[]
  finish: number
}

/** Sumo: a floating stage. `center` is the main platform's top center and `half` its half extents; `box` is the blast zones. */
export interface SumoVenue extends CourseArena {
  seats: readonly Seat[]
  center: Vec3
  half: { x: number; z: number }
}

/** The optional final venues a map carries. The Colosseum (`ArenaMap.rumble`) is always there. */
export interface FinalVenues { drop?: DropVenue; gates?: GateVenue; sumo?: SumoVenue }

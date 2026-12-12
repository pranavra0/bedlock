import type { Seat } from '../maps/arena'
import type { Patch } from '../patches/pilot'
import type { Rig } from '../rigs/pilot'
import type { Vec3 } from '../../shared/movement/math'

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

export const rumble = final({
  name: 'Colosseum Rumble', rules: '1 pt per launch, spike or knockout · 2 pts per ring-out',
  patches: ['weight', 'edge', 'drone'], favors: ['tether', 'anchor'],
  duration: 75, respawn: 2,
  points: { launch: 1, spike: 1, knockout: 1, ringOut: 2 },
})

/** Leap off the Spire: farthest landing wins. Gates along the drop line kick a pilot along it. */
export const drop = final({
  name: 'Long Drop', rules: 'Farthest landing from the Spire wins · gates kick you along · falling off scores nothing',
  patches: ['lift', 'thrust'], favors: ['kite', 'comet'],
  duration: 35, respawn: Infinity,
  /** Seconds after the start before landing counts, so the start isn't a landing. */
  settle: 0.6,
  /** Speed a gate adds along the drop line. */
  gateKick: 12, gateRadius: 6,
})

/** A ring course: each gate in order scores, and the course loops. */
export const gates = final({
  name: 'Gate Run', rules: '1 pt per gate, in order · the course loops',
  patches: ['thrust', 'turn', 'stride'], favors: ['comet', 'keel', 'kite'],
  duration: 75, respawn: 1.5,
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

export const finals = { rumble, drop, gates, gallery }
export type FinalId = keyof typeof finals
export const finalIds = Object.keys(finals) as FinalId[]
export type FinalDefinition = typeof finals[FinalId]

/** The Colosseum: a ring-out volume and a seat for each pilot. Rumble and Gallery run here. */
export interface FinalVenue {
  center: Vec3
  radius: number
  bottom: number
  top: number
  seats: readonly Seat[]
}

/** A course venue: seats at the start and gates in order. Long Drop also names its launch point and landing line. */
export interface CourseVenue {
  seats: readonly Seat[]
  gates: readonly Vec3[]
}

export interface DropVenue extends CourseVenue {
  /** Distance is measured flat from here. */
  origin: Vec3
  /** Where bots aim the drop: the far end of good ground along the line. */
  aim: Vec3
}

/** The optional final venues a map authors. The Colosseum (`ArenaMap.rumble`) is always there. */
export interface FinalVenues { drop?: DropVenue; gates?: CourseVenue }

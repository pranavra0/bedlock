import { pilotMovement } from '../../shared/movement/pilot'
import { pilotDash } from '../combat/pilot'

/**
 * Rigs: a flight capability installed on the pilot. A pilot carries one at a time, finds them on the map and in
 * supply drops, and drops it on death. No rig means the standard flight model. A rig adds no buttons: it changes
 * what jets and dash are good for.
 *
 * - `rocket` overrides the motor's flight tuning.
 * - `dash` overrides `pilotDash`.
 * - `glide`, `burst` and `tether` switch on a rig mechanic.
 */
export interface RigTuning {
  name: string
  symbol: string
  description: string
  color: number
  rocket: Partial<typeof pilotMovement.rocket>
  dash: Partial<typeof pilotDash>
  glide?: GlideTuning
  burst?: BurstTuning
  tether?: TetherTuning
  hoverHold?: HoverHoldTuning
}

/**
 * Anchor: braking into a hover holds the speed it killed, like the heavy charge does. The next dash, heavy or lunge
 * spends it, so a pilot can stop dead and leave just as fast.
 */
export interface HoverHoldTuning {
  /** Slower than this, a hover holds nothing. */
  minimumSpeed: number
  /** Share of the speed at the start of the hover that is held. */
  store: number
  /** Seconds the held speed lasts after the hover catches it. A faster entry replaces it and restarts the clock. */
  seconds: number
}

/** Kite: off the jets the pilot glides. Turning rotates its speed instead of bleeding it, and diving feeds it. */
export interface GlideTuning {
  /** Gliding needs at least this horizontal speed. Slower, the pilot falls like anyone else. */
  minimumSpeed: number
  /** Gravity share while gliding level. Pitching below `divePitch` dives at full gravity. */
  gravity: number
  divePitch: number
  /** Share of falling speed turned into forward speed every second. */
  diveGain: number
  /** Velocity turn rate (rad/s) toward WASD while gliding. */
  turnRate: number
  /** Horizontal speed lost per second while gliding level. */
  drag: number
}

/** Comet: the dash is one big burst whose speed charges back up between uses. */
export interface BurstTuning {
  minimumSpeed: number
  maximumSpeed: number
  /** Seconds from a burst until the next one is fully charged. */
  charge: number
}

/** Tether: the dash fires a line along the aim. It hooks a pilot or terrain and reels the pilot in, swinging. */
export interface TetherTuning {
  range: number
  /** A pilot within this angle of the aim (radians) is hooked ahead of terrain. */
  cone: number
  /** The line closes at least this fast; sideways speed and gravity are left alone, so the pilot swings. */
  reel: number
  duration: number
  /** A hooked pilot is yanked toward the tether's owner at this speed. */
  yank: number
  /** On release the pilot's speed is multiplied by this. */
  slingshot: number
  /** Hooked to a pilot, the line lets go this close. */
  releaseDistance: number
}

export const rigIds = ['kite', 'anchor', 'tether', 'comet'] as const
export type Rig = typeof rigIds[number]

/** A practice rig stand installs its rig on a pilot this close to it. */
export const rigStandRadius = 1.8

export const isRig = (value: unknown): value is Rig => rigIds.includes(value as Rig)

export const pilotRigs: Record<Rig, RigTuning> = {
  kite: {
    name: 'Kite', symbol: '⟡', color: 0x7fe3c4,
    description: 'No hover. Glide off the jets: dives build speed and turns keep it.',
    // Weaker jets and no hover: altitude is the fuel. Fast turns at speed lose almost nothing.
    rocket: { hover: false, acceleration: 31, softSpeed: 30, maxSpeed: 58, fastTurnRate: 2.6, fastLateral: 0.7, consumption: 40 },
    dash: { burstSpeed: 17 },
    glide: { minimumSpeed: 9, gravity: 0.3, divePitch: -0.3, diveGain: 0.9, turnRate: 2.4, drag: 2 },
  },
  anchor: {
    name: 'Anchor', symbol: '⚓', color: 0xf0a85a,
    description: 'Hovers in place for free and keeps the speed it stopped. Dart or swing out to spend it.',
    // A hummingbird: hover holds altitude at level pitch, stops dead and burns no fuel. Fuel still refills only
    // while the jets are off, so the tank is a budget of darts (about six or seven).
    // Level-ish camera pitches hold altitude. Top speed is low.
    rocket: { hoverBias: 0, hoverDeadzone: 0.3, hoverDrag: 42, hoverFuel: 0, brake: 3, airTurnRate: 7.5, fastTurnRate: 2.4,
      softSpeed: 22, maxSpeed: 38 },
    dash: { burstSpeed: 14, fuelFraction: 0.15, rearmTicks: 5 },
    hoverHold: { minimumSpeed: 6, store: 0.85, seconds: 1.5 },
  },
  tether: {
    name: 'Tether', symbol: '⥉', color: 0xc78cff,
    description: 'Dash fires a line: swing off terrain, or yank a pilot in. Dash again to slingshot.',
    rocket: {},
    dash: { burstSpeed: 15 },
    tether: { range: 34, cone: 0.14, reel: 11, duration: 2.2, yank: 13, slingshot: 1.2, releaseDistance: 3.2 },
  },
  comet: {
    name: 'Comet', symbol: '☄', color: 0xff6f61,
    description: 'One charged burst that crosses the map. Wide turns, high top speed.',
    rocket: { airTurnRate: 3, fastTurnRate: 0.6, fastLateral: 0.15, softSpeed: 34, maxSpeed: 66, acceleration: 40 },
    dash: { fuelFraction: 0.3, rearmTicks: 30, opposingRetention: 0.6 },
    burst: { minimumSpeed: 20, maximumSpeed: 48, charge: 3.5 },
  },
}

const profiles = new WeakMap<typeof pilotMovement, Map<Rig, typeof pilotMovement>>()

/** The motor profile for a rig over a base profile. The same object every call, so the motor sees no change while the rig holds. */
export function rigMovement(rig: Rig | undefined, base = pilotMovement): typeof pilotMovement {
  if (!rig) return base
  let byRig = profiles.get(base)
  if (!byRig) profiles.set(base, byRig = new Map())
  let profile = byRig.get(rig)
  if (!profile) byRig.set(rig, profile = { ...base, rocket: { ...base.rocket, ...pilotRigs[rig].rocket } })
  return profile
}

const dashes = Object.fromEntries(rigIds.map(rig => [rig, { ...pilotDash, ...pilotRigs[rig].dash }])) as Record<Rig, typeof pilotDash>

export function rigDash(rig: Rig | undefined): typeof pilotDash {
  return rig ? dashes[rig] : pilotDash
}

import { pilotMovement } from '../../shared/movement/pilot'
import { pilotDash } from '../combat/pilot'

/**
 * Rigs: a flight capability installed on the pilot. A pilot carries one at a time, finds them on the map and in
 * supply drops, and drops it on death. No rig means the standard flight model.
 *
 * - `rocket` overrides the motor's flight tuning, and `ground` its running and sliding.
 * - `dash` overrides `pilotDash`.
 * - `glide`, `burst`, `tether`, `hoverHold` and `skate` switch on a rig mechanic.
 */
export const relics = ['Crown', 'Heart', 'Wings'] as const
export type Relic = typeof relics[number]
export const legendaryHunt = { chance: 0.18, minimumSpacing: 55, rig: 'seraph' } as const

export interface RigTuning {
  dashVolley?: { model: import('../weapons/pilot').LauncherProjectileModel; offsets: number[]; flight: import('../weapons/projectiles').FlightDefinition }
  name: string
  symbol: string
  description: string
  color: number
  /** Multipliers on growth beyond three stacks. Omitted stats grow at the standard rate. */
  growth?: Partial<Record<'lift' | 'thrust' | 'turn' | 'stride', number>>
  rocket: Partial<typeof pilotMovement.rocket>
  ground?: Partial<GroundTuning>
  dash: Partial<typeof pilotDash>
  glide?: GlideTuning
  burst?: BurstTuning
  tether?: TetherTuning
  hoverHold?: HoverHoldTuning
  skate?: SkateTuning
}

/** The motor's running and sliding tuning, which a rig can override. */
export type GroundTuning = Pick<typeof pilotMovement, 'runSpeed' | 'groundAcceleration' | 'slideFriction' | 'slideSteer'
  | 'slideStartSpeed' | 'slideDownhillStartSpeed' | 'slideEndSpeed'>

export const groundTuningKeys = ['runSpeed', 'groundAcceleration', 'slideFriction', 'slideSteer', 'slideStartSpeed',
  'slideDownhillStartSpeed', 'slideEndSpeed'] as const satisfies readonly (keyof GroundTuning)[]

/**
 * Keel: running faster than its run speed with the stick held along the run, the pilot keeps the speed instead of
 * being slowed back to a run. A ground dash or a landing carries on as a skate, steered by WASD.
 */
export interface SkateTuning {
  /** Speed lost per second while skating above run speed. */
  bleed: number
  /** Velocity turn rate (rad/s) toward WASD while skating. */
  turnRate: number
}

/**
 * Anchor: braking into a hover holds the speed it killed, for a short time. The next dash, heavy or lunge
 * spends it, so a pilot can stop dead and leave just as fast.
 */
export interface HoverHoldTuning {
  /** Slower than this, a hover holds nothing. */
  minimumSpeed: number
  /** Share of the speed removed by the hover brake that is held. */
  store: number
  /** Seconds the held speed lasts after braking. A stronger brake replaces a smaller hold. */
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

/** Tether's terrain grapple pulls toward the anchor while preserving sideways motion. */
export interface TetherTuning {
  range: number
  terrainReach?: number
  terrainCone?: number
  reel: number
  pull: number
  duration: number
  rearm: number
  /** Release adds a capped kick based on tangential swing speed. */
  slingshot: number
  releaseKick: number
  releaseDistance: number
}

export const rigIds = ['kite', 'anchor', 'tether', 'comet', 'keel'] as const
export const allRigIds = [...rigIds, legendaryHunt.rig] as const
export type Rig = typeof allRigIds[number]

/** A practice rig stand installs its rig on a pilot this close to it. */
export const rigStandRadius = 1.8

export const isRig = (value: unknown): value is Rig => allRigIds.includes(value as Rig)

export const pilotRigs: Record<Rig, RigTuning> = {
  seraph: {
    name: 'Seraph', symbol: '✦', color: 0xffcb42,
    description: 'Free hover. Dash to fire a piercing Sun Choir volley at your reticle.',
    rocket: { hoverBias: 0, hoverDeadzone: 0.32, hoverDrag: 50, hoverFuel: 0, consumption: 12,
      acceleration: 98, softSpeed: 48, maxSpeed: 80, fastTurnRate: 4.8, airTurnRate: 9 },
    dash: { fuelFraction: 0.08, rearmTicks: 24 },
    burst: { minimumSpeed: 33, maximumSpeed: 57, charge: 0.9 },
    dashVolley: { model: 'sunLance', offsets: [-0.14, -0.07, 0, 0.07, 0.14],
      flight: { speed: 120, range: 95, radius: 0.34, swordDeflectable: true,
        pierce: { damage: 38, hits: 4, push: 8, pushLift: 0.35, terrainStress: 15, nearMargin: 0.4, delivery: 'ability' } } },
  },
  kite: {
    name: 'Kite', symbol: '⟡', color: 0x7fe3c4,
    description: 'Dive to gain speed. No hover. Strong Lift and Turn, weak Stride.',
    growth: { lift: 1.35, turn: 1.25, thrust: 0.75, stride: 0.6 },
    // Weaker jets and no hover: altitude is the fuel. Fast turns at speed lose almost nothing.
    rocket: { hover: false, acceleration: 43, softSpeed: 26, maxSpeed: 58, fastTurnRate: 2.6, fastLateral: 0.7, consumption: 48 },
    dash: { burstSpeed: 17 },
    glide: { minimumSpeed: 8, gravity: 0.24, divePitch: -0.3, diveGain: 0.9, turnRate: 2.4, drag: 2 },
  },
  anchor: {
    name: 'Anchor', symbol: '⚓', color: 0xf0a85a,
    description: 'Free hover banks speed for darts and swings. Strong Turn, weak Thrust.',
    growth: { turn: 1.4, lift: 1.15, thrust: 0.65, stride: 0.8 },
    // A hummingbird: hover holds altitude at level pitch, stops dead and burns no fuel. Fuel still refills only
    // while the jets are off, so the tank is a budget of darts (about three before Lift).
    // Level-ish camera pitches hold altitude. Top speed is low.
    rocket: { hoverBias: 0, hoverDeadzone: 0.3, hoverDrag: 42, hoverFuel: 0, brake: 3, airTurnRate: 7.5, fastTurnRate: 2.4,
      acceleration: 74, softSpeed: 18, maxSpeed: 38 },
    dash: { burstSpeed: 14, fuelFraction: 0.15, rearmTicks: 5 },
    hoverHold: { minimumSpeed: 6, store: 0.72, seconds: 1.25 },
  },
  tether: {
    name: 'Tether', symbol: '⥉', color: 0xc78cff,
    description: 'Grapple and release to slingshot. Strong Lift and Thrust, weak Stride.',
    growth: { lift: 1.25, thrust: 1.15, turn: 0.8, stride: 0.75 },
    rocket: { capacity: 68, acceleration: 42, airTurnRate: 7, fastTurnRate: 2.8 },
    dash: { burstSpeed: 15 },
    tether: { range: 42, terrainCone: 0.14, reel: 19, pull: 86, duration: 2.2, rearm: 0.34,
      slingshot: 1.2, releaseKick: 6, releaseDistance: 2.8 },
  },
  comet: {
    name: 'Comet', symbol: '☄', color: 0xff6f61,
    description: 'Charge a long burst. Strong Thrust, wide turns even with Turn upgrades.',
    growth: { thrust: 1.3, turn: 0.55, lift: 0.8 },
    rocket: { airTurnRate: 2.6, fastTurnRate: 0.55, fastLateral: 0.1, softSpeed: 42, maxSpeed: 76, acceleration: 68 },
    dash: { fuelFraction: 0.3, rearmTicks: 30, opposingRetention: 0.6 },
    burst: { minimumSpeed: 16, maximumSpeed: 54, charge: 3.5 },
  },
  keel: {
    name: 'Keel', symbol: '⛸', color: 0x5fd0ff,
    description: 'Skate out of ground dashes. Strong Stride, weak Lift. Climb by ramps and wall kicks.',
    growth: { stride: 1.3, turn: 1.15, lift: 0.55, thrust: 0.85 },
    // A small, weak tank that refills fast on the ground. Ramps push harder than the jets do in the air.
    rocket: { capacity: 55, acceleration: 45, rampAcceleration: 82, rampSpeed: 38, groundRefuel: 75, softSpeed: 20, maxSpeed: 42 },
    // Slides keep their speed and start downhill sooner, so a dune face or a street slope pays out.
    ground: { runSpeed: 14, groundAcceleration: 88, slideFriction: 1.4, slideSteer: 6, slideDownhillStartSpeed: 3.5 },
    // A ground dash goes further and costs less than an air one.
    dash: { burstSpeed: 15, groundSpeed: 8, groundFuel: 0.6, fuelFraction: 0.14 },
    skate: { bleed: 3.5, turnRate: 2.6 },
  },
}

const profiles = new WeakMap<typeof pilotMovement, Map<Rig, typeof pilotMovement>>()

/** The motor profile for a rig over a base profile. The same object every call, so the motor sees no change while the rig holds. */
export function rigMovement(rig: Rig | undefined, base = pilotMovement): typeof pilotMovement {
  if (!rig) return base
  let byRig = profiles.get(base)
  if (!byRig) profiles.set(base, byRig = new Map())
  let profile = byRig.get(rig)
  if (!profile) byRig.set(rig, profile = { ...base, ...pilotRigs[rig].ground, rocket: { ...base.rocket, ...pilotRigs[rig].rocket } })
  return profile
}

const dashes = Object.fromEntries(allRigIds.map(rig => [rig, { ...pilotDash, ...pilotRigs[rig].dash }])) as Record<Rig, typeof pilotDash>

export function rigDash(rig: Rig | undefined): typeof pilotDash {
  return rig ? dashes[rig] : pilotDash
}

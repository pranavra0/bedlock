import type { Rig } from '../rigs/pilot'

/**
 * Patches: stackable flight stats found in supply drops and knocked out of pilots in fights (docs/city-trial-spec.md, C3).
 * Each one is felt, and they pull against each other: Weight hits harder and shrugs off launches, but flies
 * worse. The rig decides what Lift, Thrust and Turn do and how many of each kind count. The pilot with the most
 * patches in total becomes the Titan.
 *
 * - Lift, Thrust and Turn read through the rig (`movementPatches`): how much of its trick, how hard it pushes, how
 *   well it steers. With no rig they are a bigger tank, acceleration and top speed, and air turning.
 * - `edge`: share of the blade's reach.
 * - `weight`: body mass, outgoing melee push (`push`), and a share of acceleration (`drag`) and turning (`stiffness`) lost.
 * - `stride`: running, sliding and the grounded dash, on every rig. The caps decide how far a rig can take it.
 * - `drone`: fire rate and magazine size, the way to build toward the gun.
 *
 * Red down-patches take one away and can go below zero to `downFloor`, so a negative Weight is a lighter pilot.
 */
export const patchIds = ['lift', 'thrust', 'turn', 'edge', 'weight', 'stride', 'drone'] as const
export type Patch = typeof patchIds[number]
export type PatchCounts = Record<Patch, number>

export interface PatchTuning { name: string; symbol: string; color: number; describe: string }

export const pilotPatches: Record<Patch, PatchTuning> = {
  lift: { name: 'Lift', symbol: '⇡', color: 0x7fe3e6, describe: "your rig's trick" },
  thrust: { name: 'Thrust', symbol: '»', color: 0xf2b84b, describe: 'how hard your rig pushes' },
  turn: { name: 'Turn', symbol: '↻', color: 0x8ee87a, describe: 'how well your rig steers' },
  edge: { name: 'Edge', symbol: '⟋', color: 0xff8fb1, describe: 'blade reach' },
  weight: { name: 'Weight', symbol: '⬣', color: 0xb9a6ff, describe: 'heavier hits, shorter launches, slower flight' },
  stride: { name: 'Stride', symbol: '⤳', color: 0xe0b36a, describe: 'faster runs, longer slides, cheaper ground dashes' },
  drone: { name: 'Drone', symbol: '⌖', color: 0x6fa8ff, describe: 'fire rate and magazine size' },
}

/** One Edge, Weight, Stride or Drone patch's effect. Shares are fractions of the base value. */
export const patchEffects = {
  edge: { reach: 0.07 },
  weight: { mass: 0.16, push: 0.11, drag: 0.05, stiffness: 0.045, minimumMass: 0.6 },
  /**
   * Run speed added, share of ground acceleration added, share of slide friction removed, grounded dash speed
   * added, and share of the grounded dash's fuel removed.
   */
  stride: { runSpeed: 0.6, groundAcceleration: 0.06, slideFriction: 0.08, minimumSlideFriction: 0.3, dashSpeed: 0.8,
    dashFuel: 0.07, minimumDashFuel: 0.35 },
  /** Share of fire rate added, and rounds added to every magazine. */
  drone: { rate: 0.06, magazine: 1 },
}

/**
 * The movement patches read through the rig (docs/city-trial-spec.md §4b): Lift is how much of the rig's trick,
 * Thrust how hard it pushes, Turn how well it steers. Each entry is one patch's effect, picked by the rig's
 * mechanic rather than its ID, so a new rig built on an existing mechanic reads them the same way. A rig with none
 * of these mechanics, or no rig, reads them as `standard`. A rig swap reinterprets the same pile.
 *
 * Shares are fractions of the rig's value; other numbers add to it. `minimum…` and `maximum…` bound the result.
 */
export const movementPatches = {
  standard: {
    /** Share of the jet tank. Dash costs stay a share of the base tank, so it means more dashes. */
    lift: { capacity: 0.1 },
    /** Share of jet acceleration, and of soft and top speed. */
    thrust: { acceleration: 0.07, topSpeed: 0.045 },
    /** Share of the jets' air turn rates. */
    turn: { turnRate: 0.09 },
  },
  /** Kite. */
  glide: {
    /** Share of the glide's gravity removed. */
    lift: { gravity: 0.1, minimumGravity: 0.15 },
    /** Dive gain added, and share of soft and top speed. */
    thrust: { diveGain: 0.1, topSpeed: 0.03 },
    /** Glide turn rate (rad/s) added, and share of glide drag removed. */
    turn: { turnRate: 0.25, drag: 0.1, minimumDrag: 0.3 },
  },
  /** Anchor. */
  hoverHold: {
    /** Seconds the held hover speed lasts, and share of the dart's fuel cost removed. */
    lift: { seconds: 0.2, dashFuel: 0.08, minimumDashFuel: 0.3 },
    /** Share of the stopped speed held, and dart speed added. */
    thrust: { store: 0.03, maximumStore: 1, burstSpeed: 1 },
    /** Ticks off the dart's rearm. */
    turn: { rearmTicks: 1, minimumRearmTicks: 1 },
  },
  /** Comet. */
  burst: {
    /** Share of the burst's recharge removed. */
    lift: { charge: 0.08, minimumCharge: 0.3 },
    /** Top burst speed added. */
    thrust: { maximumSpeed: 2 },
    /** Fast turn rate (rad/s) added to its wide turns. Comet's Turn cap keeps it low. */
    turn: { fastTurnRate: 0.15 },
  },
  /** Keel. */
  skate: {
    /** Share of slide friction and of the skate's bleed removed. */
    lift: { slideFriction: 0.1, bleed: 0.1, minimum: 0.3 },
    /** Run speed and grounded dash speed added. */
    thrust: { runSpeed: 0.8, dashSpeed: 1 },
    /** Slide steer and skate turn rate (rad/s) added. */
    turn: { slideSteer: 0.8, turnRate: 0.25 },
  },
  /** Tether. */
  tether: {
    /** Line range and seconds the line holds. */
    lift: { range: 3, duration: 0.2 },
    /** Reel speed added, and slingshot multiplier added. */
    thrust: { reel: 1, slingshot: 0.05 },
    /** Hook cone (radians) added. */
    turn: { cone: 0.02 },
  },
}

/**
 * How many of each kind count, by rig. A pilot collects up to the cap; after a rig swap anything over the new cap
 * falls out (`shedOverflow`). The caps are the rig's shape: Comet builds Thrust and Weight, Kite Lift and Turn,
 * Keel Stride. The air rigs take little Stride.
 */
export const patchCaps: Record<Rig | 'standard', PatchCounts> = {
  standard: { lift: 5, thrust: 5, turn: 5, edge: 5, weight: 5, stride: 4, drone: 5 },
  kite: { lift: 7, thrust: 4, turn: 6, edge: 4, weight: 3, stride: 2, drone: 4 },
  anchor: { lift: 5, thrust: 3, turn: 6, edge: 6, weight: 5, stride: 2, drone: 5 },
  tether: { lift: 5, thrust: 5, turn: 4, edge: 5, weight: 7, stride: 3, drone: 4 },
  comet: { lift: 6, thrust: 7, turn: 3, edge: 4, weight: 6, stride: 3, drone: 3 },
  keel: { lift: 6, thrust: 6, turn: 5, edge: 5, weight: 5, stride: 7, drone: 5 },
}

/** A down-patch can push a kind this far below zero. */
export const downFloor = 2

/**
 * How fights move patches.
 * - Gunfire and lights: every `damage` points of hostile damage spill one patch, popped out around the victim.
 * - A launch (heavy or punish) knocks `launch.count` out along the launch line, so whoever chases the launch
 *   collects them. A spike drives `spike.count` straight down to the ground under the victim.
 * - A parry steals `parry` straight into the parrier's hands (spilled toward it when it is at the cap).
 * - A death spills `deathShare` of what is carried (rounded up), or `bountyShare` from a pilot on a bounty streak,
 *   and clears its down-patches.
 * - Loaded pilots leak: past `leak.carried` patches the damage per spill shrinks in proportion
 *   (`damage × carried / max(carried, total)`), and every `leak.knockPer` carried adds one to a launch or spike.
 * Loose patches fly under `gravity` with `drag` until they land; pilots can catch them in the air.
 * - The blade bats a loose patch: a light toward the crosshair at `bat.light` (plus `bat.lift` upward), a heavy
 *   along the swing at `bat.heavy`. Only the batter can collect it for `bat.hold` seconds. A successful parry
 *   pulls every loose patch within `parryPull` into the parrier's hands.
 */
export const patchSpill = {
  damage: 30, deathShare: 0.5, bountyShare: 0.75,
  leak: { carried: 8, knockPer: 10 },
  bat: { light: 18, heavy: 30, lift: 2, hold: 0.3, radius: 0.6, height: 0.4 },
  parryPull: 4,
  pop: { speed: 6, lift: 7 },
  launch: { count: 2, speed: 17, spread: 3 },
  spike: { count: 3, speed: 26, spread: 2.5 },
  parry: 1,
  gravity: 20, drag: 0.7,
}

export const isPatch = (value: unknown): value is Patch => patchIds.includes(value as Patch)

export const noPatches = (): PatchCounts => ({ lift: 0, thrust: 0, turn: 0, edge: 0, weight: 0, stride: 0, drone: 0 })

export const patchTotal = (patches: PatchCounts) => patchIds.reduce((sum, id) => sum + patches[id], 0)

/** Patches a pilot carries that can spill: the positive ones. */
export const spillable = (patches: PatchCounts) => patchIds.reduce((sum, id) => sum + Math.max(0, patches[id]), 0)

export const patchCap = (rig: Rig | undefined, patch: Patch) => patchCaps[rig ?? 'standard'][patch]

/** What a patch does, for the HUD: "Thrust: acceleration and top speed". */
export function patchSummary(patch: Patch, down = false) {
  const { name, describe } = pilotPatches[patch]
  return name + (down ? ' down' : '') + ' · ' + describe
}

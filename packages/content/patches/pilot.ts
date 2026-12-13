import type { Rig } from '../rigs/pilot'

/**
 * Patches: stackable flight stats found in supply drops and knocked out of pilots in fights.
 * Each one is felt, and they pull against each other: Weight hits harder and shrugs off launches, but flies
 * worse. The rig decides what Lift, Thrust and Turn do and how many of each kind count. The pilot with the most
 * patches in total ranks the scramble.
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
  drone: { name: 'Drone', symbol: '⌖', color: 0x6fa8ff, describe: 'grows your gun: new forms at 3 and 6' },
}

/**
 * The All patch: rare rainbow loot that adds one of every kind, up to the rig's caps. It lives in big crates and
 * dropship capsules, and once collected it is just seven patches, so it spills as seven.
 */
export const allPatch = { name: 'All', describe: 'one of every kind' }

/**
 * The one stat each kind visibly moves, on every rig. A fresh pilot is deliberately
 * weak, as in City Trial: with none of a kind it flies at `floor` of the rig's value, and each patch adds `step`, so
 * a capped kind is about twice the rig's value and a build plays like a different game. Down-patches can push a
 * stat below the floor, never below `minimum`.
 * - Thrust: cruise, ramp and top speed, plus `acceleration` per patch so the speed is reachable.
 * - Lift: the jet tank. Turn: air turning, slow and fast. Stride: run speed. Edge: blade reach.
 */
export const patchHeadlines = {
  thrust: { floor: 0.72, step: 0.21, acceleration: 0.1 },
  lift: { floor: 0.7, step: 0.22 },
  turn: { floor: 0.8, step: 0.18 },
  stride: { floor: 0.8, step: 0.22 },
  edge: { floor: 0.85, step: 0.19 },
  minimum: 0.5,
}

/** A headline kind's multiplier at a count. */
export function headline(kind: 'thrust' | 'lift' | 'turn' | 'stride' | 'edge', count: number) {
  const { floor, step } = patchHeadlines[kind]
  return Math.max(patchHeadlines.minimum, floor + count * step)
}

/**
 * What a kind costs, so builds pull apart instead of only climbing.
 * - Thrust: share of fast turning and fast sideways thrust lost per patch. A speed build carves wide.
 * - Weight: share of extra fuel burned per patch. Heavy builds fly in shorter hops.
 * - Lift: share of body mass lost per patch. Floaty builds are launched farther.
 */
export const patchCosts = {
  thrust: { fastTurn: 0.07, minimum: 0.4 },
  weight: { fuel: 0.07, minimum: 0.5 },
  lift: { mass: 0.06, minimum: 0.6 },
}

/** One Weight, Stride or Drone patch's effect beyond the headline. Shares are fractions of the base value. */
export const patchEffects = {
  /** `drag` is the share of jet acceleration lost; `body` is the visual body scale added: a heavy pilot looks heavy. */
  weight: { mass: 0.2, push: 0.15, drag: 0.04, stiffness: 0.045, minimumMass: 0.6, body: 0.06 },
  /**
   * Share of ground acceleration added, share of slide friction removed, grounded dash speed added, and share of
   * the grounded dash's fuel removed. Run speed is the headline.
   */
  stride: { groundAcceleration: 0.085, slideFriction: 0.14, minimumSlideFriction: 0.3, dashSpeed: 1,
    dashFuel: 0.09, minimumDashFuel: 0.35, downhillEntry: 0.5, minimumDownhillEntry: 2.5, slideSteer: 0.35 },
  /** Share of fire rate added, and rounds added to every magazine. */
  drone: { rate: 0.06, magazine: 1 },
}

/**
 * Cap moments: a kind at the rig's cap unlocks one signature behavior.
 * - Weight, the body check: moving faster than `minimumSpeed`, touching a pilot or a loose body shoves it along your
 *   line (no damage), harder the faster you go, and crates burst on contact at any speed.
 * - Thrust, the wake: near top speed (`topShare` of the jets' soft speed), passing within `radius` of a pilot buffets
 *   it sideways off your line.
 * The same pilot can't be shoved again for `rehit`.
 */
export const capMoments = {
  weight: { minimumSpeed: 7, radius: 1.1, impulse: 14, perSpeed: 0.7, maximum: 34, lift: 0.3, rehit: 0.5 },
  thrust: { topShare: 0.75, radius: 3.8, impulse: 11, lift: 0.25, rehit: 0.8 },
}

/**
 * The movement patches read through the rig: Lift is how much of the rig's trick,
 * Thrust how hard it pushes, Turn how well it steers. Each entry is one patch's effect, picked by the rig's
 * mechanic rather than its ID, so a new rig built on an existing mechanic reads them the same way. A rig with none
 * of these mechanics, or no rig, reads them as `standard`. A rig swap reinterprets the same pile.
 *
 * Shares are fractions of the rig's value; other numbers add to it. `minimum…` and `maximum…` bound the result.
 * These sit on top of the headline stats every rig gets (`patchHeadlines`): speed, tank, turning and run speed.
 * Every patch counts fully: stacks are linear, so a capped kind is a big change.
 */
export const movementPatches = {
  standard: {
    /** Share of sideways thrust kept at speed added per Turn, so a rig-less Turn build strafes at speed. */
    turn: { fastLateral: 0.04, maximumFastLateral: 0.42 },
  },
  /** Kite. */
  glide: {
    /** Share of the glide's gravity removed. */
    lift: { gravity: 0.18, minimumGravity: 0.26, minimumSpeed: 0.75, speedFloor: 7.5 },
    /** Dive gain added. */
    thrust: { diveGain: 0.17 },
    /** Glide turn rate (rad/s) added, and share of glide drag removed. */
    turn: { turnRate: 0.45, drag: 0.16, minimumDrag: 0.3 },
  },
  /** Anchor. */
  hoverHold: {
    /** Seconds the held hover speed lasts, and share of the dart's fuel cost removed. */
    lift: { seconds: 0.32, dashFuel: 0.13, minimumDashFuel: 0.55 },
    /** Share of the stopped speed held, and dart speed added. */
    thrust: { store: 0.05, maximumStore: 1, burstSpeed: 1.7 },
    /** Ticks off the dart's rearm. */
    turn: { rearmTicks: 1.6, minimumRearmTicks: 2 },
  },
  /** Comet. */
  burst: {
    /** Share of the burst's recharge removed. */
    lift: { charge: 0.14, minimumCharge: 0.45 },
    /** Top burst speed added. */
    thrust: { maximumSpeed: 3.4 },
    /** Fast turn rate (rad/s) added to its wide turns. Comet's Turn cap keeps it low. */
    turn: { fastTurnRate: 0.15 },
  },
  /** Keel. */
  skate: {
    /** Share of slide friction and of the skate's bleed removed. */
    lift: { slideFriction: 0.17, bleed: 0.17, minimum: 0.3 },
    /** Run speed and grounded dash speed added. */
    thrust: { runSpeed: 1.35, dashSpeed: 1.7 },
    /** Slide steer and skate turn rate (rad/s) added. */
    turn: { slideSteer: 1.3, turnRate: 0.42 },
  },
  /** Tether. */
  tether: {
    /** Line range and seconds the line holds. */
    lift: { range: 4.5, duration: 0.32 },
    /** Reel speed added, and slingshot multiplier added. */
    thrust: { reel: 1.7, slingshot: 0.085 },
    /** Extra terrain reach and a wider terrain search in radians. */
    turn: { terrainReach: 3, terrainCone: 0.085 },
  },
}

/**
 * How many of each kind count, by rig. A pilot collects up to the cap; after a rig swap anything over the new cap
 * falls out (`shedOverflow`). The caps are the rig's shape: Comet builds Thrust and Weight, Kite Lift and Turn,
 * Keel Stride. The air rigs take little Stride.
 */
export const patchCaps: Record<Rig | 'standard', PatchCounts> = {
  standard: { lift: 6, thrust: 6, turn: 6, edge: 6, weight: 6, stride: 5, drone: 8 },
  kite: { lift: 8, thrust: 5, turn: 7, edge: 5, weight: 4, stride: 3, drone: 5 },
  anchor: { lift: 6, thrust: 4, turn: 7, edge: 7, weight: 6, stride: 3, drone: 8 },
  tether: { lift: 6, thrust: 6, turn: 5, edge: 6, weight: 8, stride: 4, drone: 5 },
  comet: { lift: 7, thrust: 8, turn: 4, edge: 5, weight: 7, stride: 4, drone: 4 },
  seraph: { lift: 8, thrust: 8, turn: 8, edge: 8, weight: 8, stride: 8, drone: 8 },
  keel: { lift: 7, thrust: 7, turn: 6, edge: 6, weight: 6, stride: 8, drone: 6 },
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
 *   redirects nearby loose patches toward the parrier for a catch.
 */
export const patchSpill = {
  damage: 55, deathShare: 0.35, bountyShare: 0.6,
  leak: { carried: 8, knockPer: 10 },
  bat: { light: 18, heavy: 30, lift: 2, hold: 0.3, radius: 0.6, height: 0.4 },
  parryPull: { radius: 4, speed: 16, catchDelay: 0.08 },
  pop: { speed: 6, lift: 7 },
  launch: { count: 1, speed: 17, spread: 3 },
  spike: { count: 2, speed: 26, spread: 2.5 },
  parry: 1,
  gravity: 20, drag: 0.7,
}

export const isPatch = (value: unknown): value is Patch => patchIds.includes(value as Patch)

export const noPatches = (): PatchCounts => ({ lift: 0, thrust: 0, turn: 0, edge: 0, weight: 0, stride: 0, drone: 0 })

export const patchTotal = (patches: PatchCounts) => patchIds.reduce((sum, id) => sum + patches[id], 0)

/** Patches a pilot carries that can spill: the positive ones. */
export const spillable = (patches: PatchCounts) => patchIds.reduce((sum, id) => sum + Math.max(0, patches[id]), 0)

export const patchCap = (rig: Rig | undefined, patch: Patch) => patchCaps[rig ?? 'standard'][patch]

const handlingNotices = {
  standard: { lift: 'More fuel between landings', thrust: 'Accelerate harder and carry more speed', turn: 'Carve a tighter return arc' },
  kite: { lift: 'Glide lower and at slower speeds', thrust: 'Build more speed in the dive', turn: 'Glide through tighter turns' },
  anchor: { lift: 'Hold braking speed longer and dart for less fuel', thrust: 'Bank more braking speed and dart faster', turn: 'Turn tighter and ready the next dart sooner' },
  comet: { lift: 'Recharge the burst sooner', thrust: 'Hit a faster burst on the straight', turn: 'Hold a tighter arc at speed' },
  tether: { lift: 'Reach farther and stay on the line longer', thrust: 'Reel faster and slingshot harder', turn: 'Catch terrain from a wider approach' },
  seraph: { lift: 'Extend flight', thrust: 'Dash faster', turn: 'Carve tighter turns' },
  keel: { lift: 'Keep more speed in slides and skates', thrust: 'Build a faster ground approach', turn: 'Keep the slide through tighter corners' },
} satisfies Record<Rig | 'standard', Record<'lift' | 'thrust' | 'turn', string>>

export function patchSummary(patch: Patch, down = false, rig?: Rig) {
  const { name, describe } = pilotPatches[patch]
  const note = !down && (patch === 'lift' || patch === 'thrust' || patch === 'turn') ? handlingNotices[rig ?? 'standard'][patch]
    : !down && patch === 'stride' && rig === 'keel' ? 'Enter downhill slides earlier and carry them farther' : describe
  return name + (down ? ' down' : '') + ' · ' + note
}

export const milestoneCount = 3
export const milestones = {
  lift: { name: 'Sky step', lift: 13, push: 4 },
  stride: { name: 'Sprint', ticks: 48, multiplier: 1.65, pulse: 15, entryShare: .65 },
  turn: { name: 'Reversal', minimum: 8, alignment: -0.94 },
  thrust: { name: 'Sonic boom', speed: 32, reset: 24,
    blast: { radius: 7, impulse: 22, damage: 0, terrainStress: 0, cue: 'overdrive', impulseFalloff: true } },
  weight: { name: 'Crater', fallSpeed: 17,
    blast: { radius: 6, impulse: 25, lift: .55, damage: 22, terrainStress: 90, cue: 'seismic',
      delivery: 'melee', impulseFalloff: true } },
  edge: { name: 'Moon cutter', tankShare: 1,
    flight: { speed: 48, range: 52, radius: .78, swordDeflectable: true,
      pierce: { damage: 30, push: 12, hits: 4, terrainStress: 20, nearMargin: .3, pushLift: .25 } } },
} as const

/**
 * The Prism: a bright orb that drifts high over the arena. Whoever lands the hit that breaks it
 * receives its power. It hovers out of reach of the ground and shies from pilots, so it is fought
 * over in the air.
 */
export const prismRules = {
  /** When a Prism enters, and how soon after one breaks: the `prism` entry in `events.ts`. */
  health: 220,
  radius: 1.05,
  mass: 1.6,
  /** Cruise speed and how hard it steers back toward its course after a hit. */
  speed: 6.5, accel: 9,
  /** Height above the ground it keeps to, and the ceiling of the arena. */
  altitude: { min: 8, max: 20 }, ceiling: 62,
  /** Seconds between new waypoints. */
  wander: 4.5,
  /** Pilots inside `radius` push it away; it drifts off rather than sitting still for a melee. */
  shy: { radius: 7, strength: 7 },
  /** It enters from the sky this high above its first waypoint. */
  entry: 40,
  blade: prismBlade(),
}

/**
 * How the Prism answers the blade, mirroring air melee on pilots. A light holds it in the air for the
 * combo, a heavy launches it, and a heavy aimed down spikes it into the ground where it lies stunned.
 */
function prismBlade() {
  return {
    /** A light freezes it in place, refreshed by each light up to `cap`; then it slips away for `rest`. */
    hang: { duration: 0.6, cap: 1.8, rest: 0.8, drift: 0.4, damping: 0.4 },
    /** Small nudge along the blade on a light, so the combo carries it a little. */
    lightPush: 2.4,
    /** A heavy launches it along the aim. Steering stays weak for `carry` so the throw travels. */
    launch: { push: 30, carry: 0.55 },
    /** A heavy aimed down drives it into the ground at this impulse. */
    spike: { push: 46, reaction: 1.6 },
    /** Spiked into the ground it lies pinned. A heavy pops it back up; otherwise it rises after `duration`. */
    down: { duration: 2.2, popup: 26 },
  }
}

export type BladeReactionTuning = ReturnType<typeof prismBlade>

export type PowerId = keyof typeof powers

/**
 * Orbital Barrage: three strikes the holder aims with the crosshair and calls with T anywhere it can see.
 * Each one marks its target, lands `delay` later, and burns a shaft through the whole island. The core
 * kills; the edge throws pilots outward.
 */
export const orbitalBarrage = {
  name: 'Orbital Barrage', card: 'Orbital', shape: 'sphere' as const, color: '#ff5a44',
  charges: 3,
  /** Seconds between calls. */
  cooldown: 0.6,
  delay: 2.6,
  /** The farthest terrain the crosshair can call a strike on. */
  range: 520,
  /** Radius of the shaft burned through every floor and structure. */
  hole: 7.5,
  core: { radius: 12, damage: 260, floor: 0.35, impulse: 10, lift: 0.5 },
  /** The outer wave launches pilots outward without damage, strongest at the rim of the core. */
  launch: { radius: 26, impulse: 34, lift: 0.8 },
  /** Holes per round; strikes after this still blast but cut no more terrain. */
  holeLimit: 32,
}

export const blackHole = {
  name: 'Black Hole', card: 'Black Hole', shape: 'torus' as const, color: '#c48aff', charges: 1, cooldown: 0,
  speed: 54, range: 42, clearance: 2.5,
  duration: 5, growth: 3.6, initialRadius: 4, radius: 40,
  grip: 10, speedIn: 45, swirl: 23, ring: 3, eject: 78, lift: 0.72,
}

export const powers = { orbital: orbitalBarrage, blackHole }
export const powerRotation = Object.keys(powers) as PowerId[]

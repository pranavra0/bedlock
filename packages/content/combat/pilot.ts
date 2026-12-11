/** A batted flight leaves at its own speed times `boost`, within these limits, toward the batter's aim. */
export const swordDeflection = { minimumSpeed: 18, maximumSpeed: 240, boost: 1.1, flightLimit: 2, propImpulse: 12 }

export const pilotLaunchHealthBonus = 0.6

export const pilotDash = {
  burstSpeed: 19,
  fuelFraction: 0.16,
  rearmTicks: 9,
  opposingRetention: 0.25,
  /** A grounded dash adds this speed, and costs this share of the usual fuel. */
  groundSpeed: 0,
  groundFuel: 1,
}

/**
 * Heavy charge. When an airborne heavy shows its preparation the pilot stops: it keeps `keep` of its velocity
 * and holds `store` of its speed. Through the rest of the charge it hangs in place, gravity off and any new speed
 * bleeding by `damping` per tick. On release the held speed throws the pilot along the strike and counts as
 * approach for `swordMomentum`. A dash feint during the charge spends it instead.
 */
export const heavyCharge = {
  /** Slower than this (the `swordMomentum` threshold), the charge still hangs but holds nothing. */
  minimumSpeed: 4,
  store: 0.9,
  keep: 0.05,
  damping: 0.35,
  /** The hold outlasts the release by this much, so a late frame never drops it. */
  slack: 0.1,
}

/** Holding through the normal heavy windup buys more travel with thrust fuel. */
export const heavyFuelCharge = {
  /** Fraction of the base tank spent per second. */
  fuelPerSecond: 0.86,
  /** Extra travel per base tank spent. */
  distancePerTank: 14,
}

/** A heavy or lunge that misses keeps its speed: no whiff slowdown, and air turns run `turnScale` faster for `duration`. */
export const whiffCarry = {
  duration: 0.4,
  turnScale: 2.2,
}

/**
 * Parry, Deadlock-style: a long melee window, a crushing stun for the parried attacker and a harsh price for a whiff.
 * Bullets caught early in the window fly back at the shooter.
 * Success staggers the attacker, stops it nearly dead and hands its closing speed to the defender,
 * held for the next heavy, lunge or dash. It also marks the attacker for the defender's punish.
 */
export const parryTuning = {
  /** Melee hits are parried for this long after the press. */
  active: 0.75,
  /** Shots are only caught and returned in the opening of the window. */
  bullets: 0.2,
  /** A whiffed parry's cooldown from the press. */
  cooldown: 5,
  /** A successful parry refunds the cooldown down to this delay from the press. */
  repeatDelay: 0.3,
  /**
   * A parry that catches nothing leaves the pilot open: blade and dash locked, thrust reduced like a parry.
   * Any melee hit on an open pilot is a punish. Gunfire still works.
   */
  open: 1,
  successRecovery: 0.05,
  /** Attacker stun: blade, drone fire, dash, parry and jets locked, steering reduced. The defender's guaranteed punish. */
  stagger: 2.75,
  staggerSteering: 0.35,
  /** The parried attacker keeps this share of its velocity, then a small `shove` along its approach keeps them apart. */
  attackerKeep: 0.1,
  shove: 3,
  /** Share of the attacker's closing speed the defender holds for its next heavy, lunge or dash. */
  steal: 1,
  stealHold: 0.6,
  /** Extra reach and full aim assist for the defender's strike against the staggered attacker. */
  punishReach: 0.9,
}

/**
 * Movement during committed actions. Velocity always carries; these scale new thrust and how sharply it can turn.
 * Recovery ticks run from the end of the active swing.
 */
export const pilotAttackMovement = {
  heavyRecoveryTicks: 18,
  heavyHitRecoveryTicks: 5,
  heavyWhiffRecoveryTicks: 22,
  parryRecoveryTicks: 4,
  heavy: { thrust: 0.45, lateral: 0.35 },
  parry: { thrust: 0.6, lateral: 0.45 },
  /** Aiming down sights trades some lateral thrust authority for precision. */
  sights: { thrust: 1, lateral: 0.75 },
}

export const launchTuning = {
  maximumImpulse: 24,
  resistance: 0.36,
  repeatedScale: 0.32,
  recovery: 0.14,
  steering: 0.3,
}

export const pilotLaunch = {
  recovery: 0.27,
  steering: 0.18,
  /** After this share of the launch reaction, a dash can redirect the flight at a higher fuel cost. */
  dashAfter: 0.5,
  dashFuelScale: 1.5,
}

/**
 * Air melee. A melee hit on an airborne pilot hangs the victim, and the attacker if it is airborne too:
 * horizontal speed damps toward `drift`, vertical speed settles and each hit bobs them up, but every control keeps working.
 */
export const pilotHang = {
  /** Outlasts the light's repeat, so a string of lights holds without a gap where gravity takes over. */
  duration: 0.55,
  /** Each further light hit refreshes the hang at this share of the previous refresh. */
  refreshScale: 1,
  /** Total hang per exchange. After it, a new exchange needs this rest or a landing. */
  cap: 1.7,
  rest: 0.6,
  /** Horizontal speed the hang lets through; speed above it bleeds off by `damping` per tick. */
  drift: 2.5,
  damping: 0.3,
  /** Hanging pilots don't sink: gravity is off and vertical speed settles by this share per tick. */
  gravity: 0,
  settle: 0.14,
  /** Each hang hit bobs both pilots up at this speed, so a string of lights climbs a touch instead of sinking. */
  lift: 1.8,
  /** Share of fuel capacity given back to each hanging pilot on every hang hit. */
  fuel: 0.06,
}

/**
 * A heavy aimed this far below horizontal at an airborne pilot is a spike: the victim is driven down along the aim.
 * Landing while still spiked knocks the victim down. A tech (dash) before landing clears it.
 */
export const pilotSpike = {
  pitch: 25 * Math.PI / 180,
  /** How long the spike reaction lasts if the victim never lands. */
  reaction: 1.4,
  /** Driven speed along the aim, before health scaling and repeated-launch resistance. */
  push: 22,
}

/** A knocked-down pilot can't swing, jet or fire. After `getUp` a dash stands it early. */
export const pilotKnockdown = {
  duration: 0.5,
  getUp: 0.25,
}

/** A batted flight leaves at its own speed times `boost`, within these limits, toward the batter's aim. */
export const swordDeflection = { minimumSpeed: 18, maximumSpeed: 240, boost: 1.1, flightLimit: 2, propImpulse: 12 }

export const pilotLaunchHealthBonus = 0.6

export const pilotDash = {
  /** A dash press waits briefly through a short movement commitment or rearm edge. */
  inputBuffer: 0.12,
  burstSpeed: 19,
  fuelFraction: 0.16,
  rearmTicks: 9,
  opposingRetention: 0.25,
  /** A grounded dash adds this speed, and costs this share of the usual fuel. */
  groundSpeed: 0,
  groundFuel: 1,
}

export const pilotHealth = 185

/** Holding through the tell banks planar braking and settles the pilot into a charged stance. */
export const heavyCharge = {
  keep: 0.75,
  brake: 14,
  fullBrake: 62,
  gravity: 0.36,
  settle: 0.13,
  minimumRelease: 15,
  maximumRelease: 27,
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
  turnScale: 1.8,
}

export const parryTuning = {
  /** A near-ready parry press waits briefly for its action lock or cooldown to clear. */
  buffer: 0.12,
  /** Melee hits are parried for this long after the press. */
  active: 0.75,
  /** Shots are only caught and returned in the opening of the window. */
  bullets: 0.2,
  /** A whiffed parry's cooldown from the press. */
  cooldown: 5,
  /** A successful parry refunds the cooldown down to this delay from the press. */
  repeatDelay: 0.3,
  /** A missed parry leaves the pilot open: blade and dash are locked, thrust is reduced. */
  open: 1,
  successRecovery: 0.05,
  /** The attacker is locked out, and exposed to a guaranteed punish, for this long. */
  stagger: 2.75,
  staggerSteering: 0.35,
  /** The parried attacker keeps little speed; its approach is returned as a shove. */
  attackerKeep: 0.1,
  shove: 3,
  /** Share of the attacker's closing speed held for the next heavy, lunge or dash. */
  steal: 1,
  stealHold: 0.6,
  /** Extra reach and aim assistance against the staggered attacker. */
  punishReach: 0.9,
}

/** A confirmed play refunds this share of the pilot's unpatched tank. */
export const airCombatFuel = { fraction: 0.06, interval: 1.1 }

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
  dashFuelScale: 1.25,
}

/** Air lights pop both pilots up, brake them toward a slow drift and refresh the combo hang. */
export const pilotHang = {
  duration: 0.55,
  refreshScale: 1,
  cap: 1.7,
  rest: 0.6,
  drift: 2.5,
  damping: 0.3,
  gravity: 0,
  settle: 0.14,
  lift: 1.8,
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

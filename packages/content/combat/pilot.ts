/** A batted flight leaves at its own speed times `boost`, within these limits, toward the batter's aim. */
export const swordDeflection = { minimumSpeed: 18, maximumSpeed: 240, boost: 1.1, flightLimit: 2, propImpulse: 12 }

export const pilotLaunchHealthBonus = 0.6

export const pilotDash = {
  burstSpeed: 19,
  fuelFraction: 0.16,
  rearmTicks: 9,
  opposingRetention: 0.25,
}

/**
 * Parry beats a committed heavy or lunge. A plain light strike or gunfire beats the parrying pilot.
 * Success staggers the attacker and marks it for the defender's guaranteed punish.
 */
export const parryTuning = {
  active: 0.38,
  cooldown: 1.7,
  /** A successful parry refunds the cooldown down to this delay from the press. */
  repeatDelay: 0.3,
  /**
   * A parry that catches nothing leaves the pilot open: blade and dash locked, thrust reduced like a parry.
   * Any melee hit on an open pilot is a punish. Gunfire still works.
   */
  open: 0.6,
  successRecovery: 0.05,
  /** Attacker stagger: blade, drone fire, dash, parry and jets locked, steering reduced. */
  stagger: 0.8,
  staggerSteering: 0.35,
  /**
   * The parried attacker is batted back along its own approach. Its closing speed is cancelled, then it leaves at
   * `shove` plus `shoveScale` of that speed, up to `maximumShove`, which keeps it inside punish range.
   */
  shove: 3,
  shoveScale: 0.12,
  maximumShove: 6,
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

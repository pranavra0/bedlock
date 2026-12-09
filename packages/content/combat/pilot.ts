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
  /** A parry that catches nothing locks the blade, but not the drone. */
  whiffBlade: 0.45,
  successRecovery: 0.05,
  /** Attacker stagger: blade, drone fire, dash and parry locked, steering reduced. */
  stagger: 0.55,
  staggerSteering: 0.35,
  /** A small weak shove keeps the attacker inside punish range. */
  shove: 5,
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

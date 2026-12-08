export const swordDeflection = { minimumSpeed: 18, maximumSpeed: 60, flightLimit: 2, propImpulse: 12 }

export const pilotLaunchHealthBonus = 0.6

export const pilotDash = {
  burstSpeed: 18,
  fuelFraction: 0.15,
  rearmTicks: 9,
  opposingRetention: 0.25,
}

/**
 * Parry beats a committed heavy or lunge. A plain light strike or gunfire beats the parrying pilot.
 * Success staggers the attacker and marks it for the defender's guaranteed punish.
 */
export const parryTuning = {
  active: 0.25,
  cooldown: 1.2,
  repeatDelay: 0.25,
  /** A parry that catches nothing locks the blade, but not the drone. */
  whiffBlade: 0.5,
  successRecovery: 0.05,
  /** Attacker stagger: blade, drone fire and parry locked, steering reduced. */
  stagger: 0.6,
  staggerSteering: 0.35,
  /** A small weak shove keeps the attacker inside punish range. */
  shove: 5,
  /** Extra reach and full aim assist for the defender's strike against the staggered attacker. */
  punishReach: 0.9,
}

export const pilotAttackMovement = {
  heavyRecoveryTicks: 20,
  heavyWhiffRecoveryTicks: 24,
  parryRecoveryTicks: 4,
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
  reboundWindow: 0.65,
}

/** A tumbling pilot that slams into a wall without teching is pinned there. */
export const pilotWallPin = {
  normalYLimit: 0.25,
  minimumInwardSpeed: 14,
  duration: 0.45,
}

export const pilotWallRebound = {
  bufferTicks: 9,
  normalYLimit: 0.25,
  minimumInwardSpeed: 11,
  tangentialRetention: 0.80,
  restitution: 0.82,
  maximumOutwardSpeed: 16,
}

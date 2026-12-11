import { pilotMovement } from '../../shared/movement/pilot'

/**
 * The Titan owns the ground and drags everything down to it. It flies on the pilot's jets and dash, wall jumps, and Pounces.
 * Fast acceleration, hard friction and heavy gravity give it snappy, bounding arcs instead of floaty ones.
 */
export const titanMovement = {
  ...pilotMovement,
  radius: 1.18, standingHeight: 6.4, crouchingHeight: 5.9, headshots: false, mass: 7, propulsionResistance: 0.72,
  crouchWithoutSlide: true, crouchSpeed: 5.5, runSpeed: 17, groundAcceleration: 140, groundFriction: 40,
  airDrag: 0, airSpeed: 14, airAcceleration: 40, airMomentumLimit: 60, gravity: 48, jumpHeight: 7,
  // Preserve the Titan's original vector jets and hover, independently of ordinary pilot altitude control.
  rocket: { ...pilotMovement.rocket, verticalResponse: 0, hoverClimb: 16, hoverDeadzone: 0, hoverBias: 0.2,
    acceleration: 168, rampAcceleration: 136, rampSpeed: 24, maxSpeed: 60, mantle: false, slide: false,
    softSpeed: 35, airTurnRate: 3.5, fastTurnRate: 3.5, fastLateral: 1, brake: 1, consumption: 31, airRefuel: 13, refuelDelay: 0.5,
    hoverDrag: 30,
    plungeDescent: 48, plungeGlideDescent: 14, plungeForwardSpeed: 10, recoverySeconds: 0.22 },
  plungeAcceleration: 64,
}

/**
 * LMB: a wide, fast sweep that kills most pilots outright and ignores armor. A survivor is launched far and
 * loses all its jet fuel. Shots caught inside the arc are batted back at their shooter. The lunge carries the
 * Titan forward, so chained swings are a way to travel.
 */
export const titanSmash = {
  damage: 200, reach: 5.5, halfAngle: 55 * Math.PI / 180, sweepRadius: 0.8,
  windup: 0.12, active: 0.12, interval: 0.55, lunge: 9, impulse: 24, lift: 0.5,
  /** A pilot who parries the swing survives and is thrown this hard. The Titan is locked for `parryLock`. */
  parryLock: 0.25, parryLaunch: 26,
  /** Flights inside this range of the Titan's chest, and inside the arc, are batted back. */
  batReach: 7,
}

/**
 * RMB: hold to aim a leap at the crosshair, release to go. Range grows with the hold. Two charges, each
 * recharging on its own. Pouncing again just after landing keeps the horizontal speed: the rebound.
 * The landing is a shockwave scaled by fall speed. Touching a pilot in flight grabs it.
 */
export const titanPounce = {
  charges: 2, recharge: 2, fullHold: 0.3, tapRange: 0.25, maxFlat: 35, maxRise: 20, maxDrop: 40, aimReach: 70,
  apex: 1.2, apexPerMeter: 0.05, reboundWindow: 0.15, reboundBonus: 3, maxSpeed: 60,
  /** The share of horizontal speed kept through a landing. The rebound uses the speed carried into it. */
  landingGrip: 0.35,
  landing: {
    minSpeed: 8, maxSpeed: 32, radius: 6, bonusRadius: 4, damage: 35, bonusDamage: 55,
    impulse: 12, bonusImpulse: 10, lift: 0.55,
  },
  /** Landing a pounce while holding a pilot drives it into the ground. */
  spike: { damage: 170, bounce: 9, radius: 8, impulse: 18, lift: 0.6 },
}

/** A pilot caught by a pounce is held at the Titan's hands until thrown, rescued, or the hold runs out. */
export const titanGrip = {
  duration: 2, rescueDamage: 150, rescuePop: 9,
  reach: 1.6, carryHeight: 0.62,
  throwSpeed: 40, throwLift: 0.12, autoThrowSpeed: 26,
  /** A thrown body bounces off terrain and bowls over whoever it hits. */
  thrownDuration: 1.4, restitution: 0.55, stopSpeed: 6, contactRadius: 0.9,
  bowlDamage: 45, bowlImpulse: 20, impactDamage: 30,
}

/**
 * R: the meter fills from damage taken (a `damageFraction` of maximum health fills it). After a short windup every
 * pilot in range loses its jets, can't refuel for `jetLock` and is pushed down. The Titan surges and its
 * pounce charges refill.
 */
export const titanRoar = {
  damageFraction: 0.4, windup: 0.3, radius: 16, jetLock: 2.5, downward: 16,
  duration: 5, acceleration: 1.25, outgoingImpulse: 1.2, strongImpulseResistance: 0.5, mobilityProgress: 3,
}

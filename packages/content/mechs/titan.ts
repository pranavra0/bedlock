import { pilotMovement } from '../../shared/movement/pilot'

export const titanMovement = {
  ...pilotMovement,
  radius: 1.18, standingHeight: 6.4, crouchingHeight: 5.9, headshots: false, mass: 7, propulsionResistance: 0.72,
  crouchWithoutSlide: true, crouchSpeed: 5.5, runSpeed: 12, groundAcceleration: 60, groundFriction: 24,
  airSpeed: 12, airAcceleration: 22, airMomentumLimit: 60, gravity: 12, jumpHeight: 9,
  rocket: { ...pilotMovement.rocket, maxSpeed: 60, mantle: false, wallJump: false, slide: false,
    plungeDescent: 48, plungeGlideDescent: 14, plungeForwardSpeed: 10, recoverySeconds: 0.22 },
  plungeAcceleration: 64,
}

export const titanStrike = {
  damage: 125, reach: 5.5, halfAngle: 50 * Math.PI / 180, sweepRadius: 0.7,
  windup: 0.12, active: 0.12, interval: 0.85, lunge: 2, impulse: 16, parryLock: 0.25,
  empowered: {
    interval: 12, damage: 160, blast: {
      cue: 'seismic', radius: 5, damage: 45, impulse: 8, terrainStress: 0, lift: 0.3,
      impulseFalloff: true, normalizeImpulse: true, delivery: 'melee',
    },
  },
} as const

export const titanCharge = {
  windup: 0.18, speed: 55, active: 0.48, maxActive: 0.55, cooldown: 4,
  exitRatio: 0.6, recovery: 0.25, damage: 65, impulse: 20, terrainStress: 120,
}

export const titanLeap = { count: 1, lift: 14, push: 7 }

export const titanSlam = {
  cooldown: 3, minDrop: 2, minSpeed: 14, maxSpeed: 48, reach: 3,
  radius: 7, bonusRadius: 4, damage: 50, bonusDamage: 60, stress: 100, bonusStress: 120,
  impulse: 12, bonusImpulse: 8, lift: 0.55,
}

export const titanOverdrive = {
  damageFraction: 0.30, duration: 6, acceleration: 1.25, outgoingImpulse: 1.2,
  strongImpulseResistance: 0.5, mobilityProgress: 3,
  blast: {
    cue: 'overdrive', radius: 7, damage: 0, impulse: 10, terrainStress: 0, lift: 0.35,
    impulseFalloff: true, normalizeImpulse: true,
  },
} as const

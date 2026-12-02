import { pilotMovement } from './pilot'

export const mechMovement = { ...pilotMovement, radius: 1.18, standingHeight: 6.4, crouchingHeight: 5.9,
  mass: 7, propulsionResistance: 0.72,
  crouchSpeed: 5.5, runSpeed: 9, groundAcceleration: 44, groundFriction: 24, airSpeed: 9,
  gravity: 12, jumpHeight: 1.8, airAcceleration: 10, airMomentumLimit: 28,
  rocket: { ...pilotMovement.rocket, capacity: 100, aimedFlight: false, consumption: 40, groundRefuel: 28, airRefuel: 12,
    acceleration: 38, rampAcceleration: 38, softSpeed: 22, maxSpeed: 34, slide: false, mantle: false, wallJump: false } }

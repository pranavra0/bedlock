import { movementTuning } from './tuning'

export const pilotMovement = {
  ...movementTuning,
  runSpeed: 8,
  gravity: 12,
  jumpHeight: 49 / 24,
  airAcceleration: 11,
  airMomentumLimit: 42,
  groundSnap: 0.14,
  rocket: {
    capacity: 100,
    consumption: 40,
    refuelDelay: 0.5,
    groundRefuel: 35,
    airRefuel: 8,
    acceleration: 34,
    softSpeed: 24,
    maxSpeed: 42,
    swordBrake: 0.42,
    plungeSpeed: 25,
    plungeSeconds: 1.4,
    recoverySeconds: 0.48,
    slide: false,
    mantle: false,
    wallJump: false,
  },
}

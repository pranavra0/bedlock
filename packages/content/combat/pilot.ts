export const pilotLaunchHealthBonus = 0.6

export const pilotMovementCancel = {
  windowTicks: 20,
  jetInputBufferTicks: 7,
  swordRecoveryTicks: 20,
  heavyWhiffRecoveryTicks: 24,
  parryRecoveryTicks: 21,
  jetBurstSpeed: 5,
  jetFuelFraction: 0.10,
  grappleFuelFraction: 0.10,
  emergencyFuelFraction: 0.08,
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

export const pilotWallRebound = {
  bufferTicks: 9,
  normalYLimit: 0.25,
  minimumInwardSpeed: 11,
  tangentialRetention: 0.80,
  restitution: 0.82,
  maximumOutwardSpeed: 16,
}

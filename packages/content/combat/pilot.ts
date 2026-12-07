export const swordDeflection = { minimumSpeed: 18, maximumSpeed: 60, flightLimit: 2, propImpulse: 12 }

export const pilotLaunchHealthBonus = 0.6

export const pilotDash = {
  burstSpeed: 18,
  pursuitBurstSpeed: 32,
  fuelFraction: 0.15,
  pursuitFuelFraction: 0.07,
  rearmTicks: 9,
  pursuitTicks: 24,
  bufferTicks: 7,
  opposingRetention: 0.25,
}

export const pilotAttackMovement = {
  heavyRecoveryTicks: 20,
  heavyWhiffRecoveryTicks: 24,
  parryRecoveryTicks: 21,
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
  emergencyFuelFraction: 0.08,
}

export const pilotWallRebound = {
  bufferTicks: 9,
  normalYLimit: 0.25,
  minimumInwardSpeed: 11,
  tangentialRetention: 0.80,
  restitution: 0.82,
  maximumOutwardSpeed: 16,
}

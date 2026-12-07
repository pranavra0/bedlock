export const hardware = {
  thrusters: { name: 'Vector Thrusters', acceleration: 0.12, turnRate: 0.15 },
  reservoir: { name: 'Expanded Reservoir', capacity: 15 },
  capacitor: { name: 'Rapid Capacitor', recovery: 0.2 },
  chassis: { name: 'Reinforced Chassis', health: 10, maxHealth: 120 },
  dampers: { name: 'Inertial Dampers', resistance: 0.10 },
  actuators: { name: 'Impact Actuators', impulse: 0.10 },
}

export const firmware = {
  pursuit: { name: 'Pursuit', fuelScale: 0.65 },
  elastic: { name: 'Elastic', tangentialRetention: 0.94, restitution: 0.9 },
  slipstream: { name: 'Slipstream', durationTicks: 36, retention: 0.8 },
  aftershock: { name: 'Aftershock', speed: 14, minimumDrop: 3, radius: 4, strength: 7 },
  ricochet: { name: 'Ricochet', restitution: 0.8, maximumAgeTicks: 180 },
  reclaimer: { name: 'Reclaimer', perMagazineFuel: 16, maximumFuel: 25 },
  resonance: { name: 'Resonance', speedScale: 1.2 },
  overclock: { name: 'Overclock', startupScale: 0.65 },
}

export type Hardware = keyof typeof hardware
export type Firmware = keyof typeof firmware
export const hardwareIds = Object.keys(hardware) as Hardware[]
export const firmwareIds = Object.keys(firmware) as Firmware[]

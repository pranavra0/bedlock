export const hardwarePrices = [100, 150] as const
export const firmwarePrice = 125

export const hardware = {
  thrusters: { name: 'Vector Thrusters', short: 'Thrusters', acceleration: 0.12, turnRate: 0.15,
    description: ['+12% jet acceleration and +15% jet turning.', '+24% jet acceleration and +30% jet turning.'] },
  reservoir: { name: 'Expanded Reservoir', short: 'Reservoir', capacity: 15,
    description: ['+15 fuel capacity.', '+30 fuel capacity.'] },
  capacitor: { name: 'Rapid Capacitor', short: 'Capacitor', recovery: 0.2,
    description: ['+20% fuel regeneration.', '+40% fuel regeneration.'] },
  chassis: { name: 'Reinforced Chassis', short: 'Chassis', health: 10,
    description: ['+10 max HP.', '+20 max HP.'] },
  dampers: { name: 'Inertial Dampers', short: 'Dampers', resistance: 0.10,
    description: ['Take 10% less strong impulse from enemies.', 'Take 20% less strong impulse from enemies.'] },
  actuators: { name: 'Impact Actuators', short: 'Actuators', impulse: 0.10,
    description: ['Deal 10% more impulse to enemies.', 'Deal 20% more impulse to enemies.'] },
}

export const firmware = {
  pursuit: { name: 'Pursuit', fuelScale: 0.65,
    description: 'Empowered dashes cost 35% less fuel.' },
  elastic: { name: 'Elastic', tangentialRetention: 0.94, restitution: 0.9,
    description: 'Timed wall rebounds retain more speed.' },
  slipstream: { name: 'Slipstream', durationTicks: 36, retention: 0.8,
    description: 'Retain more speed while steering for 0.6 s after deliberately releasing Grapple in midair.' },
  aftershock: { name: 'Aftershock', speed: 14, radius: 4, strength: 7,
    description: 'Land at 14 units/s downward or faster to push enemies and loose objects within 4 units. Push is strongest at the center.' },
  ricochet: { name: 'Ricochet', restitution: 0.8, maximumAgeTicks: 180,
    description: 'Eligible rockets and projectiles bounce once off terrain before their normal impact.' },
  reclaimer: { name: 'Reclaimer', perMagazineFuel: 16, maximumFuel: 25,
    description: 'Sacrifice a card to restore 16 fuel per magazine of remaining ammo, up to 25 fuel.' },
  resonance: { name: 'Resonance', speedScale: 1.2,
    description: 'Sword-deflected projectiles travel 20% faster, up to their speed cap.' },
  overclock: { name: 'Overclock', reloadScale: 0.65,
    description: 'Sacrifice a card to shorten your next card-weapon reload by 35%. Holds one charge.' },
}

export type Hardware = keyof typeof hardware
export type Firmware = keyof typeof firmware
export const hardwareIds = Object.keys(hardware) as Hardware[]
export const firmwareIds = Object.keys(firmware) as Firmware[]
export const isHardware = (id: unknown): id is Hardware => typeof id === 'string' && Object.hasOwn(hardware, id)
export const isFirmware = (id: unknown): id is Firmware => typeof id === 'string' && Object.hasOwn(firmware, id)

import type { FlightDefinition } from '../weapons/projectiles'

export const gear = {
  smoke: { label: 'Smoke', charges: 3, duration: 9, radius: 3.4 },
  flash: { label: 'Flash', charges: 3, duration: 2.1, radius: 7 },
  chaff: { label: 'Chaff', charges: 3, duration: 6, radius: 4.2 },
  cloak: { label: 'Cloak', charges: 2, duration: 8 },
  snare: { label: 'Alarm decoy', charges: 3, duration: 15, radius: 4.2 },
  pulse: { label: 'Heartbeat', charges: 5, duration: 1, radius: 15 },
  tag: { label: 'Tracker dart', charges: 3, duration: 22, radius: 5 },
  camera: { label: 'Remote camera', charges: 2, duration: 85, radius: 2.6 },
  flare: { label: 'Flare', charges: 4, duration: 16, radius: 7 },
  taser: { label: 'Taser', charges: 3, duration: 2.15, radius: 4.3 },
  mine: { label: 'Mine', charges: 3, duration: 160, radius: 4.2 },
  camnet: { label: 'Security feed', charges: 0, duration: 0 },
  finder: { label: 'Trip sensor', charges: 3, duration: 100, radius: 4 },
  mask: { label: 'Respirator', charges: 3, duration: 10 },
  pack: { label: 'Supply pack', charges: 2, duration: 50, radius: 1.6 },
  frag: { label: 'Frag', charges: 4, duration: 0, radius: 4.9 },
} as const
export type Gear = keyof typeof gear
export const kits = {
  spy: ['smoke', 'flash', 'chaff', 'cloak', 'snare', 'pulse', 'tag', 'camera'],
  merc: ['finder', 'frag', 'flare', 'taser', 'mine', 'camnet', 'mask', 'pack'],
} as const satisfies Record<string, readonly Gear[]>
export type Role = keyof typeof kits
export const mercWeapons = {
  rifle: { label: 'Carbine', magazine: 15, reserve: 60, delay: .17, reload: 1.8, damage: 34, range: 43, kick: .032, model: 'smg' },
  smg: { label: 'SMG', magazine: 24, reserve: 96, delay: .09, reload: 1.55, damage: 20, range: 27, kick: .016, model: 'smg' },
  shotgun: { label: 'Shotgun', magazine: 6, reserve: 24, delay: .66, reload: 2.1, damage: 21, range: 15, kick: .073, model: 'shotgun' },
} as const
export type MercWeapon = keyof typeof mercWeapons
export type Loadout = { spy: Gear[]; merc: Gear[]; weapon: MercWeapon }
export const defaultKit: Loadout = {
  spy: ['smoke', 'flash', 'chaff', 'camera'],
  merc: ['finder', 'frag', 'flare', 'camnet'],
  weapon: 'rifle',
}
export function readLoadout(raw: unknown): Loadout {
  const spec = raw && typeof raw === 'object' ? raw as Partial<Loadout> : {}
  const slots = (role: Role) => {
    const pool: readonly Gear[] = kits[role]
    const selected = Array.isArray(spec[role]) ? spec[role].slice(0, 8).filter((id) => pool.includes(id)) : []
    return [...new Set([...selected, ...defaultKit[role]])].slice(0, 4)
  }
  const weapon = typeof spec.weapon === 'string' && Object.hasOwn(mercWeapons, spec.weapon) ? spec.weapon : 'rifle'
  return { spy: slots('spy'), merc: slots('merc'), weapon }
}
export const equipmentRules = {
  deployReach: 3.6,
  fuse: .72,
  arming: .65,
  decoyInterval: 1.5,
  tagRange: 20,
  cameraRange: 13,
  cameraGas: 5,
  mineDamage: 115,
  fragDamage: 138,
  poisonTime: 7,
  poisonDamage: 12,
  resupply: 1,
  scanFov: .76,
  detectionDuration: 2.5,
  signalDuration: 3,
}
export const throwable: FlightDefinition = {
  speed: 12.8, radius: .11, gravity: 13, terrainOnly: true,
  bounce: { restitution: .45, tangentialLoss: true, minimumLift: .04 },
}

interface WeaponDefinition {
  name: string
  damage: number
  rate: number
  magazine: number
  reload: number
  price: number
  spread: number
  recoil: number
  range: number
  falloff: number
  pellets: number
  delivery: 'hitscan' | 'rocket'
}

export const pilotWeapons = {
  rifle: { name: 'Rifle', damage: 9, rate: 8, magazine: 24, reload: 1.6, price: 0,
    spread: 0.013, recoil: 0.008, range: 100, falloff: 35, pellets: 1, delivery: 'hitscan' },
  smg: { name: 'SMG', damage: 6, rate: 12, magazine: 32, reload: 1.5, price: 120,
    spread: 0.022, recoil: 0.006, range: 60, falloff: 15, pellets: 1, delivery: 'hitscan' },
  shotgun: { name: 'Shotgun', damage: 7, rate: 1.2, magazine: 6, reload: 2, price: 150,
    spread: 0.083, recoil: 0.035, range: 38, falloff: 9, pellets: 8, delivery: 'hitscan' },
  precision: { name: 'Precision rifle', damage: 42, rate: 1.1, magazine: 5, reload: 2.1, price: 200,
    spread: 0.003, recoil: 0.046, range: 155, falloff: 75, pellets: 1, delivery: 'hitscan' },
  launcher: { name: 'Rocket launcher', damage: 55, rate: 0.9, magazine: 3, reload: 2.2, price: 200,
    spread: 0.009, recoil: 0.03, range: 105, falloff: 0, pellets: 1, delivery: 'rocket' },
} satisfies Record<string, WeaponDefinition>

export type PilotWeapon = keyof typeof pilotWeapons
export type SecondaryWeapon = Exclude<PilotWeapon, 'rifle'>
export const rocketTuning = { speed: 28, radius: 10, sweepRadius: 0.12, selfScale: 0.45, impulse: 20}
export const swordTuning = {
  damage: 30, reach: 2.7, sweepRadius: 0.34, halfArc: 0.94, active: 0.115, buffer: 0.18,
  lunge: 0.17, lungeTicks: 4, repeat: 0.55, lightWindup: 0.10, heavyCue: 0.065, heavyWindup: 0.45,
  heavyDamage: 48, heavyReach: 3.2, heavyActive: 0.32, heavyLunge: 0.45, heavyLungeTicks: 18, heavyWhiff: 0.24,
  lightPush: 4, heavyPush: 14,
}

export const secondaryWeapons = ['smg', 'shotgun', 'precision', 'launcher'] as const satisfies readonly SecondaryWeapon[]
export const isSecondaryWeapon = (weapon: unknown): weapon is SecondaryWeapon =>
  secondaryWeapons.some(candidate => candidate === weapon)

import type { ExplosionDefinition, FlightDefinition } from './projectiles'

interface WeaponStats {
  name: string
  damage: number
  rate: number
  magazine: number
  reload: number
  spread: number
  recoil: number
  range: number
  falloff: number
  pellets: number
}

export type LauncherProjectileModel = 'shell'

type WeaponDefinition = WeaponStats & ({ delivery: 'hitscan' }
  | { delivery: 'projectile'; flight: FlightDefinition; projectileModel?: LauncherProjectileModel })

const launcherStats = { damage: 55, range: 105 }
export const launcherFlight = {
  speed: 28, radius: 0.12, range: launcherStats.range, swordDeflectable: true, firmwareRicochet: true,
  blast: { damage: launcherStats.damage, radius: 10, selfScale: 0.45, impulse: 20, terrainStress: 75,
    cue: 'launcher', lift: 0.42, impulseFalloff: true },
} satisfies FlightDefinition

export const permanentWeapon = 'pistol'

export const pilotWeapons = {
  // Provisional handling and ballistics use the starting rifle baseline.
  [permanentWeapon]: { name: 'Pistol', damage: 7, rate: 4, magazine: 12, reload: 1.4,
    spread: 0.013, recoil: 0.008, range: 100, falloff: 35, pellets: 1, delivery: 'hitscan' },
  rifle: { name: 'Rifle', damage: 9, rate: 8, magazine: 24, reload: 1.6,
    spread: 0.013, recoil: 0.008, range: 100, falloff: 35, pellets: 1, delivery: 'hitscan' },
  smg: { name: 'SMG', damage: 6, rate: 12, magazine: 32, reload: 1.5,
    spread: 0.022, recoil: 0.006, range: 60, falloff: 15, pellets: 1, delivery: 'hitscan' },
  shotgun: { name: 'Shotgun', damage: 7, rate: 1.2, magazine: 6, reload: 2,
    spread: 0.083, recoil: 0.035, range: 38, falloff: 9, pellets: 8, delivery: 'hitscan' },
  precision: { name: 'Precision rifle', damage: 42, rate: 1.1, magazine: 5, reload: 2.1,
    spread: 0.003, recoil: 0.046, range: 155, falloff: 75, pellets: 1, delivery: 'hitscan' },
  launcher: { ...launcherStats, name: 'Rocket launcher', rate: 0.9, magazine: 3, reload: 2.2,
    spread: 0.009, recoil: 0.03, falloff: 0, pellets: 1, delivery: 'projectile', flight: launcherFlight },
  revolver: { name: 'Revolver', damage: 31, rate: 2.2, magazine: 6, reload: 1.7,
    spread: 0.0045, recoil: 0.038, range: 110, falloff: 48, pellets: 1, delivery: 'hitscan' },
  pipe: { name: 'Pipe launcher', damage: 46, rate: 1.1, magazine: 4, reload: 2.25,
    spread: 0.01, recoil: 0.032, range: 105, falloff: 0, pellets: 1, delivery: 'projectile', projectileModel: 'shell',
    flight: { speed: 19, radius: 0.17, gravity: 16, duration: 2.3, swordDeflectable: true, reportFlight: true,
      bounce: { restitution: 0.65, minimumLift: 2.2, tangentialLoss: true }, detonateOnExpiry: true,
      blast: { damage: 46, radius: 7, selfScale: 0.45, impulse: 16, terrainStress: 55,
        cue: 'launcher', lift: 0.38, impulseFalloff: true } } },

} satisfies Record<string, WeaponDefinition>

export type PilotWeapon = keyof typeof pilotWeapons
export const swordTuning = {
  damage: 30, reach: 2.7, sweepRadius: 0.34, halfArc: 0.94, active: 0.115, buffer: 0.18,
  lunge: 0.17, lungeTicks: 4, repeat: 0.55, lightWindup: 0.10, heavyCue: 0.20, heavyWindup: 0.45,
  heavyDamage: 48, heavyReach: 3.2, heavyActive: 0.32, heavyLunge: 0.45, heavyLungeTicks: 18, heavyWhiff: 0.24,
  lightPush: 4, heavyPush: 18,
}

// Provisional approach-speed bonuses for the pilot sword.
export const swordMomentum = {
  minimumSpeed: 4, fullBonusSpeed: 24,
  light: { lungeBonus: 0.25, impulseBonus: 0.35 },
  heavy: { lungeBonus: 0.40, impulseBonus: 0.50 },
}
const momentumSpeedRange = swordMomentum.fullBonusSpeed - swordMomentum.minimumSpeed
if (!Number.isFinite(momentumSpeedRange) || momentumSpeedRange <= 0) {
  throw new RangeError('Sword full bonus speed must exceed minimum approach speed by a finite amount')
}

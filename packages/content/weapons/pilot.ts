import type { FlightDefinition } from './projectiles'

interface WeaponStats {
  name: string
  rate: number
  spread: number
  recoil: number
  /** Flat aim range for the lane trace. Flights carry their own range. */
  range: number
  pellets: number
  magazine: number
  /** Seconds to refill the magazine. */
  reload: number
  /** Spare magazines carried with the weapon. */
  reserve: number
  /** Store price in credits. */
  price: number
}

export type LauncherProjectileModel = 'bolt'

type WeaponDefinition = WeaponStats & { flight: FlightDefinition; projectileModel?: LauncherProjectileModel }

const launcherStats = { damage: 55, range: 105 }
export const launcherFlight = {
  speed: 28, radius: 0.12, range: launcherStats.range, swordDeflectable: true,
  blast: { damage: launcherStats.damage, radius: 10, selfScale: 0.45, impulse: 20, terrainStress: 75,
    cue: 'launcher', lift: 0.42, impulseFalloff: true },
} satisfies FlightDefinition

/**
 * A drone bolt: a fast, sword-deflectable projectile with distance falloff and headshots.
 * The server advances a new bolt by the shooter's latency against rewound poses.
 */
export function boltFlight(damage: number, { speed = 140, radius = 0.12, range = 100, falloff = 35, floor = 0.4,
  hits = 1, push = 0, terrainStress = damage * 0.46 } = {}): FlightDefinition {
  return { speed, radius, range, swordDeflectable: true,
    pierce: { damage, push, hits, terrainStress, nearMargin: 0.4, delivery: 'weapon',
      falloff: { start: falloff, floor }, headshot: 1.35 } }
}

export const permanentWeapon = 'pistol'

/**
 * The five pilot weapons. Handling, magazines and reloads start from Bedlock's earlier tuning (`23a4456`);
 * SideArms' own statistics are unverified. `reserve` counts spare magazines, and the pistol's reserve never runs out.
 */
export const pilotWeapons = {
  [permanentWeapon]: { name: 'Pistol', rate: 4, spread: 0.013, recoil: 0.008, range: 100, pellets: 1,
    magazine: 12, reload: 1.4, reserve: Infinity, price: 0,
    projectileModel: 'bolt', flight: boltFlight(9) },
  smg: { name: 'SMG', rate: 12, spread: 0.022, recoil: 0.006, range: 60, pellets: 1,
    magazine: 32, reload: 1.5, reserve: 2, price: 120,
    projectileModel: 'bolt', flight: boltFlight(6, { speed: 150, range: 60, falloff: 15 }) },
  shotgun: { name: 'Shotgun', rate: 1.2, spread: 0.083, recoil: 0.035, range: 38, pellets: 7,
    magazine: 6, reload: 2, reserve: 2, price: 150,
    projectileModel: 'bolt', flight: boltFlight(7, { speed: 110, range: 38, falloff: 9, floor: 0.45 }) },
  sniper: { name: 'Sniper', rate: 1.1, spread: 0.003, recoil: 0.046, range: 155, pellets: 1,
    magazine: 5, reload: 2.1, reserve: 1, price: 200,
    projectileModel: 'bolt', flight: boltFlight(40, { speed: 230, radius: 0.16, range: 155, falloff: 75, hits: 2, push: 4 }) },
  launcher: { name: 'Rocket launcher', rate: 0.9, spread: 0.009, recoil: 0.03, range: launcherStats.range, pellets: 1,
    magazine: 3, reload: 2.2, reserve: 1, price: 200, flight: launcherFlight },
} satisfies Record<string, WeaponDefinition>

export type PilotWeapon = keyof typeof pilotWeapons
export const weaponIds = Object.keys(pilotWeapons) as PilotWeapon[]
/** Weapons that appear as loot and in the store. The pistol is every pilot's spawn weapon. */
export const fieldWeapons = weaponIds.filter(id => id !== permanentWeapon)
export const isWeapon = (value: unknown): value is PilotWeapon => typeof value === 'string' && Object.hasOwn(pilotWeapons, value)
/** Two weapon slots. A pickup at capacity replaces the selected weapon. */
export const weaponSlots = 2
export const weaponSwitchSeconds = 0.2
export const swordTuning = {
  damage: 26, reach: 3.4, sweepRadius: 0.34, halfArc: 0.94, active: 0.115, buffer: 0.18,
  lunge: 0.17, lungeTicks: 4, repeat: 0.5, lightWindup: 0.10, heavyCue: 0.20, heavyWindup: 0.35,
  heavyDamage: 44, heavyReach: 3.8, heavyActive: 0.32, heavyLunge: 0.45, heavyLungeTicks: 18, heavyWhiff: 0.24,
  lightPush: 4, heavyPush: 18,
}

/**
 * Tap Q with a target in the cone to dash-strike toward it along a locked direction.
 * The cone is measured from the camera, so it matches what the player sees.
 * At full approach bonus (see `swordMomentum`) the acquisition range grows by `momentumRange`.
 */
export const swordLungeTuning = {
  range: 7, momentumRange: 3, halfAngle: 14 * Math.PI / 180,
  /** The lunge stops this far short of the target's chest. */
  stopDistance: 1.7,
  travel: 0.18,
  /** A lunge that connects with nothing locks the blade and dash. */
  whiffLock: 0.3,
}

/** A heavy launches along the camera aim, clamped to a cone around the default launch line. */
export const heavyLaunch = { halfAngle: 35 * Math.PI / 180, lift: 0.25 }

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

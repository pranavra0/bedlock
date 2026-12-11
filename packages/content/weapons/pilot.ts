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
  magazineGrowth?: number
  /** Seconds to refill the magazine. */
  reload: number
  /** Spare magazines carried with the weapon. */
  reserve: number
  /** Impulse on the shooter, opposite the aim, per shot. */
  kick?: number
}

export type LauncherProjectileModel = 'bolt'

export type WeaponDefinition = WeaponStats & { flight: FlightDefinition; projectileModel?: LauncherProjectileModel }

const launcherStats = { damage: 60, range: 110 }
/**
 * Physical ordnance: fast enough for direct aerial fights, slow enough to read, dodge and bat back.
 * A direct hit lands full damage and a stronger shove. Splash falls off quickly from the center.
 */
export const launcherFlight = {
  speed: 52, radius: 0.22, range: launcherStats.range, swordDeflectable: true,
  blast: { damage: launcherStats.damage, radius: 8.5, selfScale: 0.32, impulse: 21, terrainStress: 75,
    cue: 'launcher', lift: 0.38, impulseFalloff: true, directImpulse: 1.3, selfImpulse: 0.75 },
} satisfies FlightDefinition

/**
 * A drone bolt: a fast, sword-deflectable projectile with distance falloff and headshots.
 * The server advances a new bolt by the shooter's latency against rewound poses.
 */
export function boltFlight(damage: number, { speed = 190, radius = 0.12, range = 100, falloff = 35, floor = 0.4,
  hits = 1, push = 0, pushLift = 0, fuelOnReturn, terrainStress = damage * 0.46 }: { speed?: number; radius?: number; range?: number; falloff?: number; floor?: number;
    hits?: number; push?: number; pushLift?: number; fuelOnReturn?: false; terrainStress?: number } = {}): FlightDefinition {
  return { speed, radius, range, swordDeflectable: true,
    pierce: { damage, push, hits, terrainStress, nearMargin: 0.4, delivery: 'weapon', ...(pushLift && { pushLift }), ...(fuelOnReturn === false && { fuelOnReturn }),
      falloff: { start: falloff, floor }, headshot: 1.35 } }
}

export const permanentWeapon = 'pistol'

/**
 * The five pilot weapons. Handling, magazines and reloads start from Bedlock's earlier tuning (`23a4456`);
 * SideArms' own statistics are unverified. `reserve` counts spare magazines, and the pistol's reserve never runs out.
 */
export const pilotWeapons = {
  [permanentWeapon]: { name: 'Pistol', rate: 4.5, spread: 0.004, recoil: 0.007, range: 100, pellets: 1,
    magazine: 12, reload: 1.3, reserve: Infinity,
    projectileModel: 'bolt', flight: boltFlight(9) },
  smg: { name: 'SMG', rate: 12, spread: 0.011, recoil: 0.0045, range: 60, pellets: 1,
    magazine: 32, reload: 1.5, reserve: 2,
    projectileModel: 'bolt', flight: boltFlight(6, { speed: 175, range: 60, falloff: 18 }) },
  // A two-shell blaster: each blast shoves the target hard and kicks the shooter back.
  shotgun: { name: 'Shotgun', rate: 2.2, spread: 0.068, recoil: 0.04, range: 38, pellets: 7,
    magazine: 2, magazineGrowth: 0, reload: 1.5, reserve: 5, kick: 10,
    projectileModel: 'bolt', flight: boltFlight(7, { speed: 150, range: 38, falloff: 9, floor: 0.45, push: 4.4, pushLift: 0.35, fuelOnReturn: false }) },
  sniper: { name: 'Sniper', rate: 1.1, spread: 0.002, recoil: 0.05, range: 155, pellets: 1,
    magazine: 5, magazineGrowth: 1, reload: 2.1, reserve: 1,
    projectileModel: 'bolt', flight: boltFlight(40, { speed: 320, radius: 0.16, range: 155, falloff: 75, hits: 2, push: 4 }) },
  launcher: { name: 'Rocket launcher', rate: 1.05, spread: 0.004, recoil: 0.034, range: launcherStats.range, pellets: 1,
    magazine: 4, magazineGrowth: 1, reload: 2.2, reserve: 1, flight: launcherFlight },
} satisfies Record<string, WeaponDefinition>

export type PilotWeapon = keyof typeof pilotWeapons
export const weaponIds = Object.keys(pilotWeapons) as PilotWeapon[]
/** Weapons that appear as loot and in the store. The pistol is every pilot's spawn weapon. */
export const fieldWeapons = weaponIds.filter(id => id !== permanentWeapon)
export const isWeapon = (value: unknown): value is PilotWeapon => typeof value === 'string' && Object.hasOwn(pilotWeapons, value)
/** Two weapon slots. A pickup at capacity replaces the selected weapon. */
export const weaponSlots = 2
export const weaponSwitchSeconds = 0.2
/**
 * Sword timing. A light is a fast frontal sweep. A heavy has a vulnerable preparation (from `heavyCue`),
 * an irreversible commitment (`heavyCommit`), contact at `heavyWindup` and a real recovery.
 */
export const swordTuning = {
  damage: 26, buffer: 0.18, repeat: 0.42, lightWindup: 0.08, active: 0.16,
  lunge: 0.17, lungeTicks: 4,
  heavyCue: 0.10, heavyCommit: 0.26, heavyWindup: 0.48,
  heavyDamage: 44, heavyActive: 0.22, heavyLunge: 0.45, heavyLungeTicks: 12, heavyWhiff: 0.3,
  /** A dash before the commitment point cancels the heavy. The blade stays locked for this long. */
  feintLock: 0.35,
  lightPush: 4, heavyPush: 18,
}

/**
 * The blade's contact volume, measured from the chest. Light sweeps wide and flat, heavy chops tall.
 * Angles are half-widths in radians around the swing direction. Airborne pilots reach further up and down.
 */
export const swordVolume = {
  light: { reach: 3.9, radius: 0.5, halfWidth: 1.15, halfHeight: 0.6, airHalfHeight: 1.05 },
  heavy: { reach: 4.4, radius: 0.55, halfWidth: 0.82, halfHeight: 1.2, airHalfHeight: 1.3 },
  /** Bodies this close (flat) connect anywhere in the front half. */
  closeRange: 1.3,
}

/**
 * Tap the blade with a target near the crosshair and out of strike reach to lunge at it.
 * The lunge ignites in place, then travels at `speed` toward a predicted intercept. It steers toward
 * the target only during the first `guidance` share of travel, then locks its line.
 * At full approach bonus (see `swordMomentum`) the acquisition range grows by `momentumRange`.
 */
export const swordLungeTuning = {
  range: 8, momentumRange: 4, halfAngle: 22 * Math.PI / 180,
  /** The lunge stops this far short of the target's chest. */
  stopDistance: 1.6,
  ignition: 0.08,
  speed: 27,
  maxTravel: 0.36,
  guidance: 0.4,
  /** Radians per tick the guided line can turn. */
  turnRate: 0.05,
  /** Seconds of target velocity used to lead the intercept, and the furthest lead allowed. */
  lead: 0.2, leadLimit: 2.2,
  /** A lunge that connects with nothing locks the blade and dash. */
  whiffLock: 0.35,
}

/** A heavy launches along the camera aim, clamped to a cone around the default launch line. */
export const heavyLaunch = { halfAngle: 55 * Math.PI / 180, lift: 0.25 }

// Approach speed adds displacement and shove, never damage.
export const swordMomentum = {
  minimumSpeed: 4, fullBonusSpeed: 24,
  light: { lungeBonus: 0.25, impulseBonus: 0.35 },
  heavy: { lungeBonus: 0.40, impulseBonus: 0.50 },
}
const momentumSpeedRange = swordMomentum.fullBonusSpeed - swordMomentum.minimumSpeed
if (!Number.isFinite(momentumSpeedRange) || momentumSpeedRange <= 0) {
  throw new RangeError('Sword full bonus speed must exceed minimum approach speed by a finite amount')
}

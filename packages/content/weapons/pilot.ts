import type { ExplosionDefinition, FlightDefinition } from './projectiles'

interface WeaponStats {
  name: string
  rate: number
  spread: number
  recoil: number
  /** Flat aim range for the lane trace. Flights carry their own range. */
  range: number
  pellets: number
}

export type LauncherProjectileModel = 'shell' | 'bolt'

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

export const pilotWeapons = {
  [permanentWeapon]: { name: 'Bolt', rate: 4, spread: 0.013, recoil: 0.008, range: 100, pellets: 1,
    projectileModel: 'bolt', flight: boltFlight(9) },
  rifle: { name: 'Hook bolts', rate: 7, spread: 0.013, recoil: 0.008, range: 100, pellets: 1,
    projectileModel: 'bolt', flight: boltFlight(8, { speed: 150 }) },
  shotgun: { name: 'Scatter', rate: 1.2, spread: 0.083, recoil: 0.035, range: 38, pellets: 7,
    projectileModel: 'bolt', flight: boltFlight(7, { speed: 110, range: 38, falloff: 9, floor: 0.45 }) },
  precision: { name: 'Rail', rate: 1.1, spread: 0.003, recoil: 0.046, range: 155, pellets: 1,
    projectileModel: 'bolt', flight: boltFlight(40, { speed: 230, radius: 0.16, range: 155, falloff: 75, hits: 2, push: 4 }) },
  launcher: { name: 'Rocket', rate: 0.9, spread: 0.009, recoil: 0.03, range: launcherStats.range, pellets: 1, flight: launcherFlight },
  revolver: { name: 'Prism', rate: 2.2, spread: 0.0045, recoil: 0.038, range: 110, pellets: 1,
    projectileModel: 'bolt', flight: boltFlight(30, { speed: 170, range: 110, falloff: 48 }) },
  pipe: { name: 'Pipe', rate: 1.1, spread: 0.01, recoil: 0.032, range: 105, pellets: 1, projectileModel: 'shell',
    flight: { speed: 19, radius: 0.17, gravity: 16, duration: 2.3, swordDeflectable: true, reportFlight: true,
      bounce: { restitution: 0.65, minimumLift: 2.2, tangentialLoss: true }, detonateOnExpiry: true,
      blast: { damage: 46, radius: 7, selfScale: 0.45, impulse: 16, terrainStress: 55,
        cue: 'launcher', lift: 0.38, impulseFalloff: true } } },
} satisfies Record<string, WeaponDefinition>

export type PilotWeapon = keyof typeof pilotWeapons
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

/** An airborne heavy aimed steeper than this turns into a Meteor dive. */
export const swordDive = { pitch: -50 * Math.PI / 180 }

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

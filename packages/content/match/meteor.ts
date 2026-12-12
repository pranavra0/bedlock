import type { FlightDefinition } from '../weapons/projectiles'

export type MeteorSize = 'small' | 'large' | 'giant'

/**
 * The shower rains small meteors across the whole island, with a few large ones that each drop a patch, then
 * one slow giant. Meteors come in on a slant shared by the whole event, so the sky reads as one storm.
 */
export const meteorEvent = {
  /** When it comes is the `meteorShower` entry in `events.ts`. */
  warning: 5, shower: 14, finale: 6, recovery: 2,
  /** Seconds for the sky to turn red at the start, and to clear again after the giant lands. */
  skyFade: 3,
  smallCount: 40, largeCount: 6,
  descent: { small: 1.5, large: 2.6 },
  /** How far a strike lands from its authored site, so the rain covers whole districts. */
  scatter: 34,
  /** Horizontal drift per unit of drop. */
  slant: 0.42,
  giantPatches: 12, ringMin: 10, ringMax: 16, lockout: 0.65,
} as const

export const meteorFlights: Record<MeteorSize, FlightDefinition> = {
  small: {
    speed: 72, radius: 1.5, fixedTrajectory: true, terrainOnly: true,
    blast: { damage: 18, radius: 5.5, impulse: 20, lift: 0.55, impulseFalloff: true,
      terrainStress: 0, cue: 'cataclysm', delivery: 'environment' },
  },
  large: {
    speed: 48, radius: 3.4, fixedTrajectory: true, terrainOnly: true,
    blast: { damage: 30, radius: 9, impulse: 30, lift: 0.6, impulseFalloff: true,
      terrainStress: 0, cue: 'cataclysm', delivery: 'environment' },
  },
  giant: {
    speed: 24, radius: 9, fixedTrajectory: true, terrainOnly: true,
    blast: { damage: 60, radius: 18, impulse: 48, lift: 0.65, impulseFalloff: true,
      terrainStress: 0, cue: 'cataclysm', delivery: 'environment' },
  },
}

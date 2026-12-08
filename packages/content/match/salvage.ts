export type BossMode = 'elimination' | 'respawn'

/**
 * Rules for a salvage match: one live phase that ends at the time limit or when a pilot banks the score target.
 * Carried chips are plating: they absorb part of each hit and knock loose. Only chips banked on the Lift score.
 * The boss fields drive only the Titan practice battle.
 */
export const salvageRules = {
  duration: 480, scoreTarget: 150, countdown: 3, resultDuration: 8,
  respawn: 4, pickupRadius: 1.35, lootLifetime: 24,
  baseHealth: 100,
  /** Carried chips absorb `share` of each hit. Every `perChip` absorbed damage knocks one chip loose. */
  plating: { share: 0.5, perChip: 8 },
  chipCap: 30,
  /** A chip knocked off a pilot can't be collected by that pilot for this long. */
  ownChipLockout: 1.5,
  supplyInterval: 20, supplyLimit: 3, supplyHealth: 60, supplyDescent: 2.5, supplyHeight: 13,
  supplyChipsMin: 6, supplyChipsMax: 10,
  /**
   * The Lift lands every `interval` seconds, with the last landing `lastStay` seconds before the end.
   * A beacon marks the pad `warning` seconds ahead. Pilots on the landed deck bank `rate` chips per second.
   */
  lift: { interval: 75, warning: 15, stay: 20, rate: 6, lastStay: 30, lastRate: 12 },
  bossDuration: 180, bossRespawnDuration: 120, bossMode: 'elimination' as BossMode,
  bossHealthFloor: 600, bossHealthPerPilot: 450, bossRespawn: 3,
}

export type SalvageRules = typeof salvageRules

export type BossMode = 'elimination' | 'respawn'

/**
 * Free-for-all: fight over supply drops and loose loot until the clock runs out, then the pilot with the most
 * upgrade chips becomes Titan for the showdown. Values are Bedlock tuning (earlier FFA at `23a4456` where it existed);
 * SideArms' own timings, armor and store rules are unverified.
 */
export const ffaRules = {
  duration: 240, countdown: 3, transition: 5, resultDuration: 8,
  respawn: 5, pickupRadius: 1.35, lootLifetime: 24,
  /** Seconds before a dropped weapon can be collected again by the pilot who dropped it, and before an equipment site restocks. */
  dropLockout: 1.2, equipmentRespawn: 20,
  baseHealth: 100,
  /** Each chip adds `chipHealth` maximum HP, up to `chipCap` chips. A death drops a third of them, rounded up. */
  chipCap: 15, chipHealth: 10, chipDeathShare: 1 / 3,
  /** Armor absorbs `share` of each hit until it runs out. It is lost on death. */
  armor: { cap: 50, share: 0.5, pickup: 25 },
  startingCredits: 120, killCredits: 50, deathCredits: 25,
  streakCredits: 10, streakCap: 50, bountyThreshold: 3, bountyCredits: 20, bountyCap: 100,
  supplyInterval: 12, supplyLimit: 3, supplyHealth: 60, supplyDescent: 2.5, supplyHeight: 13,
  supplyChipsMin: 2, supplyChipsMax: 4,
  /** Each capsule also rolls one piece of equipment (weapon or ability) and its survivability and credit drops. */
  supplyEquipmentChance: 0.75, supplyAbilityShare: 0.4,
  supplyHealChance: 0.4, supplyHeal: 40,
  supplyArmorChance: 0.35, supplyAmmoChance: 0.5,
  supplyCreditsMin: 25, supplyCreditsMax: 50,
  bossDuration: 180, bossRespawnDuration: 120, bossMode: 'elimination' as BossMode,
  bossHealthFloor: 600, bossHealthPerPilot: 450, bossRespawn: 3,
}

export type FfaRules = typeof ffaRules

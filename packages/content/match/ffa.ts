/**
 * Free-for-all: fight over supply drops and loose loot until the clock runs out, then the pilot with the most
 * upgrade chips becomes Titan for the showdown. Values are Bedlock tuning (earlier FFA at `23a4456` where it existed);
 * SideArms' own timings, armor and store rules are unverified.
 */
export const ffaRules = {
  duration: 240, countdown: 3, transition: 5, resultDuration: 8,
  respawn: 5, pickupRadius: 1.35, lootLifetime: 24,
  /** Seconds before a dropped weapon can be collected again by the pilot who dropped it. */
  dropLockout: 1.2,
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
  /**
   * Rigs. One of each stands at the map's supply sites when the round starts, and each capsule may carry one.
   * A pilot carries one rig: collecting another drops the old one, and death drops it. Rigs lie around longer than other loot.
   */
  startingRigs: true, supplyRigChance: 0.3, rigLifetime: 75,
  /**
   * The showdown is a survival round: the Titan wins by outlasting `bossDuration`, the pilots by killing it.
   * Pilots respawn after `bossRespawn` without the gear they died with, and supply drops keep falling.
   * Titan health is `bossHealthPerPilot` per opposing pilot, at least `bossHealthFloor`: endless respawns
   * keep the damage coming for the whole clock, so it is several times a pilot's life.
   */
  bossDuration: 120, bossRespawn: 4, bossSpawnProtection: 1.2,
  bossHealthFloor: 2000, bossHealthPerPilot: 1500,
  /** The transformation's closing shockwave knocks nearby pilots back without damage. Overlapping pilots get `overlapImpulse`. */
  transformShockwave: { radius: 9, impulse: 14, lift: 0.45 }, overlapImpulse: 16,
}

export type FfaRules = typeof ffaRules

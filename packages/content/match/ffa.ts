import { pilotHealth } from '../combat/pilot'
/**
 * Free-for-all: fight over supply drops and loose loot until the clock runs out, then the pilot with the most
 * patches becomes Titan for the showdown. Patch tuning lives in `content/patches/pilot.ts`. Values are Bedlock tuning (earlier FFA at `23a4456` where it existed);
 * SideArms' own timings, armor and store rules are unverified.
 */
export const ffaRules = {
  duration: 240, countdown: 3, transition: 5, resultDuration: 8,
  respawn: 5, pickupRadius: 1.35, lootLifetime: 24,
  /** Seconds before a dropped weapon can be collected again by the pilot who dropped it. */
  dropLockout: 1.2,
  baseHealth: pilotHealth,
  /** Armor absorbs `share` of each hit until it runs out. It is lost on death. */
  armor: { cap: 50, share: 0.5, pickup: 25 },
  /** A kill streak this long posts a bounty: that pilot's death spills more patches. */
  bountyThreshold: 3,
  supplyInterval: 12, supplyLimit: 3, supplyHealth: 60, supplyDescent: 2.5, supplyHeight: 13,
  /** Unopened pods expire so abandoned drops cannot stop the supply planes for the rest of the round. */
  supplyLifetime: 36,
  supplyPatchesMin: 3, supplyPatchesMax: 5,
  /** Each capsule patch may be a red down-patch instead. */
  supplyDownChance: 0.2,
  /** Each capsule also rolls one piece of equipment (weapon or ability) and its survivability drops. */
  supplyEquipmentChance: 0.8, supplyAbilityShare: 0.55,
  /** Abilities standing at supply sites when the round starts (docs/city-trial-spec.md §5). */
  startingAbilities: 3,
  supplyHealChance: 0.4, supplyHeal: 40,
  supplyArmorChance: 0.35, supplyAmmoChance: 0.5,
  /**
   * Rigs. One of each stands at the map's supply sites when the round starts, and each capsule may carry one.
   * A pilot carries one rig: collecting another drops the old one, and death drops it. Rigs lie around longer than other loot.
   */
  startingRigs: true, supplyRigChance: 0.3, rigLifetime: 75,
  /**
   * Map loot, on maps that author a `loot` layout (docs/patch-and-loot-plan.md). Players know where something
   * could be, never exactly what. Densities are City Trial–like: the field is never empty.
   * - Reliable: patch trails along the routes, restocked `trailRestock` seconds (min–max) after a patch leaves its
   *   spot, drawn `trailFavor` of the time from the trail's favored kinds. Rig stands that restock a rig the stand
   *   suits `rigRestock` after it leaves. Never down-patches.
   * - Random: loose patches kept around the field (`scatter`), `base + perPilot × pilots` of them, each appearing
   *   `reach` units from a random authored loot point at least `clearance` from any pilot, and gone after `lifetime`.
   *   Crates (`crates`) kept out the same way at crate sites; flying or sliding through one faster than `smashSpeed`
   *   (scaled by the pilot's Weight) bursts it, and its loot sprays on with `smashCarry` of the smasher's velocity,
   *   out of everyone's reach for `burstLoose`.
   *   Abilities stand at `startingAbilities` of the ability sites; one taken comes back `abilityRestock` later at
   *   another site, drawn by `abilityWeights`. Crates roll down-patches only after `downAfter` seconds.
   * - Exceptional: a crate rolls big at `bigCrate.chance` while none is out, with a pile of patches, equipment and
   *   maybe a rig. The rare abilities are the light weights. The field events are authored by the map.
   */
  fieldLoot: {
    trailRestock: [22, 34], trailFavor: 0.5,
    scatter: { base: 8, perPilot: 2.5, every: 1, reach: [4, 11], lifetime: 45, clearance: 9 },
    crates: { base: 3, perPilot: 1, every: 2, clearance: 18, spacing: 8, health: 25, smashSpeed: 10,
      patches: [2, 3], downChance: 0.12, downAfter: 50, equipmentChance: 0.1, healChance: 0.12, armorChance: 0.1 },
    bigCrate: { chance: 0.12, health: 150, smashSpeed: 22, patches: [6, 8], downChance: 0.2, rigChance: 0.35 },
    /** Seconds after a burst before anyone can collect its loot, so it flies out before the smasher sweeps it up. */
    smashCarry: 0.55, burstLoose: 0.3,
    rigRestock: 40, abilityRestock: 25,
    abilityWeights: { dodgeball: 3, meteor: 3, twister: 3, boombox: 3, wheel: 1.5, goose: 1 } as Record<string, number>,
  },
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

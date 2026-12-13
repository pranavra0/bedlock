import type { FinalId } from './finals'
import { pilotHealth } from '../combat/pilot'
import { fieldEventCatalog, type FieldEventCatalog } from './events'
export const ffaRules = {
  duration: 300, countdown: 3, finalReveal: 60, finalIntro: 6, resultDuration: 8,
  respawn: 5, pickupRadius: 1.35, lootLifetime: 36,
  /** Seconds before a dropped weapon can be collected again by the pilot who dropped it. */
  dropLockout: 1.2,
  baseHealth: pilotHealth,
  /** Armor absorbs `share` of each hit until it runs out. It is lost on death. */
  armor: { cap: 50, share: 0.5, pickup: 25 },
  /** A kill streak this long posts a bounty: that pilot's death spills more patches. */
  bountyThreshold: 3,
  /** Capsules down at once before the supply drop event waits. Its timing is the `supplyDrop` entry in `events.ts`. */
  supplyLimit: 3, supplyHealth: 60, supplyDescent: 2.5, supplyHeight: 13,
  /** Unopened pods expire so abandoned drops cannot stop the supply planes for the rest of the round. */
  supplyLifetime: 36,
  supplyPatchesMin: 4, supplyPatchesMax: 7,
  /** A capsule may also hold the rainbow All patch. */
  supplyAllPatchChance: 0.15,
  /** Each capsule patch may be a red down-patch instead. */
  supplyDownChance: 0.2,
  /** Each capsule also rolls one piece of equipment (weapon or ability) and its survivability drops. */
  supplyEquipmentChance: 0.8, supplyAbilityShare: 0.55,
  /** Picking up a weapon already carried refills it and adds this many Drone patches: finding the same gun grows it. */
  sameWeaponDrone: 1,
  /** Abilities standing at supply sites when the round starts. */
  startingAbilities: 3,
  supplyHealChance: 0.4, supplyHeal: 40,
  supplyArmorChance: 0.35, supplyAmmoChance: 0.5,
  /**
   * Rigs. One of each stands at the map's supply sites when the round starts, and each capsule may carry one.
   * A pilot carries one rig: collecting another drops the old one, and death drops it. Rigs lie around longer than other loot.
   */
  startingRigs: true, supplyRigChance: 0.3, rigLifetime: 75,
  /**
   * Map loot, on maps that author a `loot` layout. Players know where something
   * could be, never exactly what. Densities are City Trial–like: the field is never empty.
   * - Reliable: patch trails along the routes, restocked `trailRestock` seconds (min–max) after a patch leaves its
   *   spot, drawn `trailFavor` of the time from the trail's favored kinds. Rig stands that restock a rig the stand
   *   suits `rigRestock` after it leaves. Never down-patches.
   * - Random: loose patches kept around the field (`scatter`), `base + perPilot × pilots` of them, each appearing
   *   `reach` units from a random authored loot point at least `clearance` from any pilot, and gone after `lifetime`.
   *   Crates (`crates`) kept out the same way at crate sites; flying or sliding through one faster than `smashSpeed`
   *   (scaled by the pilot's Weight) bursts it, and its loot sprays on with `smashCarry` of the smasher's velocity,
   *   out of everyone's reach for `burstLoose`.
   *   Ability sites can author their own opening stock. Taken abilities come back `abilityRestock` later at
   *   another site, drawn by `abilityWeights`. Crates roll down-patches only after `downAfter` seconds.
   * - Exceptional: a crate rolls big at `bigCrate.chance` while none is out, with a pile of patches, equipment and
   *   maybe a rig. The rare abilities are the light weights. The field events are authored by the map.
   */
  fieldLoot: {
    trailRestock: [22, 34], trailFavor: 0.7,
    scatter: { base: 3, perPilot: 0.75, every: 1, reach: [4, 11], lifetime: 60, clearance: 9 },
    crates: { base: 4, perPilot: 1.1, every: 2, clearance: 18, spacing: 8, health: 25, smashSpeed: 10,
      patches: [3, 4], downChance: 0.12, downAfter: 50, equipmentChance: 0.25, healChance: 0.12, armorChance: 0.1, ammoChance: 0.3 },
    bigCrate: { chance: 0.12, health: 150, smashSpeed: 22, patches: [7, 10], downChance: 0.2, rigChance: 0.35, allPatchChance: 0.5,
      /** A big crate's weapon may come a form ahead: it fires at `aheadForm` while carried, whatever the Drone count. */
      weaponShare: 0.6, aheadChance: 0.5, aheadForm: 2 },
    /** Field weapons lying at crate sites when the round starts, so a gun build can begin right away. */
    startingWeapons: 4,
    /** Seconds after a burst before anyone can collect its loot, so it flies out before the smasher sweeps it up. */
    smashCarry: 0.55, burstLoose: 0.3,
    rigRestock: 40, abilityRestock: 12,
    abilityWeights: { dodgeball: 3, meteor: 3, twister: 3, boombox: 3, wheel: 1.5, goose: 1, 'spike-ball': 2, magnet: 2, firebird: 3, frostbite: 3 } as Record<string, number>,
  },
  /**
   * The final's draw weights; the balance harness forces one by zeroing the rest.
   * `finalDuration` and `finalRespawn` override the drawn final's own when nonzero.
   */
  finalWeights: { sumo: 1, drop: 1, gates: 1, salvage: 1, lastStand: 1 } as Record<FinalId, number>,
  finalDuration: 0, finalRespawn: 0,
  /** The scramble's events (`events.ts`), and how many of the drawn ones run each scramble on top of the `'always'` ones. */
  fieldEvents: fieldEventCatalog as FieldEventCatalog,
  eventDraws: 3,
}

export type FfaRules = typeof ffaRules

export const rivalries = { revengePatches: 1, bountyPatches: 2, launchSeconds: 3, feedSeconds: 6, feedRows: 5 }

/**
 * Difficulty changes how well a bot tracks, how fast it reads and how often it commits, never what it knows.
 * `track` is the fastest aim turn in rad/s; `drift` is a slow wandering aim error; `lead` is how much of a target's
 * motion it leads. `pause` is the gap between bursts; melee commitments also respect that gap.
 * `pursue` weights fighting against collecting loot; `punish` enables deliberate attacks on openings.
 * Parries are decided `parryDelay` ticks (a range) after the bot sees a heavy or lunge cue.
 */
export const botProfiles = {
  Easy: { error: 0.12, drift: 0.08, track: 1.6, lead: 0.2, reaction: 45, burst: 18, pause: 60, pursue: 0.55, punish: false, dodge: 0.25, fuel: 24,
    parry: 0.12, parryDelay: [24, 42], aggression: 0.35 },
  Normal: { error: 0.022, drift: 0.022, track: 4.5, lead: 0.7, reaction: 21, burst: 26, pause: 30, pursue: 0.8, punish: true, dodge: 0.45, fuel: 13,
    parry: 0.5, parryDelay: [10, 22], aggression: 1 },
  Hard: { error: 0.009, drift: 0.011, track: 8, lead: 0.92, reaction: 14, burst: 40, pause: 20, pursue: 1, punish: true, dodge: 0.65, fuel: 8,
    parry: 0.68, parryDelay: [7, 17], aggression: 1.3 },
}

export const botNavigation = { planTicks: 9, staggerAbove: 8, stallTime: 1.2, retryDelay: 6 }

export const botFieldLoot = {
  firstWeapon: 88, equipmentSight: 38, unarmedAbility: 78, refillAbility: 58, spillBonus: 15,
  healMissingShare: 0.6, healBase: 42, healUrgency: 75,
  rollRouteDistance: 24, rollClearDistance: 9, rollBailDistance: 7,
}


export const botObjectives = {
  flagSight: 85, holdSight: 50, deliveryScore: 110, baseScore: 58, distanceCost: .55,
}

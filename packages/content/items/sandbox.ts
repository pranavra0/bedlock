import type { ItemDefinition } from '../../shared/items/loadout'

export const sandboxItems: readonly ItemDefinition[] = [
  {
    id: 'extra-stamina', name: 'Extra Stamina', category: 'Mobility', tier: 1, price: { souls: 100 },
    description: 'Gain one stamina charge for dashes and double jumps.',
    tags: ['Stamina', 'Passive'], attachment: 'boots',
    statModifiers: [{ stat: 'staminaCharges', operation: 'add', amount: 1 }], passiveEffects: [],
    synergies: ['frictionless-soles', 'momentum-rounds'],
  },
  {
    id: 'frictionless-soles', name: 'Frictionless Soles', category: 'Mobility', tier: 1, price: { souls: 100 },
    description: 'Slides lose 65% less speed to friction. Build speed with dashes or a downhill approach.',
    tags: ['Slide', 'Passive'], attachment: 'boots',
    statModifiers: [{ stat: 'slideFriction', operation: 'multiply', amount: 0.35 }], passiveEffects: [],
    synergies: ['momentum-rounds', 'grappling-hook'],
  },
  {
    id: 'momentum-rounds', name: 'Momentum Rounds', category: 'Weapon', tier: 2, price: { souls: 250 },
    description: 'Above 7 m/s, horizontal speed adds weapon damage, up to +45% at 18 m/s.',
    tags: ['Ballistic', 'Passive'], attachment: 'barrel', statModifiers: [],
    passiveEffects: [{
      id: 'velocity-damage', trigger: 'beforeDamage', delivery: 'weapon',
      effects: [{ kind: 'scaleDamageWithSpeed', minSpeed: 7, maxSpeed: 18, bonus: 0.45 }],
    }],
    synergies: ['grappling-hook', 'frictionless-soles', 'blink'],
  },
  {
    id: 'reinforced-armor', name: 'Reinforced Armor', category: 'Vitality', tier: 1, price: { souls: 100 },
    description: 'Gain 65 maximum health.',
    tags: ['Health', 'Passive'], attachment: 'armor',
    statModifiers: [{ stat: 'maxHealth', operation: 'add', amount: 65 }], passiveEffects: [],
    synergies: ['reactive-shield'],
  },
  {
    id: 'grappling-hook', name: 'Grappling Hook', category: 'Mobility', tier: 2, price: { souls: 250 },
    description: 'Aim at solid terrain within 26 m. Reel toward it for up to 0.75 s and keep your exit speed. Dash to break the tether.',
    tags: ['Traversal', 'Active'], attachment: 'pack', statModifiers: [], passiveEffects: [],
    activeAbility: {
      id: 'grapple', cooldown: 7, castTime: 0, charges: 1, targetingType: 'surface', range: 26,
      activationRequirements: ['notMantling'], cancellationRules: ['dash', 'occluded', 'stun'], presentation: 'tether',
      effects: [{ kind: 'pull', acceleration: 62, maxSpeed: 22, gravityAssist: 0.86, stopDistance: 1.35, duration: 0.75 }],
    },
    synergies: ['momentum-rounds', 'frictionless-soles', 'meteor-drive'],
  },
  {
    id: 'blink', name: 'Blink', category: 'Spirit', tier: 2, price: { souls: 250 },
    description: 'Blink up to 8 m along your aim. Solid terrain shortens the jump. Carry your velocity through it.',
    tags: ['Reposition', 'Active'], attachment: 'pack', statModifiers: [], passiveEffects: [],
    activeAbility: {
      id: 'blink', cooldown: 8, castTime: 0, charges: 1, targetingType: 'direction', range: 8,
      activationRequirements: ['notMantling'], cancellationRules: ['stun'], presentation: 'blink',
      effects: [{ kind: 'teleport', minimumDistance: 0.75 }],
    },
    synergies: ['momentum-rounds', 'meteor-drive'],
  },
  {
    id: 'meteor-drive', name: 'Meteor Drive', category: 'Mobility', tier: 3, price: { souls: 500, essence: 1 },
    description: 'Activate in the air to slam down. The landing deals 80 spirit damage and launches enemies within 4 m.',
    tags: ['Spirit damage', 'Knockback', 'Active'], attachment: 'boots', statModifiers: [], passiveEffects: [],
    activeAbility: {
      id: 'meteor', cooldown: 18, castTime: 0, charges: 1, targetingType: 'self', range: 0,
      activationRequirements: ['airborne', 'notMantling'], cancellationRules: [], presentation: 'slam',
      effects: [
        { kind: 'setVerticalSpeed', speed: -25, untilLanding: 3 },
        { kind: 'onLanding', duration: 3, effects: [
          { kind: 'areaDamage', radius: 4, damage: 80, damageType: 'spirit', knockback: 8, lift: 4 },
        ] },
      ],
    },
    synergies: ['blink', 'grappling-hook'],
  },
  {
    id: 'reactive-shield', name: 'Reactive Shield', category: 'Vitality', tier: 2, price: { souls: 250 },
    description: 'Losing 55 health within 1.1 s grants a 65-point shield for 4 s. Triggers at most once every 10 s.',
    tags: ['Shield', 'Passive'], attachment: 'armor', statModifiers: [],
    passiveEffects: [{
      id: 'burst-shield', trigger: 'damageTaken', internalCooldown: 10, minimumProc: 0.01,
      damageWindow: { threshold: 55, seconds: 1.1 }, effects: [{ kind: 'shield', amount: 65, duration: 4 }],
    }],
    synergies: ['reinforced-armor', 'grappling-hook'],
  },
]

export const sandboxPresets = [
  { name: 'Speed Demon', items: ['extra-stamina', 'frictionless-soles', 'momentum-rounds', 'grappling-hook', 'blink'] },
  { name: 'Meteor Tank', items: ['reinforced-armor', 'reactive-shield', 'meteor-drive', 'blink', 'grappling-hook'] },
  { name: 'Empty', items: [] },
] as const

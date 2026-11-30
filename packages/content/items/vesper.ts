import type { ItemDefinition } from '../../shared/items/loadout'
import { sandboxItems } from './sandbox'

export const vesperItems: readonly ItemDefinition[] = [
  ...sandboxItems,
  {
    id: 'repair-kit', name: 'Repair Kit', category: 'Utility', tier: 2, price: { souls: 250 },
    tags: ['Patron', 'Active'], attachment: 'pack', statModifiers: [], passiveEffects: [],
    description: 'Restore up to 150 HP beside your Patron after 8 seconds without combat. Repairs are capped at 300 HP per Patron.',
    activeAbility: {
      id: 'repair', cooldown: 45, castTime: 0, charges: 1, targetingType: 'self', range: 0,
      activationRequirements: ['notMantling'], cancellationRules: [], presentation: 'repair',
      effects: [{ kind: 'repairPatron', amount: 150 }],
    },
  },
  {
    id: 'capacitor-armor', name: 'Capacitor Armor', category: 'Vitality', tier: 3,
    price: { souls: 500, essence: 1 }, upgradeFrom: 'reinforced-armor',
    tags: ['Health', 'Shield'], attachment: 'armor',
    description: 'Replaces Reinforced Armor. Gain 95 maximum health. A dash grants a 25-point shield for 2 seconds, once every 9 seconds.',
    statModifiers: [{ stat: 'maxHealth', operation: 'add', amount: 95 }],
    passiveEffects: [{
      id: 'dash-capacitor', trigger: 'dash', internalCooldown: 9,
      effects: [{ kind: 'shield', amount: 25, duration: 2 }],
    }],
    synergies: ['extra-stamina', 'momentum-rounds'],
  },
  {
    id: 'relay-heart', name: 'Relay Heart', category: 'Vitality', tier: 'Legendary',
    price: { souls: 500, relics: 2 },
    tags: ['Shield', 'Stamina', 'Active'], attachment: 'pack', statModifiers: [], passiveEffects: [],
    description: 'Draw power from the Relay. Gain a 105-point shield for 5 seconds and instantly restore 2 stamina charges.',
    activeAbility: {
      id: 'overdrive', cooldown: 32, castTime: 0, charges: 1, targetingType: 'self', range: 0,
      activationRequirements: [], cancellationRules: [], presentation: 'overdrive',
      effects: [{ kind: 'shield', amount: 105, duration: 5 }, { kind: 'restoreStamina', amount: 2 }],
    },
    synergies: ['extra-stamina', 'momentum-rounds'],
  },
]

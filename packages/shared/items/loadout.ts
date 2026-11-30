import type { AbilityDefinition, PassiveEffect, Stat, StatModifier } from '../effects/definitions'

export interface Price {
  souls: number
  essence?: number
  relics?: number
}

export type Category = 'Weapon' | 'Vitality' | 'Spirit' | 'Mobility' | 'Utility'
export type Tier = 1 | 2 | 3 | 'Legendary'

export interface ItemDefinition {
  id: string
  name: string
  description: string
  category: Category
  tier: Tier
  price: Price
  tags: readonly string[]
  statModifiers: readonly StatModifier[]
  passiveEffects: readonly PassiveEffect[]
  activeAbility?: AbilityDefinition
  upgradeFrom?: string
  synergies?: readonly string[]
  attachment?: 'boots' | 'pack' | 'barrel' | 'armor'
}

export const EQUIPMENT_SLOTS = 8
export const ACTIVE_SLOTS = 3
export type LoadoutCommand =
  | { type: 'buy' | 'sell'; item: string }
  | { type: 'assign'; item: string; slot: number }
  | { type: 'replace'; items: readonly string[]; slots?: readonly (string | null)[] }

export type ShopResult = { ok: true; bought: readonly string[] } | { ok: false; reason: string }

export interface LoadoutState {
  equipment: readonly string[]
  bindings: readonly (string | null)[]
  wallet: Required<Price>
}

export class Loadout {
  private equipment: string[] = []
  private bindings: (string | null)[] = Array.from({ length: ACTIVE_SLOTS }, () => null)
  readonly catalog: ReadonlyMap<string, ItemDefinition>
  readonly wallet: Required<Price>

  constructor(items: readonly ItemDefinition[], readonly sandbox = false, wallet: Required<Price> = {
    souls: 120, essence: 0, relics: 0,
  }) {
    this.catalog = new Map(items.map(item => [item.id, item]))
    this.wallet = { ...wallet }
  }

  get owned(): readonly string[] { return this.equipment }
  get slots(): readonly (string | null)[] { return this.bindings }
  get items() { return this.equipment.map(id => this.catalog.get(id)!) }

  snapshot(): LoadoutState {
    return { equipment: [...this.equipment], bindings: [...this.bindings], wallet: { ...this.wallet } }
  }

  restore(state: LoadoutState) {
    this.equipment = [...state.equipment]
    this.bindings = [...state.bindings]
    Object.assign(this.wallet, state.wallet)
  }

  stat(name: Stat, base: number, items = this.items) {
    let flat = base
    let multiplier = 1
    for (const item of items) {
      for (const mod of item.statModifiers) {
        if (mod.stat !== name) continue
        if (mod.operation === 'add') flat += mod.amount
        else multiplier *= mod.amount
      }
    }
    return flat * multiplier
  }

  apply(command: LoadoutCommand): ShopResult {
    const fail = (reason: string): ShopResult => ({ ok: false, reason })
    if (command.type === 'replace') {
      if (!this.sandbox) return fail('Build swapping is available in the sandbox.')
      const ids = [...new Set(command.items)]
      const active = ids.filter(id => this.catalog.get(id)?.activeAbility)
      if (ids.length > EQUIPMENT_SLOTS || active.length > ACTIVE_SLOTS || ids.some(id => !this.catalog.has(id))) {
        return fail('Invalid build.')
      }
      const bindings = command.slots ? [...command.slots] : Array.from({ length: ACTIVE_SLOTS }, (_, i) => active[i] ?? null)
      const assigned = bindings.filter(id => id !== null)
      if (bindings.length !== ACTIVE_SLOTS || new Set(assigned).size !== active.length
        || assigned.length !== active.length || assigned.some(id => !active.includes(id))) return fail('Invalid ability slots.')
      const bought = ids.filter(id => !this.equipment.includes(id))
      this.equipment = ids
      this.bindings = bindings
      return { ok: true, bought }
    }

    const item = this.catalog.get(command.item)
    if (!item) return fail('Unknown item.')
    const index = this.equipment.indexOf(item.id)
    const slot = this.bindings.indexOf(item.id)

    if (command.type === 'assign') {
      if (slot === -1 || !Number.isInteger(command.slot) || command.slot < 0 || command.slot >= ACTIVE_SLOTS) {
        return fail('Choose an owned active item and a valid slot.')
      }
      const displaced = this.bindings[command.slot]
      this.bindings[command.slot] = item.id
      this.bindings[slot] = displaced
      return { ok: true, bought: [] }
    }
    if (command.type === 'sell') {
      if (index === -1) return fail('Item is not equipped.')
      this.equipment.splice(index, 1)
      if (slot !== -1) this.bindings[slot] = null
      if (!this.sandbox) this.wallet.souls += Math.floor(item.price.souls * 0.6)
      return { ok: true, bought: [] }
    }

    if (index !== -1) return fail('Item is already equipped.')
    const previous = item.upgradeFrom ? this.catalog.get(item.upgradeFrom) : undefined
    const upgrading = previous ? this.equipment.indexOf(previous.id) : -1
    if (item.upgradeFrom && upgrading === -1) return fail('Equip the prerequisite item first.')
    if (upgrading === -1 && this.equipment.length >= EQUIPMENT_SLOTS) return fail('Equipment is full.')
    const oldSlot = previous ? this.bindings.indexOf(previous.id) : -1
    const activeSlot = oldSlot >= 0 ? oldSlot : this.bindings.indexOf(null)
    if (item.activeAbility && activeSlot === -1) return fail('All three ability slots are occupied.')
    const souls = Math.max(0, item.price.souls - (previous?.price.souls ?? 0))
    const essence = item.price.essence ?? 0
    const relics = item.price.relics ?? 0
    if (!this.sandbox) {
      if (this.wallet.souls < souls || this.wallet.essence < essence || this.wallet.relics < relics) {
        return fail('Insufficient resources.')
      }
      this.wallet.souls -= souls
      this.wallet.essence -= essence
      this.wallet.relics -= relics
    }
    if (upgrading >= 0) this.equipment[upgrading] = item.id
    else this.equipment.push(item.id)
    if (oldSlot !== -1) this.bindings[oldSlot] = null
    if (item.activeAbility) this.bindings[activeSlot] = item.id
    return { ok: true, bought: [item.id] }
  }
}

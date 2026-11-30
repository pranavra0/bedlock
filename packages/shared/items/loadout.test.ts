import { describe, expect, it } from 'vitest'
import { sandboxItems } from '../../content/items/sandbox'
import { Loadout, type ItemDefinition } from './loadout'

describe('loadout commands', () => {
  it('checks currencies before purchasing or upgrading and refunds only Souls', () => {
    const base = sandboxItems[0]
    const upgrade: ItemDefinition = {
      ...base, id: 'enhanced-stamina', tier: 3, price: { souls: 500, essence: 1 }, upgradeFrom: base.id,
      statModifiers: [{ stat: 'staminaCharges', operation: 'add', amount: 2 }],
    }
    const shop = new Loadout([...sandboxItems, upgrade], false, { souls: 560, essence: 1, relics: 2 })
    expect(shop.apply({ type: 'buy', item: upgrade.id }).ok).toBe(false)
    expect(shop.wallet).toEqual({ souls: 560, essence: 1, relics: 2 })
    expect(shop.apply({ type: 'buy', item: base.id }).ok).toBe(true)
    expect(shop.apply({ type: 'buy', item: upgrade.id }).ok).toBe(true)
    expect(shop.owned).toEqual([upgrade.id])
    expect(shop.stat('staminaCharges', 3)).toBe(5)
    expect(shop.wallet).toEqual({ souls: 60, essence: 0, relics: 2 })
    expect(shop.apply({ type: 'sell', item: upgrade.id }).ok).toBe(true)
    expect(shop.wallet).toEqual({ souls: 360, essence: 0, relics: 2 })
    expect(shop.apply({ type: 'replace', items: [base.id] }).ok).toBe(false)
  })

  it('validates builds atomically and keeps the eight equipment and three active limits', () => {
    const grapple = sandboxItems.find(item => item.id === 'grappling-hook')!
    const extra: ItemDefinition = { ...grapple, id: 'test-fourth-active' }
    const shop = new Loadout([...sandboxItems, extra], true)
    const ids = sandboxItems.map(item => item.id)
    expect(shop.apply({ type: 'replace', items: ids }).ok).toBe(true)
    expect(shop.apply({ type: 'assign', item: 'blink', slot: 0 }).ok).toBe(true)
    const bindings = ['blink', 'grappling-hook', 'meteor-drive']
    expect(shop.slots).toEqual(bindings)
    expect(shop.apply({ type: 'replace', items: ids.slice(-4), slots: ['blink', 'blink', null] }).ok).toBe(false)
    expect(shop.apply({ type: 'buy', item: extra.id }).ok).toBe(false)
    expect(shop.apply({ type: 'sell', item: 'extra-stamina' }).ok).toBe(true)
    expect(shop.apply({ type: 'buy', item: extra.id }).ok).toBe(false)
    expect(shop.apply({ type: 'assign', item: 'frictionless-soles', slot: 2 }).ok).toBe(false)
    expect(shop.slots).toEqual(bindings)
    expect(shop.owned).toEqual(ids.slice(1))
  })
})

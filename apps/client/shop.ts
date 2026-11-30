import { sandboxPresets } from '../../packages/content/items/sandbox'
import type { CombatArena } from '../../packages/shared/combat/arena'
import { combatTuning } from '../../packages/shared/combat/rules'
import { ACTIVE_SLOTS, EQUIPMENT_SLOTS, type ItemDefinition, type LoadoutCommand, type ShopResult } from '../../packages/shared/items/loadout'
import { element, icon } from './ui'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, label = '') {
  const result = document.createElement(tag)
  result.className = className
  result.textContent = label
  return result
}

function button(label: string, className: string, action: () => void) {
  const result = node('button', className, label)
  result.type = 'button'
  result.addEventListener('click', action)
  return result
}

const price = (item: ItemDefinition) => [
  item.price.souls + ' Souls',
  item.price.essence ? item.price.essence + ' Essence' : '',
  item.price.relics ? item.price.relics + ' Relics' : '',
].filter(Boolean).join(' + ')

const categoryIcons: Record<string, string> = { Mobility: 'blink', Weapon: 'rifle', Vitality: 'health', Spirit: 'lock' }

export class Shop {
  readonly panel = element('shop')
  private readonly search = element<HTMLInputElement>('shop-search')
  private readonly category = element<HTMLSelectElement>('shop-category')
  private readonly tier = element<HTMLSelectElement>('shop-tier')
  private readonly kind = element<HTMLSelectElement>('shop-kind')
  private readonly results = element('shop-results')
  private readonly detail = element('shop-detail')
  private readonly inventory = element('shop-inventory')
  private readonly feedback = element('shop-feedback')
  private selected: string | undefined
  private pending = false
  private generation = 0

  constructor(
    private arena: CombatArena,
    private readonly request: (command: LoadoutCommand) => ShopResult | Promise<ShopResult>,
    private readonly onChange: () => void,
  ) {
    this.setFilters()
    for (const filter of [this.search, this.category, this.tier, this.kind]) {
      filter.addEventListener('input', () => this.render())
    }
    const presets = element('shop-presets')
    for (const preset of sandboxPresets) {
      presets.append(button(preset.name, 'subtle', () => this.apply({ type: 'replace', items: preset.items })))
    }
    const items = [...arena.loadout.catalog.values()]
    if (items.length <= EQUIPMENT_SLOTS && items.filter(item => item.activeAbility).length <= ACTIVE_SLOTS) {
      presets.append(button('Equip all items', 'subtle', () =>
        this.apply({ type: 'replace', items: items.map(item => item.id) })))
    }
    this.selected = arena.loadout.catalog.keys().next().value
    this.render()
  }

  open() {
    this.panel.hidden = false
    this.feedback.textContent = ''
    this.render()
    this.search.focus()
  }

  close() { this.panel.hidden = true }

  setArena(arena: CombatArena) {
    this.generation++
    this.arena = arena
    this.search.value = this.kind.value = ''
    this.setFilters()
    if (!arena.loadout.catalog.has(this.selected ?? '')) this.selected = arena.loadout.catalog.keys().next().value
    this.pending = false
    this.panel.removeAttribute('aria-busy')
    this.render()
  }

  private setFilters() {
    this.category.length = this.tier.length = 1
    const items = [...this.arena.loadout.catalog.values()]
    for (const value of new Set(items.map(item => item.category))) this.category.add(new Option(value, value))
    const names = { 1: 'Tier I', 2: 'Tier II', 3: 'Tier III', Legendary: 'Legendary' } as const
    for (const value of new Set(items.map(item => item.tier))) this.tier.add(new Option(names[value], String(value)))
  }

  updateWallet() {
    const { sandbox, wallet } = this.arena.loadout
    const value = sandbox ? '∞ Souls · ∞ Essence · ∞ Relics' :
      `${wallet.souls} Souls · ${wallet.essence} Essence · ${wallet.relics} Relics`
    const node = element('shop-wallet')
    if (node.textContent !== value) node.textContent = value
  }

  private async apply(command: LoadoutCommand) {
    if (this.pending) return
    const generation = this.generation
    const request = this.request(command)
    let result: ShopResult
    if (request instanceof Promise) {
      this.pending = true
      this.panel.setAttribute('aria-busy', 'true')
      this.feedback.textContent = 'Updating loadout…'
      result = await request
      if (generation !== this.generation) return
      this.pending = false
      this.panel.removeAttribute('aria-busy')
    } else result = request
    if (!result.ok) {
      this.feedback.textContent = result.reason
      this.render()
      return
    }
    const name = command.type === 'replace' ? '' : (this.arena.loadout.catalog.get(command.item)?.name ?? '')
    this.feedback.textContent = command.type === 'replace' ? 'Loadout applied.'
      : command.type === 'assign' ? `${name} assigned to ${command.slot + 1}.`
        : `${name} ${command.type === 'buy' ? 'equipped' : 'removed'}.`
    const focus = (document.activeElement as HTMLElement | null)?.dataset.shopFocus
    this.render()
    if (focus) this.panel.querySelector<HTMLElement>(`[data-shop-focus="${focus}"]`)?.focus()
    this.onChange()
  }

  private select(id: string, focus?: string) {
    this.selected = id
    this.render()
    if (focus) this.panel.querySelector<HTMLElement>(`[data-shop-focus="${focus}"]`)?.focus()
  }

  private render() {
    const loadout = this.arena.loadout
    this.updateWallet()
    element('shop-presets').hidden = element('presets-title').hidden = !loadout.sandbox
    const query = this.search.value.trim().toLowerCase()
    const visible = [...loadout.catalog.values()].filter(item =>
      (!this.category.value || this.category.value === item.category)
      && (!this.tier.value || this.tier.value === String(item.tier))
      && (!this.kind.value || (this.kind.value === 'active') === Boolean(item.activeAbility))
      && (!query || [item.name, item.category, ...item.tags].join(' ').toLowerCase().includes(query)))
    const cards = visible.map(item => {
      const owned = loadout.owned.includes(item.id)
      const focus = 'item-' + item.id
      const card = button('', 'shop-card', () => this.select(item.id, focus))
      card.dataset.shopFocus = focus
      card.setAttribute('aria-pressed', String(item.id === this.selected))
      card.append(icon(item.activeAbility?.presentation ?? categoryIcons[item.category] ?? 'gear'),
        node('span', 'item-type', `${item.category} · Tier ${item.tier}`),
        node('strong', '', item.name), node('span', 'card-price', owned ? 'Equipped' : price(item)))
      return card
    })
    this.results.replaceChildren(...cards)
    if (!cards.length) this.results.append(node('p', 'empty-state', 'No items match these filters.'))

    const slots = Array.from({ length: EQUIPMENT_SLOTS }, (_, index) => {
      const id = loadout.owned[index]
      const item = id ? loadout.catalog.get(id) : undefined
      if (!item) return node('li', 'empty-slot', 'Empty')
      const row = node('li', '')
      const slot = loadout.slots.indexOf(item.id)
      const focus = 'equipped-' + item.id
      const select = button(item.name, 'inventory-item', () => this.select(item.id, focus))
      select.dataset.shopFocus = focus
      select.setAttribute('aria-pressed', String(item.id === this.selected))
      row.append(select)
      if (slot >= 0) {
        const assign = node('select', 'slot-select')
        assign.dataset.shopFocus = 'slot-' + item.id
        assign.setAttribute('aria-label', `${item.name} ability slot`)
        for (let i = 0; i < ACTIVE_SLOTS; i++) assign.add(new Option('Key ' + (i + 1), String(i)))
        assign.value = String(slot)
        assign.addEventListener('change', () => this.apply({ type: 'assign', item: item.id, slot: Number(assign.value) }))
        row.append(assign)
      }
      return row
    })
    this.inventory.replaceChildren(...slots)
    element('shop-count').textContent = `${loadout.owned.length} / ${EQUIPMENT_SLOTS}`
    element('shop-stats').textContent = `${this.arena.player.max} HP · ${this.arena.movement.staminaCapacity} stamina · ${loadout.slots.filter(Boolean).length} / ${ACTIVE_SLOTS} active`

    const item = this.selected ? loadout.catalog.get(this.selected) : undefined
    if (!item) return
    const owned = loadout.owned.includes(item.id)
    const ability = item.activeAbility
    const parts: HTMLElement[] = [
      node('div', 'item-type', `${item.category} / Tier ${item.tier} / ${ability ? 'Active' : 'Passive'}`),
      node('h3', '', item.name),
      node('p', '', item.description),
    ]
    if (ability) parts.push(node('p', 'item-type', `${ability.cooldown} s cooldown${ability.range ? ' · ' + ability.range + ' m range' : ''}`))
    if (item.upgradeFrom) {
      parts.push(node('p', 'item-type', 'Upgrades ' + (loadout.catalog.get(item.upgradeFrom)?.name ?? item.upgradeFrom)))
    }
    const compatible = (item.synergies ?? []).flatMap(id => {
      const synergy = loadout.catalog.get(id)
      return synergy ? [button(synergy.name, 'subtle', () => this.select(id, 'primary'))] : []
    })
    if (compatible.length) {
      const related = node('div', 'synergies')
      related.append(...compatible)
      parts.push(node('h4', '', 'Works with'), related)
    }
    if (item.statModifiers.length) {
      const tuning = this.arena.movement.tuning
      const stats = { maxHealth: ['HP', combatTuning.health], staminaCharges: ['stamina', tuning.staminaCharges],
        slideFriction: ['slide friction', tuning.slideFriction], abilityPower: ['ability power', 1],
        cooldownRate: ['cooldown rate', 1] } as const
      const next = loadout.items.filter(equipped => equipped.id !== (owned ? item.id : item.upgradeFrom))
      if (!owned) next.push(item)
      for (const stat of new Set(item.statModifiers.map(mod => mod.stat))) {
        const [label, base] = stats[stat]
        const current = loadout.stat(stat, base)
        const updated = loadout.stat(stat, base, next)
        parts.push(node('p', 'comparison', `${label}  ${+current.toFixed(2)} → ${+updated.toFixed(2)}`))
      }
    }
    const sale = loadout.sandbox ? 'Unequip' : 'Unequip · +' + Math.floor(item.price.souls * 0.6) + ' Souls'
    const action = button(owned ? sale : 'Equip · ' + price(item.upgradeFrom && loadout.owned.includes(item.upgradeFrom) ? {
        ...item, price: { ...item.price, souls: item.price.souls - (loadout.catalog.get(item.upgradeFrom)?.price.souls ?? 0) },
      } : item), 'shop-action', () =>
      this.apply({ type: owned ? 'sell' : 'buy', item: item.id }))
    action.dataset.shopFocus = 'primary'
    parts.push(action)
    this.detail.replaceChildren(...parts)
  }
}

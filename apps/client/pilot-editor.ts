import {
  apexRelay, callsignLength, cleanCallsign, randomAppearance, validateAppearance, type Appearance,
} from '../../packages/content/cosmetics/appearance'
import {
  browLabels, browShapes, cosmeticById, eyeLabels, eyeShapes, faceMarks, fitNamesOf, fitRange, gearSlots, hairLabels,
  hairStyles, markLabels, slotLabels, wardrobe, type CosmeticItem, type GearSlot,
} from '../../packages/content/cosmetics/catalog'
import { dyes, eyeColors, skinTones } from '../../packages/content/cosmetics/palette'
import { element } from './ui'

/** What the 3D preview should frame for a category. */
export type EditorFocus = 'body' | 'face' | 'feet' | 'back' | 'gunbot'

type Category = 'identity' | 'face' | 'hair' | GearSlot

const categories: { id: Category; label: string; focus: EditorFocus }[] = [
  { id: 'identity', label: 'Name & body', focus: 'body' },
  { id: 'face', label: 'Face', focus: 'face' },
  { id: 'hair', label: 'Hair', focus: 'face' },
  ...gearSlots.map(slot => ({
    id: slot, label: slotLabels[slot],
    focus: slot === 'headwear' || slot === 'faceAccessory' ? 'face' as const
      : slot === 'shoes' || slot === 'legwear' ? 'feet' as const
        : slot === 'back' || slot === 'charm' ? 'back' as const : slot === 'gunbot' ? 'gunbot' as const : 'body' as const,
  })),
]

const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')

/**
 * The Pilot page: a slot list, and for the chosen slot its options and dye
 * swatches. Every change is validated, saved by the caller and shown live on
 * the 3D preview.
 */
export class PilotEditor {
  private readonly list = element('pilot-editor').querySelector<HTMLElement>('.slot-list')!
  private readonly options = element('pilot-editor').querySelector<HTMLElement>('.slot-options')!
  private readonly title = element('slot-title')
  private category: Category = 'identity'

  constructor(private appearance: Appearance, private readonly changed: (appearance: Appearance) => void,
    private readonly focused: (focus: EditorFocus) => void) {
    element('pilot-relay').onclick = () => this.commit(apexRelay(this.appearance))
    element('pilot-random').onclick = () => {
      this.commit(randomAppearance(Math.floor(Math.random() * 2 ** 31), this.appearance.callsign))
    }
    this.renderList()
    this.renderOptions()
  }

  /** Called when the page opens, so the preview frames the current slot. */
  shown() { this.focused(this.focusOf(this.category)) }

  private focusOf(category: Category) { return categories.find(entry => entry.id === category)!.focus }

  private commit(next: Appearance, rerender = true) {
    this.appearance = validateAppearance(next)
    this.changed(this.appearance)
    if (!this.visibleCategories().some(entry => entry.id === this.category)) {
      this.category = 'identity'
      this.focused('body')
    }
    this.renderList()
    if (rerender) this.renderOptions()
  }

  private visibleCategories() {
    return categories.filter(({ id }) => id === 'identity' || id === 'face' || id === 'hair'
      || this.appearance.items[id] || wardrobe.some(item => item.slot === id))
  }

  private renderList() {
    const buttons = this.visibleCategories().map(({ id, label }) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'slot-button'
      if (id === this.category) button.setAttribute('aria-current', 'true')
      const name = document.createElement('strong')
      name.textContent = label
      const value = document.createElement('small')
      value.textContent = this.summary(id)
      button.append(name, value)
      button.onclick = () => {
        this.category = id
        this.renderList()
        this.renderOptions()
        this.focused(this.focusOf(id))
      }
      return button
    })
    const focused = this.list.contains(document.activeElement) ? Array.from(this.list.children).indexOf(document.activeElement!) : -1
    this.list.replaceChildren(...buttons)
    if (focused >= 0) buttons[focused]?.focus()
  }

  private summary(category: Category) {
    const a = this.appearance
    if (category === 'identity') return (a.callsign || 'Unnamed') + ' · ' + (a.body === 'a' ? 'Body A' : 'Body B')
    if (category === 'face') return eyeLabels[a.eyes] + ' eyes'
    if (category === 'hair') return hairLabels[a.hair]
    const worn = a.items[category]
    if (worn) return cosmeticById.get(worn.id)!.label
    const cover = gearSlots.find(slot => cosmeticById.get(a.items[slot]?.id ?? '')?.occupies?.includes(category))
    return cover ? 'Covered by ' + cosmeticById.get(a.items[cover]!.id)!.label.toLowerCase() : 'None'
  }

  private renderOptions() {
    const a = this.appearance
    this.title.textContent = categories.find(entry => entry.id === this.category)!.label
    const sections: HTMLElement[] = []
    const set = (patch: Partial<Appearance>) => this.commit({ ...a, ...patch })
    switch (this.category) {
      case 'identity': {
        const label = document.createElement('label')
        label.className = 'callsign-field'
        label.textContent = 'Callsign'
        const input = document.createElement('input')
        input.type = 'text'
        input.maxLength = callsignLength
        input.placeholder = 'Unnamed pilot'
        input.value = a.callsign
        input.autocomplete = 'off'
        input.spellcheck = false
        input.onchange = () => set({ callsign: cleanCallsign(input.value) })
        label.append(input)
        sections.push(label)
        sections.push(this.tiles('Base body', [['a', 'Body A · bikini'], ['b', 'Body B · trunks']], a.body, body => set({ body: body as Appearance['body'] })))
        sections.push(this.swatches('Skin', skinTones, a.skin, skin => set({ skin })))
        sections.push(this.swatches('Swimwear', dyes, a.base, base => set({ base })))
        break
      }
      case 'face':
        sections.push(this.tiles('Eyes', eyeShapes.map(id => [id, eyeLabels[id]]), a.eyes, eyes => set({ eyes: eyes as Appearance['eyes'] })))
        sections.push(this.swatches('Eye colour', eyeColors, a.eyeColor, eyeColor => set({ eyeColor })))
        sections.push(this.tiles('Brows', browShapes.map(id => [id, browLabels[id]]), a.brows, brows => set({ brows: brows as Appearance['brows'] })))
        sections.push(this.tiles('Marks', faceMarks.map(id => [id, markLabels[id]]), a.marks, marks => set({ marks: marks as Appearance['marks'] })))
        break
      case 'hair':
        sections.push(this.tiles('Style', hairStyles.map(id => [id, hairLabels[id]]), a.hair, hair => set({ hair: hair as Appearance['hair'] })))
        sections.push(this.swatches('Colour', dyes, a.hairColor, hairColor => set({ hairColor })))
        sections.push(this.swatches('Tips', dyes, a.hairTip, hairTip => set({ hairTip })))
        break
      default: {
        const slot = this.category
        const worn = a.items[slot]
        const options = wardrobe.filter(item => item.slot === slot)
        const current = worn && cosmeticById.get(worn.id)
        if (current && !options.includes(current)) options.push(current)
        const choices: [string, string][] = [['', 'None'], ...options.map(item => [item.id, item.label] as [string, string])]
        sections.push(this.tiles('Item', choices, worn?.id ?? '', id => this.wear(slot, id), true))
        if (worn) {
          const item = cosmeticById.get(worn.id)!
          if (item.fit?.length) sections.push(this.fitControls(slot, item))
          const names = ['Main', 'Trim', 'Accent']
          item.tints.forEach((_, channel) => {
            sections.push(this.swatches(names[channel], dyes, worn.tints[channel], dye => {
              const tints = [...worn.tints]
              tints[channel] = dye
              this.commit({ ...a, items: { ...a.items, [slot]: { ...worn, tints } } })
            }))
          })
        }
      }
    }
    this.options.replaceChildren(...sections)
  }

  /** Puts on an item, taking off anything it would overlap. */
  private wear(slot: GearSlot, id: string) {
    const items = { ...this.appearance.items }
    delete items[slot]
    const item = cosmeticById.get(id)
    if (item) {
      for (const other of gearSlots) {
        if (cosmeticById.get(items[other]?.id ?? '')?.occupies?.includes(slot)) delete items[other]
      }
      for (const covered of item.occupies ?? []) delete items[covered]
      items[slot] = { id: item.id, tints: [...item.tints] }
    }
    this.commit({ ...this.appearance, items })
  }

  /**
   * One stepped slider per fit control the item offers, named by its two
   * ends. Dragging reshapes the preview live without rebuilding the panel.
   */
  private fitControls(slot: GearSlot, item: CosmeticItem) {
    const group = this.group('Fit')
    const axes = item.fit ?? []
    for (const [at, axis] of axes.entries()) {
      const [name, low, high] = fitNamesOf(item, axis)
      const row = document.createElement('label')
      row.className = 'fit-control'
      const title = document.createElement('span')
      title.textContent = name
      const input = document.createElement('input')
      input.type = 'range'
      input.min = String(-fitRange)
      input.max = String(fitRange)
      input.step = '1'
      const current = () => this.appearance.items[slot]
      input.value = String(current()?.fit?.[at] ?? 0)
      input.setAttribute('aria-valuetext', `${name}: ${Number(input.value) < 0 ? low : Number(input.value) > 0 ? high : 'default'}`)
      const ends = document.createElement('span')
      ends.className = 'fit-ends'
      const left = document.createElement('small')
      left.textContent = low
      const right = document.createElement('small')
      right.textContent = high
      ends.append(left, right)
      const apply = () => {
        const worn = current()
        if (!worn) return
        const fit = axes.map((_, index) => index === at ? Number(input.value) : worn.fit?.[index] ?? 0)
        const step = Number(input.value)
        input.setAttribute('aria-valuetext', `${name}: ${step < 0 ? low : step > 0 ? high : 'default'}${step ? ` ${Math.abs(step)}` : ''}`)
        this.commit({ ...this.appearance, items: { ...this.appearance.items, [slot]: { ...worn, fit } } }, false)
      }
      input.oninput = apply
      row.append(title, input, ends)
      group.append(row)
    }
    return group
  }

  private tiles(label: string, options: readonly (readonly [string, string])[], value: string, pick: (value: string) => void, gear = false) {
    const group = this.group(label)
    const grid = document.createElement('div')
    grid.className = 'option-tiles'
    for (const [id, name] of options) {
      const tile = document.createElement('button')
      tile.type = 'button'
      tile.className = 'option-tile'
      tile.setAttribute('aria-pressed', String(id === value))
      const item = gear ? cosmeticById.get(id) : undefined
      if (item) {
        const chips = document.createElement('span')
        chips.className = 'tile-chips'
        chips.setAttribute('aria-hidden', 'true')
        for (const tint of item.tints) {
          const chip = document.createElement('i')
          chip.style.background = hex(dyes[tint])
          chips.append(chip)
        }
        tile.append(chips)
      }
      tile.append(name)
      tile.onclick = () => pick(id)
      grid.append(tile)
    }
    group.append(grid)
    return group
  }

  private swatches(label: string, colors: readonly number[], value: number, pick: (index: number) => void) {
    const group = this.group(label)
    const row = document.createElement('div')
    row.className = 'swatches'
    colors.forEach((color, index) => {
      const swatch = document.createElement('button')
      swatch.type = 'button'
      swatch.className = 'swatch'
      swatch.style.background = hex(color)
      swatch.setAttribute('aria-label', `${label} ${index + 1}`)
      swatch.setAttribute('aria-pressed', String(index === value))
      swatch.onclick = () => pick(index)
      row.append(swatch)
    })
    group.append(row)
    return group
  }

  private group(label: string) {
    const group = document.createElement('section')
    group.className = 'option-group'
    const heading = document.createElement('h3')
    heading.textContent = label
    group.append(heading)
    return group
  }
}

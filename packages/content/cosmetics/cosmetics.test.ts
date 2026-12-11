import { describe, expect, it } from 'vitest'
import {
  apexRelay, appearanceKey, callsignLength, cleanCallsign, decodeAppearance, defaultAppearance, encodeAppearance, randomAppearance,
  validateAppearance,
} from './appearance'
import { browShapes, cosmetics, eyeShapes, faceMarks, fitAxes, gearSlots, hairStyles, wardrobe } from './catalog'
import { dyes } from './palette'
import { naturalHair, styleKits } from './styles'

describe('cosmetic catalog', () => {
  it('has unique IDs, valid default dyes and real occupied slots', () => {
    expect(new Set(cosmetics.map(item => item.id)).size).toBe(cosmetics.length)
    for (const item of cosmetics) {
      expect(gearSlots).toContain(item.slot)
      expect(item.tints.length).toBeGreaterThan(0)
      expect(item.tints.length).toBeLessThanOrEqual(3)
      for (const tint of item.tints) expect(tint).toBeLessThan(dyes.length)
      for (const slot of item.occupies ?? []) expect(slot).not.toBe(item.slot)
    }
  })

  it('offers only known fit controls, each once', () => {
    for (const item of cosmetics) {
      const fit = item.fit ?? []
      expect(new Set(fit).size).toBe(fit.length)
      for (const axis of fit) expect(fitAxes).toContain(axis)
      for (const axis of Object.keys(item.fitNames ?? {})) expect(fit).toContain(axis)
    }
  })

  it('offers something for every slot', () => {
    for (const slot of gearSlots) expect(cosmetics.some(item => item.slot === slot)).toBe(true)
  })
})

describe('Apex Relay', () => {
  it('applies the matching kit and round-trips while retaining pilot identity', () => {
    const pilot = { ...defaultAppearance, callsign: 'Arc', body: 'b' as const, skin: 5, hair: 'swept' as const }
    const kit = apexRelay({ ...pilot, items: { outerwear: { id: 'hoodie', tints: [0, 0] } } })
    expect(kit).toMatchObject({ callsign: 'Arc', body: 'b', skin: 5, hair: 'swept' })
    expect(Object.values(kit.items).map(item => item.id)).toEqual([
      'relay-crop', 'relay-shorts', 'relay-stockings', 'relay-boots', 'relay-clip',
    ])
    expect(decodeAppearance(encodeAppearance(kit))).toEqual(kit)
  })
})

describe('validateAppearance', () => {
  it('keeps a valid appearance unchanged', () => {
    expect(validateAppearance(structuredClone(defaultAppearance))).toEqual(defaultAppearance)
  })

  it('falls back per field instead of discarding the outfit', () => {
    const result = validateAppearance({
      ...defaultAppearance, body: 'c', skin: 99, eyes: 'laser', eyeColor: -1, hairColor: 2.5,
      items: {
        top: { id: 'tee', tints: [3, 999] },
        headwear: { id: 'tee', tints: [] },
        shoes: { id: 'nonexistent', tints: [] },
        legwear: 'socks',
      },
    })
    expect(result.body).toBe(defaultAppearance.body)
    expect(result.skin).toBe(defaultAppearance.skin)
    expect(result.eyes).toBe(defaultAppearance.eyes)
    expect(result.eyeColor).toBe(defaultAppearance.eyeColor)
    expect(result.hairColor).toBe(defaultAppearance.hairColor)
    expect(result.items.top).toEqual({ id: 'tee', tints: [3, 7] })
    expect(result.items.headwear).toBeUndefined()
    expect(result.items.shoes).toBeUndefined()
    expect(result.items.legwear).toBeUndefined()
  })

  it('drops items in slots another item occupies', () => {
    const result = validateAppearance({ ...defaultAppearance, items: {
      top: { id: 'dress', tints: [1, 2] }, bottoms: { id: 'shorts', tints: [3, 4] },
    } })
    expect(result.items.top?.id).toBe('dress')
    expect(result.items.bottoms).toBeUndefined()
  })

  it('keeps fit steps in range, one per control, and drops all-default fits', () => {
    const result = validateAppearance({ ...defaultAppearance, items: {
      top: { id: 'tee', tints: [0, 7], fit: [2, -3, 1.5, 1] },
      bottoms: { id: 'cargo', tints: [30, 5], fit: [0, 0, 0, 0] },
      legwear: { id: 'socks', tints: [0, 6], fit: 'long' },
      headwear: { id: 'cat-ears', tints: [4, 13], fit: [1] },
    } })
    expect(result.items.top).toEqual({ id: 'tee', tints: [0, 7], fit: [2, 0, 0] })
    expect(result.items.bottoms).toEqual({ id: 'cargo', tints: [30, 5] })
    expect(result.items.legwear).toEqual({ id: 'socks', tints: [0, 6] })
    expect(result.items.headwear).toEqual({ id: 'cat-ears', tints: [4, 13] })
  })

  it('treats garbage as the default outfit', () => {
    for (const value of [undefined, null, 4, 'pilot', [], { items: [] }]) {
      expect(validateAppearance(value).hair).toBe(defaultAppearance.hair)
    }
  })
})

describe('callsigns', () => {
  it('trims, collapses and limits them', () => {
    expect(cleanCallsign('  Neko   Pilot  ')).toBe('Neko Pilot')
    expect(cleanCallsign('a'.repeat(40))).toHaveLength(callsignLength)
    expect(cleanCallsign('<script>alert(1)</script>')).toBe('scriptalert1scri')
    expect(cleanCallsign('zero​width\nline')).toBe('zerowidthline')
    expect(cleanCallsign('Star★Girl!')).toBe('Star★Girl!')
    expect(cleanCallsign(12)).toBe('')
  })
})

describe('randomAppearance', () => {
  it('is deterministic per seed and varies between seeds', () => {
    expect(randomAppearance(17)).toEqual(randomAppearance(17))
    const keys = new Set(Array.from({ length: 12 }, (_, seat) => appearanceKey(randomAppearance(1000 + seat))))
    expect(keys.size).toBeGreaterThan(10)
  })

  it('always produces a valid appearance', () => {
    for (let seed = 0; seed < 200; seed++) {
      const appearance = randomAppearance(seed)
      expect(validateAppearance(appearance)).toEqual(appearance)
    }
  })
})

describe('style kits', () => {
  it('only name real items in their own slots and real swatches', () => {
    for (const kit of styleKits) {
      for (const [slot, ids] of Object.entries(kit.slots)) {
        for (const id of ids ?? []) if (id) expect(wardrobe.find(item => item.id === id)?.slot, `${kit.id} ${id}`).toBe(slot)
      }
      for (const dye of [...kit.neutrals, ...kit.accents, ...kit.hairDyes, ...naturalHair]) expect(dye).toBeLessThan(dyes.length)
      for (const hair of kit.hair) expect(hairStyles).toContain(hair)
      for (const eyes of kit.eyes) expect(eyeShapes).toContain(eyes)
      for (const brows of kit.brows) expect(browShapes).toContain(brows)
      for (const marks of kit.marks) expect(faceMarks).toContain(marks)
      expect(kit.neutrals.length).toBeGreaterThan(1)
      expect(kit.slots.top?.length && kit.slots.shoes?.length).toBeTruthy()
    }
  })

  it('dress random pilots in a small colour story', () => {
    for (let seed = 0; seed < 100; seed++) {
      const { items } = randomAppearance(seed)
      const mains = new Set(Object.values(items).map(item => item!.tints[0]))
      expect(mains.size, `seed ${seed}`).toBeLessThanOrEqual(3)
      expect(items.top ?? items.outerwear, `seed ${seed}`).toBeDefined()
      expect(items.shoes, `seed ${seed}`).toBeDefined()
    }
  })
})

it('round-trips through its text form', () => {
  const appearance = randomAppearance(5, 'Mochi ♥')
  expect(decodeAppearance(encodeAppearance(appearance))).toEqual(appearance)
  expect(decodeAppearance('not base64!!').hair).toBe(defaultAppearance.hair)
})

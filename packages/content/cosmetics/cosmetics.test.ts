import { describe, expect, it } from 'vitest'
import {
  appearanceKey, callsignLength, cleanCallsign, decodeAppearance, defaultAppearance, encodeAppearance, randomAppearance,
  validateAppearance,
} from './appearance'
import { cosmetics, gearSlots } from './catalog'
import { dyes } from './palette'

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

  it('offers something for every slot', () => {
    for (const slot of gearSlots) expect(cosmetics.some(item => item.slot === slot)).toBe(true)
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

it('round-trips through its text form', () => {
  const appearance = randomAppearance(5, 'Mochi ♥')
  expect(decodeAppearance(encodeAppearance(appearance))).toEqual(appearance)
  expect(decodeAppearance('not base64!!').hair).toBe(defaultAppearance.hair)
})

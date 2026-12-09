import {
  bodies, browShapes, cosmeticById, cosmetics, eyeShapes, faceMarks, gearSlots, hairStyles,
  type BodyId, type BrowShape, type EyeShape, type FaceMark, type GearSlot, type HairStyle,
} from './catalog'
import { dyes, eyeColors, skinTones } from './palette'

export interface WornItem { id: string; tints: number[] }

/** How a pilot looks. Presentation only: it never enters the simulation or its snapshots. */
export interface Appearance {
  callsign: string
  body: BodyId
  /** Index into `skinTones`. */
  skin: number
  /** Dye of the swimwear or underwear base layer. */
  base: number
  eyes: EyeShape
  /** Index into `eyeColors`. */
  eyeColor: number
  brows: BrowShape
  marks: FaceMark
  hair: HairStyle
  hairColor: number
  /** Dye of the hair's highlight band and tips. */
  hairTip: number
  items: Partial<Record<GearSlot, WornItem>>
}

export const callsignLength = 16

export const defaultAppearance: Appearance = {
  callsign: '', body: 'a', skin: 1, base: 4, eyes: 'sparkle', eyeColor: 1, brows: 'soft', marks: 'blush',
  hair: 'twintails', hairColor: 19, hairTip: 13,
  items: {
    top: { id: 'crop', tints: [0, 6] }, outerwear: { id: 'hoodie', tints: [21, 0] },
    bottoms: { id: 'pleated', tints: [5, 0] }, legwear: { id: 'striped', tints: [0, 19] },
    shoes: { id: 'platforms', tints: [5, 19] }, headwear: { id: 'cat-ears', tints: [5, 13] },
  },
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const index = (value: unknown, length: number, fallback: number) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < length ? value as number : fallback
const member = <T extends string>(value: unknown, options: readonly T[], fallback: T) =>
  options.includes(value as T) ? value as T : fallback

/** Letters, digits and a little punctuation; no control or layout characters. */
export function cleanCallsign(value: unknown) {
  if (typeof value !== 'string') return ''
  return Array.from(value.normalize('NFKC').replace(/[^\p{L}\p{N} _\-.!?~♥★☆]/gu, '').replace(/\s+/g, ' ').trim())
    .slice(0, callsignLength).join('').trim()
}

/**
 * Accepts anything and returns a wearable appearance. Unknown or misplaced
 * items, out-of-range swatches and slot conflicts fall back per field, so one
 * bad entry never costs the rest of the outfit.
 */
export function validateAppearance(value: unknown): Appearance {
  if (!record(value)) return structuredClone(defaultAppearance)
  const fallback = defaultAppearance
  const items: Partial<Record<GearSlot, WornItem>> = {}
  if (record(value.items)) {
    for (const slot of gearSlots) {
      const worn = value.items[slot]
      if (!record(worn) || typeof worn.id !== 'string') continue
      const item = cosmeticById.get(worn.id)
      if (!item || item.slot !== slot) continue
      const tints = Array.isArray(worn.tints) ? worn.tints : []
      items[slot] = { id: item.id, tints: item.tints.map((preset, channel) => index(tints[channel], dyes.length, preset)) }
    }
    for (const slot of gearSlots) {
      const worn = items[slot]
      if (!worn) continue
      for (const occupied of cosmeticById.get(worn.id)!.occupies ?? []) delete items[occupied]
    }
  }
  return {
    callsign: cleanCallsign(value.callsign),
    body: member(value.body, bodies, fallback.body),
    skin: index(value.skin, skinTones.length, fallback.skin),
    base: index(value.base, dyes.length, fallback.base),
    eyes: member(value.eyes, eyeShapes, fallback.eyes),
    eyeColor: index(value.eyeColor, eyeColors.length, fallback.eyeColor),
    brows: member(value.brows, browShapes, fallback.brows),
    marks: member(value.marks, faceMarks, fallback.marks),
    hair: member(value.hair, hairStyles, fallback.hair),
    hairColor: index(value.hairColor, dyes.length, fallback.hairColor),
    hairTip: index(value.hairTip, dyes.length, fallback.hairTip),
    items,
  }
}

/** A deterministic outfit for a bot, from the match seed and its seat. */
export function randomAppearance(seed: number, callsign = ''): Appearance {
  let state = (seed ^ 0x9e3779b9) >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(options: readonly T[]) => options[Math.floor(next() * options.length)]
  const dye = () => Math.floor(next() * dyes.length)
  const items: Partial<Record<GearSlot, WornItem>> = {}
  const chance: Record<GearSlot, number> = {
    headwear: 0.55, faceAccessory: 0.3, top: 0.95, outerwear: 0.55, bottoms: 0.95, legwear: 0.7, shoes: 0.95,
    back: 0.3, charm: 0.5, gunbot: 0.5,
  }
  for (const slot of gearSlots) {
    if (next() > chance[slot]) continue
    const options = cosmetics.filter(entry => entry.slot === slot)
    const item = pick(options)
    items[slot] = { id: item.id, tints: item.tints.map(() => dye()) }
  }
  return validateAppearance({
    callsign, body: pick(bodies), skin: Math.floor(next() * skinTones.length), base: dye(),
    eyes: pick(eyeShapes), eyeColor: Math.floor(next() * eyeColors.length), brows: pick(browShapes), marks: pick(faceMarks),
    hair: pick(hairStyles), hairColor: dye(), hairTip: dye(), items,
  })
}

/** URL-safe text form, for lookdev links and storage. */
export function encodeAppearance(appearance: Appearance) {
  const bytes = new TextEncoder().encode(JSON.stringify(appearance))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeAppearance(text: string): Appearance {
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
    return validateAppearance(JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)))))
  } catch {
    return validateAppearance(undefined)
  }
}

/** Stable text for comparing appearances. */
export const appearanceKey = (appearance: Appearance) => JSON.stringify(appearance)

/** A stable outfit for a pilot without a profile, such as a bot, from its ID. */
export function appearanceForId(id: string) {
  let hash = 2166136261
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return randomAppearance(hash >>> 0)
}

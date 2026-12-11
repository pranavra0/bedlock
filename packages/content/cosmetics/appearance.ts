import {
  bodies, browShapes, cosmeticById, eyeShapes, faceMarks, fitRange, gearSlots, hairStyles,
  type BodyId, type BrowShape, type EyeShape, type FaceMark, type GearSlot, type HairStyle,
} from './catalog'
import { dyes, eyeColors, skinTones } from './palette'
import { naturalHair, styleKits } from './styles'

export interface WornItem {
  id: string
  tints: number[]
  /**
   * Fit steps, one per control the item offers (`CosmeticItem.fit`), each in
   * [-fitRange, fitRange]. Omitted when every control is at its default.
   */
  fit?: number[]
}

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

export const defaultAppearance: Appearance = apexRelay({
  callsign: '', body: 'a', skin: 1, base: 5, eyes: 'sharp', eyeColor: 1, brows: 'soft', marks: 'blush',
  hair: 'ponytail', hairColor: 5, hairTip: 7, items: {},
})

/** Apply the coordinated Apex Relay kit while retaining the pilot's identity. */
export function apexRelay(appearance: Appearance): Appearance {
  return {
    ...appearance, base: 5,
    items: {
      top: { id: 'relay-crop', tints: [0, 5, 7] },
      bottoms: { id: 'relay-shorts', tints: [7, 5, 0] },
      legwear: { id: 'relay-stockings', tints: [5, 7, 0] },
      shoes: { id: 'relay-boots', tints: [0, 5, 7] },
      headwear: { id: 'relay-clip', tints: [7, 0, 5] },
    },
  }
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

/** Whole steps within range, one per control; undefined when every step is the default. */
function cleanFit(value: unknown, controls: number) {
  if (!controls || !Array.isArray(value)) return undefined
  const steps = Array.from({ length: controls }, (_, at) =>
    Number.isInteger(value[at]) && Math.abs(value[at] as number) <= fitRange ? value[at] as number : 0)
  return steps.some(step => step !== 0) ? steps : undefined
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
      const fit = cleanFit(worn.fit, item.fit?.length ?? 0)
      if (fit) items[slot].fit = fit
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

/**
 * A deterministic outfit for a bot, from the match seed and its seat. It is
 * dressed from one style kit with one colour story, so it reads as a designed
 * character: neutrals carry the outfit, one statement piece takes the accent.
 */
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
  const kit = pick(styleKits)
  const light = pick(kit.neutrals)
  const dark = pick(kit.neutrals.filter(dye => dye !== light))
  const accent = pick(kit.accents.filter(dye => dye !== light && dye !== dark))
  const statement = pick(['top', 'outerwear', 'bottoms', 'shoes', 'legwear'] as const)
  const items: Partial<Record<GearSlot, WornItem>> = {}
  let alternate = next() < 0.5
  for (const slot of gearSlots) {
    const options = kit.slots[slot]
    if (!options) continue
    const item = cosmeticById.get(pick(options))
    if (!item) continue
    alternate = !alternate
    const main = slot === statement ? accent : alternate ? light : dark
    const tints = item.tints.map((_, channel) => channel === 0 ? main
      : channel === 1 ? (main === accent ? pick([light, dark]) : next() < 0.6 ? accent : main === light ? dark : light)
        : accent)
    const fit = item.fit?.map(axis => Math.max(-fitRange, Math.min(fitRange, (kit.fit[axis] ?? 0) + pick([-1, 0, 0, 1]))))
    items[slot] = { id: item.id, tints, fit }
  }
  const hairColor = next() < 0.55 ? pick(naturalHair) : pick(kit.hairDyes)
  return validateAppearance({
    callsign, body: pick(bodies), skin: Math.floor(next() * skinTones.length), base: dark,
    eyes: pick(kit.eyes), eyeColor: Math.floor(next() * eyeColors.length), brows: pick(kit.brows), marks: pick(kit.marks),
    hair: pick(kit.hair), hairColor, hairTip: next() < 0.5 ? accent : hairColor, items,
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

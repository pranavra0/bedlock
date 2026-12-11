import type { BrowShape, EyeShape, FaceMark, FitAxis, GearSlot, HairStyle } from './catalog'

/**
 * Looks the randomizer dresses from, so a random pilot reads as one designed
 * character rather than a pile of items. A style lists what each slot may
 * hold (an empty ID leaves the slot bare), how its garments tend to fit, and
 * a colour story: mostly neutrals, one accent, and trim pulled from either.
 * All colours are dye indices into `dyes`.
 */
export interface StyleKit {
  readonly id: string
  /** Items per slot; repeat an ID to weight it. `''` means nothing. */
  readonly slots: Partial<Record<GearSlot, readonly string[]>>
  /** Base fit steps for the style's garments; each item may drift one step. */
  readonly fit: Partial<Record<FitAxis, number>>
  readonly neutrals: readonly number[]
  readonly accents: readonly number[]
  readonly hair: readonly HairStyle[]
  /** Dyed hair colours that suit the style; natural colours are always possible. */
  readonly hairDyes: readonly number[]
  readonly eyes: readonly EyeShape[]
  readonly brows: readonly BrowShape[]
  readonly marks: readonly FaceMark[]
}

/** Hair colours that read as natural: black, browns, blonde, platinum. */
export const naturalHair = [5, 28, 27, 12, 29, 18, 4] as const

export const styleKits: readonly StyleKit[] = [
  {
    id: 'track',
    slots: {
      top: ['relay-crop', 'tank'], bottoms: ['relay-shorts'], legwear: ['relay-stockings', 'socks', ''],
      shoes: ['relay-boots', 'sneakers'], headwear: ['relay-clip', 'headband', ''], faceAccessory: ['visor', '', ''],
      charm: ['tassel', ''], gunbot: ['propeller', ''],
    },
    fit: { length: 0, rise: 0, sole: -1 },
    neutrals: [0, 1, 4, 5, 3], accents: [7, 22, 10, 24, 11],
    hair: ['ponytail', 'swept', 'bob'], hairDyes: [7, 10, 22],
    eyes: ['sharp', 'round', 'sparkle'], brows: ['soft', 'bold'], marks: ['none', 'none', 'freckles'],
  },
  {
    id: 'night',
    slots: {
      top: ['turtleneck', 'tank'], bottoms: ['joggers', 'relay-shorts'], legwear: ['tights', ''],
      shoes: ['relay-boots', 'sneakers'], faceAccessory: ['visor', '', ''], charm: ['star', ''],
    },
    fit: { fit: -1, taper: -1, length: 0, rise: -1 },
    neutrals: [5, 4, 3, 31, 2], accents: [23, 24, 26, 10, 19],
    hair: ['bob', 'swept', 'ponytail'], hairDyes: [0, 1, 23, 31],
    eyes: ['sleepy', 'sharp', 'cat'], brows: ['thin', 'bold'], marks: ['none', 'none', 'stripe'],
  },
  {
    id: 'pop',
    slots: {
      top: ['relay-crop', 'tank'], bottoms: ['relay-shorts'], legwear: ['relay-stockings', 'socks'],
      shoes: ['sneakers', 'relay-boots'], headwear: ['headband', 'relay-clip', ''], faceAccessory: ['round-glasses', '', ''],
      charm: ['star', ''], gunbot: ['bowtie', ''],
    },
    fit: { length: -1, fit: 0, rise: 1 },
    neutrals: [0, 14, 18, 5, 15, 16], accents: [19, 13, 17, 6, 21],
    hair: ['ponytail', 'bob'], hairDyes: [13, 15, 16, 19, 14],
    eyes: ['sparkle', 'round', 'star'], brows: ['soft', 'thin'], marks: ['blush', 'blush', 'heart', 'none'],
  },
]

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
    id: 'street',
    slots: {
      top: ['tee', 'tee', 'tank', 'crop'], outerwear: ['bomber', 'oversized', 'hoodie', ''],
      bottoms: ['cargo', 'cargo', 'wide', 'joggers', 'shorts'], legwear: ['socks', '', ''],
      shoes: ['sneakers', 'sneakers', 'platforms'], headwear: ['cap', 'beanie', '', '', ''],
      faceAccessory: ['round-glasses', 'visor', '', '', '', ''],
    },
    fit: { fit: 1, rise: 1, taper: -1 },
    neutrals: [0, 1, 4, 5, 29, 30, 3], accents: [10, 22, 7, 25, 11, 20],
    hair: ['spiky', 'messy', 'sidecut', 'bob', 'ponytail'], hairDyes: [22, 10, 0],
    eyes: ['sharp', 'round', 'sleepy'], brows: ['bold', 'soft', 'thin'], marks: ['none', 'none', 'bandage'],
  },
  {
    id: 'tech',
    slots: {
      top: ['turtleneck', 'turtleneck', 'tank'], outerwear: ['longcoat', 'bomber', 'oversized'],
      bottoms: ['joggers', 'cargo', 'wide'], legwear: ['', '', 'tights'],
      shoes: ['boots', 'jet-boots', 'sneakers'], headwear: ['', '', '', 'beanie'],
      faceAccessory: ['visor', 'mask', 'goggles', '', ''], back: ['wings', '', '', ''],
    },
    fit: { fit: -1, taper: -2, length: 0 },
    neutrals: [5, 4, 3, 31, 2], accents: [23, 24, 26, 10, 19],
    hair: ['sidecut', 'spiky', 'long', 'bob', 'ponytail'], hairDyes: [0, 1, 23, 31],
    eyes: ['sleepy', 'sharp', 'cat'], brows: ['thin', 'bold'], marks: ['none', 'none', 'stripe'],
  },
  {
    id: 'cute',
    slots: {
      top: ['crop', 'sailor', 'dress', 'tee'], outerwear: ['hoodie', 'bomber', '', ''],
      bottoms: ['pleated', 'pleated', 'shorts'], legwear: ['thigh-highs', 'striped', 'socks', 'leg-warmers'],
      shoes: ['platforms', 'platforms', 'sneakers'], headwear: ['cat-ears', 'bunny-ears', 'big-bow', 'headband', ''],
      back: ['back-bow', '', '', ''], charm: ['bell', 'star', ''], gunbot: ['gunbot-ears', 'bowtie', ''],
    },
    fit: { length: -1, fit: 0 },
    neutrals: [0, 14, 18, 5, 15, 16], accents: [19, 13, 15, 6, 17, 21],
    hair: ['twintails', 'buns', 'bob', 'long', 'ponytail'], hairDyes: [13, 15, 16, 19, 14],
    eyes: ['sparkle', 'round', 'star'], brows: ['soft', 'thin'], marks: ['blush', 'blush', 'heart', 'none'],
  },
  {
    id: 'edge',
    slots: {
      top: ['tank', 'crop', 'turtleneck'], outerwear: ['oversized', 'longcoat', 'bomber', ''],
      bottoms: ['shorts', 'cargo', 'pleated'], legwear: ['thigh-highs', 'tights', 'socks'],
      shoes: ['boots', 'boots', 'platforms'], headwear: ['horns', '', '', 'beanie'],
      faceAccessory: ['mask', 'visor', '', ''], back: ['scarf', 'cape', '', ''],
    },
    fit: { fit: 1, length: 0 },
    neutrals: [5, 4, 3, 8], accents: [7, 19, 20, 6, 0],
    hair: ['long', 'messy', 'sidecut', 'spiky'], hairDyes: [0, 7, 19, 20, 8],
    eyes: ['cat', 'sharp'], brows: ['angry', 'thin', 'bold'], marks: ['stripe', 'bandage', 'none', 'none'],
  },
  {
    id: 'sport',
    slots: {
      top: ['tank', 'crop', 'tee'], outerwear: ['hoodie', 'bomber', '', ''],
      bottoms: ['shorts', 'shorts', 'joggers'], legwear: ['socks', 'socks', ''],
      shoes: ['sneakers'], headwear: ['headband', 'cap', ''], charm: ['tassel', ''],
    },
    fit: { fit: 0, length: -1, taper: -1 },
    neutrals: [0, 1, 4, 5, 3], accents: [22, 7, 10, 25, 23, 11],
    hair: ['ponytail', 'spiky', 'messy', 'bob', 'buns'], hairDyes: [10, 22],
    eyes: ['round', 'sharp', 'sparkle'], brows: ['soft', 'bold'], marks: ['none', 'none', 'freckles'],
  },
  {
    id: 'blade',
    slots: {
      top: ['turtleneck', 'tank', 'tee'], outerwear: ['haori', 'haori', 'longcoat'],
      bottoms: ['wide', 'wide', 'joggers', 'pleated'], legwear: ['tights', 'socks', ''],
      shoes: ['boots', 'sneakers', 'platforms'], headwear: ['fox-ears', '', '', 'headband'],
      faceAccessory: ['kitsune', '', ''], back: ['scarf', '', ''], charm: ['tassel', 'bell', ''],
    },
    fit: { fit: 1, taper: 1 },
    neutrals: [5, 0, 4, 29, 8, 31], accents: [7, 15, 12, 24, 21],
    hair: ['long', 'ponytail', 'sidecut', 'buns'], hairDyes: [0, 7, 20],
    eyes: ['sharp', 'sleepy', 'cat'], brows: ['thin', 'soft'], marks: ['none', 'none', 'stripe'],
  },
]

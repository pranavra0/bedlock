/**
 * Every cosmetic a pilot can wear. Cosmetics are presentation only: nothing
 * here changes collision, movement, reach or any simulated value. The client
 * keys its geometry recipes on these IDs; never reuse an ID for a different item.
 */

export const bodies = ['a', 'b'] as const
export type BodyId = typeof bodies[number]

export const eyeShapes = ['sparkle', 'round', 'sharp', 'sleepy', 'star', 'cat'] as const
export const browShapes = ['soft', 'bold', 'angry', 'thin'] as const
export const faceMarks = ['none', 'blush', 'freckles', 'bandage', 'whiskers', 'stripe', 'heart'] as const
export const hairStyles = ['spiky', 'bob', 'twintails', 'ponytail', 'long', 'messy', 'sidecut', 'buns'] as const

export type EyeShape = typeof eyeShapes[number]
export type BrowShape = typeof browShapes[number]
export type FaceMark = typeof faceMarks[number]
export type HairStyle = typeof hairStyles[number]

/** Slots filled by an item. A missing slot is worn empty. */
export const gearSlots = ['headwear', 'faceAccessory', 'top', 'outerwear', 'bottoms', 'legwear', 'shoes', 'back', 'charm', 'gunbot'] as const
export type GearSlot = typeof gearSlots[number]

export interface CosmeticItem {
  readonly id: string
  readonly slot: GearSlot
  readonly label: string
  /** Dye channels the player can set: primary, then trim or stripe, then accent. */
  readonly tints: readonly number[]
  /** Other slots this item fills; they must be empty. */
  readonly occupies?: readonly GearSlot[]
  /** Headwear that sits on the crown hides the hair's crown locks. */
  readonly hair?: 'free' | 'capped'
}

/** Defaults are dye indices into `dyes`. */
const item = (slot: GearSlot, id: string, label: string, tints: number[], extra: Partial<CosmeticItem> = {}): CosmeticItem =>
  ({ id, slot, label, tints, ...extra })

export const cosmetics: readonly CosmeticItem[] = [
  item('headwear', 'cat-ears', 'Cat ears', [4, 13]),
  item('headwear', 'fox-ears', 'Fox ears', [10, 0]),
  item('headwear', 'bunny-ears', 'Bunny ears', [0, 14]),
  item('headwear', 'big-bow', 'Big bow', [6]),
  item('headwear', 'beanie', 'Beanie', [22, 0], { hair: 'capped' }),
  item('headwear', 'cap', 'Backwards cap', [7, 0], { hair: 'capped' }),
  item('headwear', 'horns', 'Horns', [5, 8]),
  item('headwear', 'headband', 'Ribbon headband', [7, 0]),

  item('faceAccessory', 'goggles', 'Forehead goggles', [4, 23]),
  item('faceAccessory', 'visor', 'Shades', [5, 19]),
  item('faceAccessory', 'round-glasses', 'Round glasses', [27]),
  item('faceAccessory', 'mask', 'Cloth mask', [5, 0]),
  item('faceAccessory', 'kitsune', 'Kitsune mask', [0, 7]),

  item('top', 'tee', 'Tee', [0, 7]),
  item('top', 'crop', 'Crop top', [13, 0]),
  item('top', 'tank', 'Tank', [4, 0]),
  item('top', 'sailor', 'Sailor top', [0, 21, 7]),
  item('top', 'turtleneck', 'Turtleneck', [5]),
  item('top', 'dress', 'Sundress', [17, 0], { occupies: ['bottoms'] }),

  item('outerwear', 'hoodie', 'Hoodie', [13, 0]),
  item('outerwear', 'bomber', 'Bomber', [30, 10]),
  item('outerwear', 'oversized', 'Oversized jacket', [0, 22]),
  item('outerwear', 'longcoat', 'Long coat', [4, 7]),
  item('outerwear', 'haori', 'Haori', [15, 0]),

  item('bottoms', 'shorts', 'Shorts', [3, 0]),
  item('bottoms', 'pleated', 'Pleated skirt', [21, 0]),
  item('bottoms', 'cargo', 'Cargo pants', [30, 5]),
  item('bottoms', 'joggers', 'Joggers', [4, 0]),
  item('bottoms', 'wide', 'Wide-leg pants', [5]),

  item('legwear', 'socks', 'Socks', [0, 6]),
  item('legwear', 'thigh-highs', 'Thigh-highs', [5, 0]),
  item('legwear', 'striped', 'Striped thigh-highs', [0, 19]),
  item('legwear', 'tights', 'Tights', [5]),
  item('legwear', 'leg-warmers', 'Leg warmers', [13, 0]),

  item('shoes', 'sneakers', 'Sneakers', [0, 6]),
  item('shoes', 'platforms', 'Platforms', [5, 19]),
  item('shoes', 'boots', 'Combat boots', [5, 2]),
  item('shoes', 'jet-boots', 'Jet boots', [3, 10]),

  item('back', 'scarf', 'Long scarf', [7, 0]),
  item('back', 'back-bow', 'Giant bow', [19]),
  item('back', 'wings', 'Thruster wings', [1, 23]),
  item('back', 'cape', 'Cape', [8, 11]),

  item('charm', 'bell', 'Bell charm', [11, 7]),
  item('charm', 'tassel', 'Tassel', [7, 11]),
  item('charm', 'star', 'Star charm', [11]),

  item('gunbot', 'propeller', 'Propeller cap', [22, 11]),
  item('gunbot', 'crown', 'Crown', [11]),
  item('gunbot', 'gunbot-ears', 'Gunbot ears', [4, 13]),
  item('gunbot', 'tophat', 'Top hat', [5, 7]),
  item('gunbot', 'bowtie', 'Bow tie', [6]),
]

export const cosmeticById: ReadonlyMap<string, CosmeticItem> = new Map(cosmetics.map(entry => [entry.id, entry]))

export const slotLabels: Record<GearSlot, string> = {
  headwear: 'Headwear', faceAccessory: 'Face gear', top: 'Top', outerwear: 'Outerwear', bottoms: 'Bottoms',
  legwear: 'Legwear', shoes: 'Shoes', back: 'Back', charm: 'Katana charm', gunbot: 'Gunbot',
}

export const eyeLabels: Record<EyeShape, string> = {
  sparkle: 'Sparkle', round: 'Round', sharp: 'Sharp', sleepy: 'Sleepy', star: 'Star', cat: 'Cat',
}
export const browLabels: Record<BrowShape, string> = { soft: 'Soft', bold: 'Bold', angry: 'Fierce', thin: 'Thin' }
export const markLabels: Record<FaceMark, string> = {
  none: 'None', blush: 'Blush', freckles: 'Freckles', bandage: 'Bandage', whiskers: 'Whiskers', stripe: 'War paint', heart: 'Heart',
}
export const hairLabels: Record<HairStyle, string> = {
  spiky: 'Spiky', bob: 'Bob', twintails: 'Twin tails', ponytail: 'Ponytail', long: 'Long', messy: 'Messy',
  sidecut: 'Side swept', buns: 'Space buns',
}

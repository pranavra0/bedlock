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
/**
 * Sculpted styles in public/models/hair.glb; see scripts/characters/build-hair.py. A retired style ID in a saved
 * appearance falls back to the default style.
 */
export const hairStyles = ['bob', 'swept', 'ponytail'] as const

export type EyeShape = typeof eyeShapes[number]
export type BrowShape = typeof browShapes[number]
export type FaceMark = typeof faceMarks[number]
export type HairStyle = typeof hairStyles[number]

/** Slots filled by an item. A missing slot is worn empty. */
export const gearSlots = ['headwear', 'faceAccessory', 'top', 'outerwear', 'bottoms', 'legwear', 'shoes', 'back', 'charm', 'gunbot'] as const
export type GearSlot = typeof gearSlots[number]

/**
 * Fit controls: bounded ways to reshape a garment the player already wears.
 * Each value is a whole number of steps from -fitRange (the first label) to
 * +fitRange (the second), with 0 the item's designed default.
 */
export const fitAxes = ['fit', 'length', 'sleeves', 'rise', 'taper', 'sole'] as const
export type FitAxis = typeof fitAxes[number]
export const fitRange = 2

/** Control name, then the names of its two ends. */
export type FitNames = readonly [string, string, string]
export const fitNames: Record<FitAxis, FitNames> = {
  fit: ['Fit', 'Fitted', 'Relaxed'],
  length: ['Length', 'Cropped', 'Long'],
  sleeves: ['Sleeves', 'Short', 'Long'],
  rise: ['Waist', 'Low', 'High'],
  taper: ['Leg', 'Tapered', 'Flared'],
  sole: ['Sole', 'Sleek', 'Chunky'],
}

export interface CosmeticItem {
  readonly id: string
  readonly slot: GearSlot
  readonly label: string
  /** Dye channels the player can set: primary, then trim or stripe, then accent. */
  readonly tints: readonly number[]
  /** Fit controls this item offers, in display order. */
  readonly fit?: readonly FitAxis[]
  /** Item-specific names for a fit control, where the generic ones read wrong. */
  readonly fitNames?: Partial<Record<FitAxis, FitNames>>
  /** Other slots this item fills; they must be empty. */
  readonly occupies?: readonly GearSlot[]
}

/** Defaults are dye indices into `dyes`. */
const item = (slot: GearSlot, id: string, label: string, tints: number[], extra: Partial<CosmeticItem> = {}): CosmeticItem =>
  ({ id, slot, label, tints, ...extra })

const top = ['fit', 'length', 'sleeves'] as const
const outer = { sleeves: ['Sleeves', 'Pushed up', 'Full'] } as const satisfies CosmeticItem['fitNames']
const skirt = { length: ['Length', 'Mini', 'Midi'], taper: ['Shape', 'Pencil', 'A-line'] } as const satisfies CosmeticItem['fitNames']
const height = (low: string, high: string): FitNames => ['Height', low, high]

export const cosmetics: readonly CosmeticItem[] = [
  item('headwear', 'relay-clip', 'Relay radio clip', [7, 0, 5]),
  item('headwear', 'cat-ears', 'Cat ears', [4, 13]),
  item('headwear', 'fox-ears', 'Fox ears', [10, 0]),
  item('headwear', 'bunny-ears', 'Bunny ears', [0, 14]),
  item('headwear', 'big-bow', 'Big bow', [6]),
  item('headwear', 'beanie', 'Beanie', [22, 0]),
  item('headwear', 'cap', 'Backwards cap', [7, 0]),
  item('headwear', 'horns', 'Horns', [5, 8]),
  item('headwear', 'headband', 'Ribbon headband', [7, 0]),

  item('faceAccessory', 'goggles', 'Forehead goggles', [4, 23]),
  item('faceAccessory', 'visor', 'Shades', [5, 19]),
  item('faceAccessory', 'round-glasses', 'Round glasses', [27]),
  item('faceAccessory', 'mask', 'Cloth mask', [5, 0]),
  item('faceAccessory', 'kitsune', 'Kitsune mask', [0, 7]),

  item('top', 'relay-crop', 'Relay race crop', [0, 5, 7], { fit: ['length'] }),
  item('top', 'tee', 'Tee', [0, 7], { fit: top }),
  item('top', 'crop', 'Crop top', [13, 0], { fit: top }),
  item('top', 'tank', 'Tank', [4, 0], { fit: ['fit', 'length'] }),
  item('top', 'sailor', 'Sailor top', [0, 21, 7], { fit: top }),
  item('top', 'turtleneck', 'Turtleneck', [5], { fit: top }),
  item('top', 'dress', 'Sundress', [17, 0], { occupies: ['bottoms'], fit: ['length', 'taper', 'rise'], fitNames: skirt }),

  item('outerwear', 'hoodie', 'Hoodie', [13, 0], { fit: top, fitNames: outer }),
  item('outerwear', 'bomber', 'Bomber', [30, 10], { fit: top, fitNames: outer }),
  item('outerwear', 'oversized', 'Oversized jacket', [0, 22], { fit: top, fitNames: outer }),
  item('outerwear', 'longcoat', 'Long coat', [4, 7], { fit: top, fitNames: outer }),
  item('outerwear', 'haori', 'Haori', [15, 0], { fit: top, fitNames: outer }),

  item('bottoms', 'relay-shorts', 'Relay sprint shorts', [7, 5, 0], { fit: ['length', 'rise'] }),
  item('bottoms', 'shorts', 'Shorts', [3, 0], { fit: ['fit', 'length', 'rise'] }),
  item('bottoms', 'pleated', 'Pleated skirt', [21, 0], { fit: ['length', 'taper', 'rise'], fitNames: skirt }),
  item('bottoms', 'cargo', 'Cargo pants', [30, 5], { fit: ['fit', 'taper', 'length', 'rise'] }),
  item('bottoms', 'joggers', 'Joggers', [4, 0], { fit: ['fit', 'taper', 'length', 'rise'] }),
  item('bottoms', 'wide', 'Wide-leg pants', [5], { fit: ['fit', 'taper', 'length', 'rise'] }),

  item('legwear', 'relay-stockings', 'Relay race thigh-highs', [5, 7, 0]),
  item('legwear', 'socks', 'Socks', [0, 6], { fit: ['length'], fitNames: { length: height('Ankle', 'Knee') } }),
  item('legwear', 'thigh-highs', 'Thigh-highs', [5, 0], { fit: ['length'], fitNames: { length: height('Over-knee', 'High thigh') } }),
  item('legwear', 'striped', 'Striped thigh-highs', [0, 19], { fit: ['length'], fitNames: { length: height('Over-knee', 'High thigh') } }),
  item('legwear', 'tights', 'Tights', [5]),
  item('legwear', 'leg-warmers', 'Leg warmers', [13, 0], { fit: ['fit', 'length'], fitNames: { fit: ['Slouch', 'Neat', 'Slouchy'], length: height('Low', 'Knee') } }),

  item('shoes', 'relay-boots', 'Relay track boots', [0, 5, 7]),
  item('shoes', 'sneakers', 'Sneakers', [0, 6], { fit: ['sole', 'length'], fitNames: { length: ['Cut', 'Low', 'High-top'] } }),
  item('shoes', 'platforms', 'Platforms', [5, 19], { fit: ['sole', 'length'], fitNames: { length: ['Cut', 'Low', 'Ankle'] } }),
  item('shoes', 'boots', 'Combat boots', [5, 2], { fit: ['sole', 'length'], fitNames: { length: ['Shaft', 'Ankle', 'Knee'] } }),
  item('shoes', 'jet-boots', 'Jet boots', [3, 10], { fit: ['sole', 'length'], fitNames: { length: ['Shaft', 'Ankle', 'Knee'] } }),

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

/** The names a fit control shows for an item. */
export const fitNamesOf = (item: CosmeticItem, axis: FitAxis) => item.fitNames?.[axis] ?? fitNames[axis]

export const cosmeticById: ReadonlyMap<string, CosmeticItem> = new Map(cosmetics.map(entry => [entry.id, entry]))

/** The live wardrobe. The full catalog also resolves previously saved pieces. */
const wardrobeIds = new Set([
  'relay-clip', 'headband', 'visor', 'round-glasses',
  'relay-crop', 'tank', 'turtleneck', 'relay-shorts', 'joggers',
  'relay-stockings', 'socks', 'tights', 'relay-boots', 'sneakers',
  'tassel', 'star', 'propeller', 'bowtie',
])
export const wardrobe = cosmetics.filter(item => wardrobeIds.has(item.id))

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
export const hairLabels: Record<HairStyle, string> = { bob: 'Bob', swept: 'Swept', ponytail: 'Ponytail' }

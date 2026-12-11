import { BufferGeometry, Float32BufferAttribute, FrontSide, MathUtils, Matrix4, Mesh, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three'
import { cosmeticById, fitRange, type FitAxis } from '../../../../packages/content/cosmetics/catalog'
import type { Anatomy, CoverGroup } from './anatomy'
import { gather, relax, weld, weldedNormals } from './surface'
import { GarmentMaterial, inked, type GarmentPaint } from './paint'

/**
 * Garments grown from the body itself. A shell copies the covered part of the
 * body's skinned mesh, pushed out along its normals, so it bends exactly like
 * the body and fits both base bodies. Coverage is a signed distance carried
 * per vertex; the shader trims at zero, which gives clean hems across
 * triangles. Skirts and coat tails are generated cones skinned to the hips
 * and thighs.
 */

type Span = readonly [number, number]
const all: Span = [-9, 9]

export interface ShellRecipe {
  cover: Partial<Record<CoverGroup, Span>>
  /** Offset from the skin, in metres. */
  thickness: number
  /** Torso hem height, level all round: 0 at the hip joint, 1 at the base of the ribs. */
  hem?: number
  /** Waistband height for bottoms, in the same units; the garment covers below it. */
  waist?: number
  waistband?: number
  /** Sleeve end: 0 at the shoulder, 1 at the elbow, 2 at the wrist. */
  cuff?: number
  /** Leg hem: 0 at the hip, 1 at the knee, 2 at the ankle. */
  inseam?: number
  /** Top of legwear and footwear, in the same units; covers down to the toes. */
  rim?: number
  /**
   * How much of the gap between the body and a straight fall the fabric
   * fills, 0 to 1: a torso hangs from the shoulders, sleeves from the upper arm,
   * legs from the upper thigh. This is what makes loose clothes hang instead
   * of inflating around every curve.
   */
  drape?: { torso?: number; sleeves?: number; legs?: number }
  /** Shape below the knee and elbow: -1 tapers to a cuff, +1 flares. */
  taper?: number
  /** Extra offset on downward-facing surfaces, for soles. */
  sole?: number
  /** Leaves the front open, this many metres either side of the centre line. */
  open?: number
  /** Cut in bind space, independent of the neck's skin weights. */
  neckline?: 'crew' | 'tank' | 'dress' | 'open' | 'notched'
  /** Contrast panel cut for a fitted layer. */
  panel?: 'outer-leg' | 'side-seam' | ((across: number, rise: number, front: boolean) => number)
  /** Relaxation passes: more for heavier fabric and for footwear. */
  smooth?: number
  /** Footwear: fills each cross-section of the foot to its outer envelope, so toes merge into a toe box. */
  last?: boolean
}

export interface SkirtRecipe {
  /** Height of the waistband: 0 at the hip joint, 1 at the base of the ribs. */
  waist: number
  length: number
  flare: number
  pleats?: number
  /** Opening at the front, in radians either side of centre. */
  open?: number
  /** Opening at the back, in radians either side of centre. */
  split?: number
}

/** Fit steps for one item, scaled to -1..1 per control. Missing controls are 0. */
export type Fit = Partial<Record<FitAxis, number>>

/** The item's designed default at 0, `low` at -1 and `high` at +1. */
const dial = (value: number | undefined, low: number, mid: number, high: number) => {
  const k = value ?? 0
  return k < 0 ? mid + (mid - low) * k : mid + (high - mid) * k
}

const torso = { pelvis: all, spine_01: all, spine_02: all, spine_03: all, clavicle: all, thigh: all } as const
const legs = { pelvis: all, spine_01: all, spine_02: all } as const
const feet = { foot: all, ball: all } as const

/** A top's shared shape, from its fit, length and sleeve dials. */
function top(fit: Fit, shape: {
  hem: [number, number, number]; cuff?: [number, number, number]; thickness: [number, number, number]
  drape: [number, number, number]; cover?: ShellRecipe['cover']; open?: number; taper?: number; neckline?: ShellRecipe['neckline']
}): ShellRecipe {
  const drape = dial(fit.fit, ...shape.drape)
  return {
    cover: shape.cover ?? torso, thickness: dial(fit.fit, ...shape.thickness), hem: dial(fit.length, ...shape.hem),
    cuff: shape.cuff && dial(fit.sleeves, ...shape.cuff), open: shape.open, taper: shape.taper,
    neckline: shape.neckline ?? (shape.cover?.neck ? undefined : shape.open ? 'open' : 'crew'),
    drape: { torso: drape, sleeves: Math.min(1, drape * 1.1) }, smooth: Math.round(1 + drape * 8),
  }
}

function bottoms(fit: Fit, shape: { inseam: [number, number, number]; thickness: [number, number, number]; drape: [number, number, number]; taper: [number, number, number] }): ShellRecipe {
  const drape = dial(fit.fit, ...shape.drape)
  return {
    cover: legs, waist: dial(fit.rise, 0.12, 0.4, 0.78), inseam: dial(fit.length, ...shape.inseam), thickness: dial(fit.fit, ...shape.thickness),
    drape: { torso: drape * 0.3, legs: drape }, taper: dial(fit.taper, ...shape.taper), smooth: Math.round(1 + drape * 8),
  }
}

function footwear(fit: Fit, rim: [number, number, number], thickness: number, sole: [number, number, number]): ShellRecipe {
  return { cover: feet, rim: dial(fit.length, ...rim), thickness, sole: dial(fit.sole, ...sole), smooth: 16, last: true }
}

/** What each garment is made of, shaped by its fit controls. */
export function garmentRecipe(id: string, fit: Fit): { shells: ShellRecipe[]; skirt?: SkirtRecipe; tuckAt?: number } {
  switch (id) {
    case 'relay-crop': return { shells: [{
      ...top(fit, { hem: [1.20, 1.08, 0.90], thickness: [0.0035, 0.0045, 0.0055], drape: [0.04, 0.09, 0.19], neckline: 'notched' }),
      smooth: 2,
      panel: (across, rise, front) => front
        ? Math.max(Math.min(rise - 0.73, -across - 0.24), 0.20 + 0.23 * across - rise)
        : 0.34 + 0.21 * across - rise,
    }] }
    case 'relay-shorts': return { shells: [{
      cover: legs, waist: dial(fit.rise, 0.29, 0.45, 0.63), inseam: dial(fit.length, 0.20, 0.25, 0.36),
      thickness: 0.0045, smooth: 2, waistband: 0.023, panel: 'side-seam',
    }] }
    case 'relay-stockings': return { shells: [
      { cover: feet, rim: 0.40, thickness: 0.0038, smooth: 2, panel: 'outer-leg' },
    ] }
    case 'relay-boots': return { shells: [], tuckAt: 1.72 }
    case 'tee': return { shells: [top(fit, { hem: [0.95, 0.28, -0.12], cuff: [0.18, 0.5, 0.92], thickness: [0.0025, 0.006, 0.014], drape: [0, 0.48, 0.92] })] }
    case 'crop': return { shells: [top(fit, { hem: [1.22, 0.98, 0.62], cuff: [0.1, 0.24, 0.6], thickness: [0.0025, 0.005, 0.012], drape: [0, 0.26, 0.75] })] }
    case 'tank': return { shells: [top(fit, { hem: [0.94, 0.66, 0.42], thickness: [0.003, 0.004, 0.006], drape: [0.02, 0.09, 0.21], neckline: 'tank' })] }
    case 'sailor': return { shells: [top(fit, { hem: [0.85, 0.42, 0], cuff: [0.22, 0.5, 1.0], thickness: [0.006, 0.009, 0.015], drape: [0.15, 0.4, 0.85] })] }
    case 'turtleneck': return { shells: [top(fit, { hem: [1.06, 0.66, 0.36], cuff: [1.2, 1.93, 1.98], thickness: [0.003, 0.004, 0.007], drape: [0.02, 0.10, 0.20], cover: { ...torso, neck: [-9, 0.75] }, taper: -0.6 })] }
    case 'dress': {
      const waist = dial(fit.rise, 0.45, 0.7, 0.95)
      return {
        shells: [{ cover: torso, neckline: 'dress', thickness: 0.004, hem: waist - 0.12, drape: { torso: 0.24 }, smooth: 3 }],
        skirt: { waist, length: dial(fit.length, 0.28, 0.42, 0.62), flare: dial(fit.taper, 0.15, 0.34, 0.6), pleats: 9 },
      }
    }
    case 'hoodie': return { shells: [top(fit, { hem: [0.62, 0.12, -0.15], cuff: [1.3, 1.95, 1.99], thickness: [0.007, 0.014, 0.023], drape: [0.52, 0.84, 1], taper: -0.8 })] }
    case 'bomber': return { shells: [top(fit, { hem: [0.75, 0.42, 0.1], cuff: [1.3, 1.94, 1.99], thickness: [0.008, 0.015, 0.022], drape: [0.43, 0.73, 0.95], open: 0.014, taper: -0.9 })] }
    case 'oversized': return { shells: [top(fit, { hem: [0.35, -0.05, -0.15], cuff: [1.2, 1.62, 1.95], thickness: [0.011, 0.018, 0.026], drape: [0.65, 0.9, 1], open: 0.044, taper: -0.6 })] }
    case 'longcoat': return {
      shells: [top(fit, { hem: [-0.05, -0.05, -0.05], cuff: [1.35, 1.95, 1.99], thickness: [0.013, 0.018, 0.026], drape: [0.2, 0.45, 0.8], open: 0.045, taper: -0.4 })],
      skirt: { waist: 0.55, length: dial(fit.length, 0.36, 0.58, 0.82), flare: dial(fit.fit, 0.16, 0.28, 0.45), open: 0.32, split: 0.12 },
    }
    case 'haori': return {
      shells: [top(fit, { hem: [-0.05, -0.05, -0.05], cuff: [1.05, 1.45, 1.85], thickness: [0.02, 0.026, 0.032], drape: [0.6, 0.85, 1], open: 0.06, taper: 0.9 })],
      skirt: { waist: 0.65, length: dial(fit.length, 0.16, 0.3, 0.56), flare: dial(fit.fit, 0.15, 0.25, 0.4), open: 0.38 },
    }
    case 'shorts': return { shells: [bottoms(fit, { inseam: [0.12, 0.3, 0.72], thickness: [0.003, 0.009, 0.018], drape: [0, 0.42, 0.9], taper: [0, 0.2, 0.6] })] }
    case 'pleated': {
      const waist = dial(fit.rise, 0.3, 0.55, 0.9)
      return {
        shells: [{ cover: legs, waist: waist * 0.7, inseam: 0.05, thickness: 0.006 }],
        skirt: { waist, length: dial(fit.length, 0.19, 0.27, 0.46), flare: dial(fit.taper, 0.12, 0.32, 0.55), pleats: 18 },
      }
    }
    case 'cargo': return { shells: [bottoms(fit, { inseam: [1.5, 1.93, 2.02], thickness: [0.006, 0.012, 0.021], drape: [0.12, 0.57, 1], taper: [-1, -0.25, 0.5] })] }
    case 'joggers': return { shells: [bottoms(fit, { inseam: [1.55, 1.95, 2.02], thickness: [0.004, 0.007, 0.009], drape: [0.07, 0.15, 0.23], taper: [-1, -0.8, -0.42] })] }
    case 'wide': return { shells: [bottoms(fit, { inseam: [1.55, 2.0, 2.06], thickness: [0.012, 0.015, 0.02], drape: [0.65, 0.92, 1], taper: [0, 0.55, 1] })] }
    case 'socks': return { shells: [{ cover: feet, rim: dial(fit.length, 1.86, 1.66, 1.05), thickness: 0.004, smooth: 8, last: true }] }
    case 'thigh-highs':
    case 'striped': return { shells: [{ cover: feet, rim: dial(fit.length, 0.85, 0.34, 0.12), thickness: 0.0045, smooth: 8, last: true }] }
    case 'tights': return { shells: [{ cover: { ...legs, ...feet, thigh: all, calf: all }, waist: 0.35, thickness: 0.0025, smooth: 1 }] }
    case 'leg-warmers': {
      const rim = dial(fit.length, 1.55, 1.25, 1.0)
      return { shells: [{ cover: { calf: [rim - 1, 0.97] }, thickness: dial(fit.fit, 0.01, 0.017, 0.026), smooth: Math.round(dial(fit.fit, 4, 8, 14)) }] }
    }
    case 'sneakers': return { shells: [footwear(fit, [1.88, 1.86, 1.7], 0.012, [0.006, 0.013, 0.026])] }
    case 'platforms': return { shells: [footwear(fit, [1.86, 1.8, 1.55], 0.013, [0.018, 0.032, 0.05])] }
    case 'boots': return { shells: [footwear(fit, [1.75, 1.4, 1.05], 0.015, [0.008, 0.014, 0.03])] }
    case 'jet-boots': return { shells: [footwear(fit, [1.6, 1.3, 1.08], 0.017, [0.01, 0.016, 0.03])] }
    default: return { shells: [] }
  }
}

/** A worn item's fit steps as -1..1 per control. */
export function fitOf(id: string, steps: readonly number[] = []): Fit {
  const fit: Fit = {}
  cosmeticById.get(id)?.fit?.forEach((axis, at) => { fit[axis] = (steps[at] ?? 0) / fitRange })
  return fit
}

/** Paint, by item, from its dye colours (primary, trim or stripe, accent). */
export function garmentPaint(id: string, colors: number[]): GarmentPaint {
  const [base, second = base, third = second] = colors
  switch (id) {
    case 'relay-crop': return { base, trim: second, panel: third, trimWidth: 0.007 }
    case 'relay-shorts': return { base, trim: second, panel: third, trimWidth: 0.010 }
    case 'relay-stockings': return { base, trim: second, trimWidth: 0.025, panel: third }
    case 'striped': return { base, stripe: second, stripeFrequency: 22, stripeDuty: 0.5 }
    case 'leg-warmers': return { base, stripe: second, stripeFrequency: 70, stripeDuty: 0.25 }
    case 'thigh-highs':
    case 'socks':
    case 'tee':
    case 'crop':
    case 'tank':
    case 'turtleneck':
    case 'shorts':
    case 'joggers':
    case 'hoodie':
    case 'oversized':
    case 'longcoat':
    case 'haori':
    case 'dress':
    case 'pleated':
      return { base, trim: second, trimWidth: 0.007 }
    case 'sailor': return { base, trim: second, trimWidth: 0.02 }
    case 'bomber': return { base, trim: second, trimWidth: 0.017 }
    case 'sneakers':
    case 'platforms':
    case 'boots':
    case 'jet-boots':
      return { base, trim: second, trimWidth: 0.02 }
    default: return { base }
  }
}

const edge = 0.1
/** Shell layers draw outward in this order, so overlapping garments don't fight. */
export const layerOf: Record<string, number> = { legwear: 0, bottoms: 1, top: 2, shoes: 3, outerwear: 4 }

const torsoGroups = new Set<CoverGroup | undefined>(['pelvis', 'spine_01', 'spine_02', 'spine_03'])
const panelCurve = 0.03

/** Sets a two-bone limb's spans so cover ends (or starts) at `at`: 0 at the first joint, 1 at the second, 2 at the third. */
function limbSpan(cover: Partial<Record<CoverGroup, Span>>, upper: CoverGroup, lower: CoverGroup, at: number, side: 'end' | 'start') {
  if (side === 'end') {
    if (at <= 1) { cover[upper] = [-9, at]; delete cover[lower] } else { cover[upper] = all; cover[lower] = [-9, at - 1] }
  } else if (at < 1) { cover[upper] = [at, 9]; cover[lower] = all } else { delete cover[upper]; cover[lower] = [at - 1, 9] }
}

interface Limb { joints: [Vector3, Vector3, Vector3]; radius: number; end: number }
interface TorsoDrape {
  center: Vector3
  halfWidth: number
  front: Float32Array
  step: number
  low: number
  chestAt: number
}

interface Drapes { torso: TorsoDrape; arms: Limb[]; legs: Limb[] }
const drapeCache = new WeakMap<Anatomy, Drapes>()

function torsoDrape(anatomy: Anatomy): TorsoDrape {
  const neck = anatomy.bindPosition('neck_01')
  const chest = anatomy.bindPosition('spine_03')
  const hip = anatomy.bindPosition('pelvis')
  const halfWidth = anatomy.bindPosition('upperarm_l').distanceTo(anatomy.bindPosition('upperarm_r')) / 2
  const low = hip.y - 0.06
  const step = 0.018
  const front = new Float32Array(Math.ceil((neck.y - low) / step) + 1).fill(-Infinity)
  for (let at = 0; at < anatomy.positions.length; at += 3) {
    const x = anatomy.positions[at], y = anatomy.positions[at + 1], z = anatomy.positions[at + 2]
    if (!torsoGroups.has(anatomy.dominant(at / 3)) || z < chest.z + 0.01) continue
    const row = Math.round((y - low) / step)
    if (row < 0 || row >= front.length) continue
    const across = (x - neck.x) / halfWidth
    // Fit one shallow convex panel across the ribs. Sampling the outer envelope
    // in this space bridges the center of the chest and softens the underbust.
    front[row] = Math.max(front[row], z + panelCurve * across * across)
  }
  const chestAt = Math.round((chest.y - low) / step)
  for (let row = 0; row < front.length; row++) {
    if (Number.isFinite(front[row])) continue
    let above = row + 1
    while (above < front.length && !Number.isFinite(front[above])) above++
    const below = front[row - 1]
    front[row] = Number.isFinite(below) && above < front.length ? MathUtils.lerp(below, front[above], 1 / (above - row + 1))
      : Number.isFinite(below) ? below : front[above] ?? chest.z
  }
  const fall = Math.max(...front.slice(chestAt - 4, chestAt + 3))
  for (let row = 0; row < chestAt; row++) front[row] = Math.max(front[row], fall - 0.18 * (chestAt - row) * step)
  const profile = front.slice()
  for (let row = 1; row < front.length - 1; row++) front[row] = (profile[row - 1] + 2 * profile[row] + profile[row + 1]) / 4
  return { center: chest, halfWidth, front, step, low, chestAt }
}

function panelDepth(shape: TorsoDrape, across: number, bodyY: number) {
  const row = MathUtils.clamp((bodyY - shape.low) / shape.step, 0, shape.front.length - 1)
  const lower = Math.floor(row)
  const front = MathUtils.lerp(shape.front[lower], shape.front[Math.min(lower + 1, shape.front.length - 1)], row - lower)
  const drop = 0.012 * (1 - MathUtils.smoothstep(row, shape.chestAt, shape.chestAt + 5))
  return front - panelCurve * across * across + drop
}

function panelWeight(shape: TorsoDrape, x: number, z: number) {
  const across = Math.abs(x - shape.center.x) / shape.halfWidth
  const face = 1 - MathUtils.smoothstep(across, 0.89, 1.26)
  return face * MathUtils.smoothstep(z - shape.center.z, -0.008, 0.043)
}

function hangTorso(point: Vector3, bodyY: number, shape: TorsoDrape, amount: number, ease: number) {
  const x = point.x - shape.center.x
  const across = Math.abs(x) / shape.halfWidth
  point.z += Math.max(0, panelDepth(shape, across, bodyY) + ease - point.z) * amount * panelWeight(shape, point.x, point.z)
  // Allow some room through the waist while leaving the shoulders and hips
  // as the widest points of the silhouette.
  const row = (bodyY - shape.low) / shape.step
  const waist = MathUtils.smoothstep(row, 1, 7) * (1 - MathUtils.smoothstep(row, shape.chestAt - 4, shape.chestAt + 1))
  const side = MathUtils.smoothstep(across, 0.35, 0.8)
  const width = shape.halfWidth * 0.93 + ease
  point.x += Math.sign(x) * Math.max(0, width - Math.abs(x)) * side * waist * amount
}

function necklineCut(anatomy: Anatomy, neckline: NonNullable<ShellRecipe['neckline']>) {
  const neck = anatomy.bindPosition('neck_01')
  const chest = anatomy.bindPosition('spine_03')
  const shoulder = anatomy.bindPosition('upperarm_l')
  const halfWidth = shoulder.distanceTo(anatomy.bindPosition('upperarm_r')) / 2
  const length = neck.y - chest.y
  const notched = neckline === 'notched'
  const sleeveless = neckline === 'tank' || neckline === 'dress' || notched
  const frontDrop = notched ? 0.98 : neckline === 'dress' ? 0.92 : neckline === 'tank' ? 0.80 : neckline === 'open' ? 0.74 : 0.39
  const backDrop = sleeveless ? 0.52 : 0.18
  const inner = halfWidth * (notched ? 0.54 : neckline === 'dress' ? 0.64 : neckline === 'tank' ? 0.55 : 0.51)
  return (x: number, y: number, z: number) => {
    const across = Math.abs(x - neck.x)
    const front = MathUtils.smoothstep(z - neck.z, -0.034, 0.042)
    const drop = length * MathUtils.lerp(backDrop, frontDrop, front)
    const scoop = Math.min(1, notched ? across / inner : (across / inner) ** 2)
    let cut = Math.max(across - inner, neck.y + 0.010 - drop * (1 - scoop) - y)
    if (sleeveless) {
      const pit = neck.y - length * 1.17
      const taper = MathUtils.smoothstep(y, pit, shoulder.y + 0.025)
      const armhole = halfWidth * MathUtils.lerp(1.13, neckline === 'dress' ? 0.86 : 0.90, taper)
      // Curve the front of the armhole upward so it clears the bust.
      const frontRise = length * 0.55 * MathUtils.smoothstep(z - shoulder.z, length * 0.22, length)
      cut = Math.min(cut, Math.max(pit + frontRise - y, armhole - across))
    }
    return cut
  }
}

/** Nearest point on a two-bone limb: `u` runs 0 to 1 down the first bone and 1 to 2 down the second. */
function onLimb(limb: Limb, x: number, y: number, z: number) {
  let best = { u: 0, distance: Infinity, cx: 0, cy: 0, cz: 0 }
  for (let bone = 0; bone < 2; bone++) {
    const a = limb.joints[bone]
    const b = limb.joints[bone + 1]
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
    const t = MathUtils.clamp(((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1)
    const cx = a.x + dx * t, cy = a.y + dy * t, cz = a.z + dz * t
    const distance = Math.hypot(x - cx, y - cy, z - cz)
    if (distance < best.distance) best = { u: bone + t, distance, cx, cy, cz }
  }
  return best
}

/** Reference shapes fabric falls from: the torso envelope and each limb's upper and cuff radii. */
function drapes(anatomy: Anatomy): Drapes {
  const cached = drapeCache.get(anatomy)
  if (cached) return cached
  const count = anatomy.positions.length / 3
  const limb = (names: string[], group: CoverGroup, cuff: CoverGroup): Limb => {
    const joints = names.map(name => anatomy.bindPosition(name)) as Limb['joints']
    const shape: Limb = { joints, radius: 0, end: 0 }
    let sum = 0, max = 0, n = 0, end = 0, m = 0
    for (let vertex = 0; vertex < count; vertex++) {
      const x = anatomy.positions[vertex * 3], y = anatomy.positions[vertex * 3 + 1], z = anatomy.positions[vertex * 3 + 2]
      const owner = anatomy.dominant(vertex)
      if (owner !== group && owner !== cuff) continue
      const near = onLimb(shape, x, y, z)
      if (near.distance > 0.2) continue
      if (owner === group && near.u > 0.12 && near.u < 0.32) { sum += near.distance; max = Math.max(max, near.distance); n++ }
      if (owner === cuff && near.u > 1.85 && near.u < 1.97) { end += near.distance; m++ }
    }
    shape.radius = n ? sum / n * 0.7 + max * 0.3 : 0.06
    shape.end = m ? end / m : shape.radius * 0.6
    return shape
  }
  const result: Drapes = {
    torso: torsoDrape(anatomy),
    arms: ['l', 'r'].map(side => limb([`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`], 'upperarm', 'lowerarm')),
    legs: ['l', 'r'].map(side => limb([`thigh_${side}`, `calf_${side}`, `foot_${side}`], 'thigh', 'calf')),
  }
  drapeCache.set(anatomy, result)
  return result
}

/** Moves a point radially away from a limb so it sits at least `fill` of the way out to `target`. */
function hang(point: Vector3, limbs: Limb[], amount: number, offset: number, taper: number, flareReach: number) {
  if (amount <= 0) return
  let near = onLimb(limbs[0], point.x, point.y, point.z)
  let limb = limbs[0]
  const other = onLimb(limbs[1], point.x, point.y, point.z)
  if (other.distance < near.distance) { near = other; limb = limbs[1] }
  if (near.distance < 1e-4) return
  // A straight fall: full width at the top, easing to a little under it by the knee or elbow.
  let target = limb.radius * (1 - 0.2 * MathUtils.smoothstep(near.u, 0.3, 1)) + offset
  const below = MathUtils.smoothstep(near.u, 0.5, 2)
  if (taper < 0) target += (limb.end + offset * 0.6 - target) * -taper * below
  else target += taper * flareReach * Math.max(0, near.u - 1)
  const gap = target - near.distance
  if (gap <= 0) return
  const scale = (near.distance + gap * amount) / near.distance
  point.set(near.cx + (point.x - near.cx) * scale, near.cy + (point.y - near.cy) * scale, near.cz + (point.z - near.cz) * scale)
}

export function buildShell(anatomy: Anatomy, recipe: ShellRecipe, paint: GarmentPaint, layer: number) {
  const source = anatomy.body.geometry
  const count = source.getAttribute('position').count
  const coverage = new Float32Array(count)
  const cover = { ...recipe.cover }
  const neckline = recipe.neckline && necklineCut(anatomy, recipe.neckline)
  if (neckline) cover.neck = all
  if (recipe.neckline === 'tank' || recipe.neckline === 'dress' || recipe.neckline === 'notched') cover.upperarm = [-9, 0.08]
  if (recipe.cuff !== undefined) limbSpan(cover, 'upperarm', 'lowerarm', recipe.cuff, 'end')
  if (recipe.inseam !== undefined) limbSpan(cover, 'thigh', 'calf', recipe.inseam, 'end')
  if (recipe.rim !== undefined) limbSpan(cover, 'thigh', 'calf', recipe.rim, 'start')
  const boneSpans = anatomy.axes.map(axis => axis.group ? cover[axis.group] : undefined)
  const hip = anatomy.bindPosition('pelvis').y
  const ribs = anatomy.bindPosition('spine_02').y
  const hemY = recipe.hem === undefined ? undefined : hip + (ribs - hip) * recipe.hem
  const waistY = recipe.waist === undefined ? undefined : hip + (ribs - hip) * recipe.waist
  const chest = anatomy.bindPosition('spine_03')
  for (let vertex = 0; vertex < count; vertex++) {
    const x = anatomy.positions[vertex * 3], y = anatomy.positions[vertex * 3 + 1], z = anatomy.positions[vertex * 3 + 2]
    let value = anatomy.blend(source, vertex, (bone, t) => {
      const span = boneSpans[bone]
      if (!span) return -edge
      const axis = anatomy.axes[bone]
      return MathUtils.clamp(Math.min(t - span[0], span[1] - t) * axis.length, -edge, edge)
    })
    if (hemY !== undefined) value = Math.min(value, y - hemY)
    if (waistY !== undefined) value = Math.min(value, waistY - y)
    if (neckline) value = Math.min(value, neckline(x, y, z))
    if (recipe.open !== undefined) {
      // Keep the opening vertical down the front and let it join the collar.
      value = Math.min(value, Math.max(chest.z + 0.012 - z, Math.abs(x - chest.x) - recipe.open))
    }
    coverage[vertex] = value
  }
  const index = source.getIndex()!
  const keep: number[] = []
  for (let face = 0; face < index.count; face += 3) {
    const a = index.getX(face)
    const b = index.getX(face + 1)
    const c = index.getX(face + 2)
    if (Math.max(coverage[a], coverage[b], coverage[c]) > -0.004) keep.push(a, b, c)
  }
  const remap = new Map<number, number>()
  const order: number[] = []
  const indices = keep.map(vertex => {
    let at = remap.get(vertex)
    if (at === undefined) {
      at = order.length
      remap.set(vertex, at)
      order.push(vertex)
    }
    return at
  })

  // Shape the cloth in bind space: offset from the skin, then let it fall.
  const groups = anatomy.axes.map(axis => axis.group)
  const skinIndex = source.getAttribute('skinIndex')
  const skinWeight = source.getAttribute('skinWeight')
  const share = (vertex: number, test: (group: CoverGroup | undefined) => boolean) => {
    let total = 0
    for (let influence = 0; influence < 4; influence++) {
      if (test(groups[skinIndex.getComponent(vertex, influence)])) total += skinWeight.getComponent(vertex, influence)
    }
    return total
  }
  const shape = recipe.drape ? drapes(anatomy) : undefined
  const torsoEase = MathUtils.smoothstep(recipe.drape?.torso ?? 0, 0, 0.86)
  const taper = recipe.taper ?? 0
  const base = recipe.thickness + layer * 0.001
  const body = new Float32Array(order.length * 3)
  const normals = new Float32Array(order.length * 3)
  const cloth = new Float32Array(order.length * 3)
  const tension = new Float32Array(order.length)
  const point = new Vector3()
  const normal = new Vector3()
  let ground = Infinity
  order.forEach((vertex, at) => {
    for (let axis = 0; axis < 3; axis++) {
      body[at * 3 + axis] = anatomy.positions[vertex * 3 + axis]
      normals[at * 3 + axis] = anatomy.normals[vertex * 3 + axis]
    }
    ground = Math.min(ground, body[at * 3 + 1])
    const facing = normals[at * 3 + 1]
    let offset = base
    if (recipe.sole && facing < -0.55) offset += recipe.sole * Math.min(1, (-facing - 0.55) / 0.3)
    point.fromArray(body, at * 3)
    normal.fromArray(normals, at * 3)
    const trunk = share(vertex, group => torsoGroups.has(group) || group === 'clavicle')
    const panel = torsoEase * trunk * MathUtils.smoothstep(normal.z, 0.24, 0.84)
    if (shape) tension[at] = torsoEase * trunk * panelWeight(shape.torso, point.x, point.z)
      * (1 - MathUtils.smoothstep(point.y, chest.y + 0.045, chest.y + 0.11))
    // On the face of a loose panel the seam allowance goes forward. An offset
    // along every skin normal pulls the cloth into the curves under it.
    point.addScaledVector(normal, offset * (1 - panel))
    point.z += offset * panel
    if (shape && recipe.drape) {
      const { sleeves = 0, legs = 0 } = recipe.drape
      if (torsoEase > 0 && trunk > 0) hangTorso(point, body[at * 3 + 1], shape.torso, torsoEase * trunk, offset)
      const arm = share(vertex, group => group === 'upperarm' || group === 'lowerarm')
      if (sleeves > 0 && arm > 0) hang(point, shape.arms, sleeves * arm, offset, taper, 0.07)
      const leg = share(vertex, group => group === 'thigh' || group === 'calf')
      if (legs > 0 && leg > 0) hang(point, shape.legs, legs * leg, offset, taper, 0.1)
    }
    point.toArray(cloth, at * 3)
  })

  if (recipe.last) shoeLast(anatomy, order, cloth, share)

  // Relax the cloth so it drapes over the sculpt instead of printing every muscle, then keep it off the skin.
  const welded = weld(body, indices)
  if (recipe.smooth) {
    const points = gather(cloth, welded)
    relax(points, welded, new Float32Array(welded.count).fill(1), recipe.smooth)
    order.forEach((_, at) => {
      const p = welded.group[at] * 3
      cloth[at * 3] = points[p]; cloth[at * 3 + 1] = points[p + 1]; cloth[at * 3 + 2] = points[p + 2]
    })
  }
  const minimum = base * 0.7
  const sole = recipe.sole ? ground - recipe.sole - base * 0.5 : -Infinity
  order.forEach((_, at) => {
    const i = at * 3
    const lift = (cloth[i] - body[i]) * normals[i] + (cloth[i + 1] - body[i + 1]) * normals[i + 1] + (cloth[i + 2] - body[i + 2]) * normals[i + 2]
    const bridged = shape && torsoEase > 0.5 && cloth[i + 2] - body[i + 2] > base * 1.7
      && Math.abs(body[i] - shape.torso.center.x) < shape.torso.halfWidth * 0.94
      && body[i + 2] > shape.torso.center.z + 0.04 && body[i + 1] > shape.torso.low
    if (!bridged && lift < minimum) for (let axis = 0; axis < 3; axis++) cloth[i + axis] += normals[i + axis] * (minimum - lift)
    // Soles are flat: nothing hangs below the tread.
    cloth[i + 1] = Math.max(cloth[i + 1], sole)
  })

  const inverseBind = anatomy.body.bindMatrix.clone().invert()
  const positions = new Float32Array(order.length * 3)
  const joints = new Uint16Array(order.length * 4)
  const weights = new Float32Array(order.length * 4)
  const garment = new Float32Array(order.length * 3)
  const panel = recipe.panel === undefined ? undefined : new Float32Array(order.length)
  const neck = anatomy.bindPosition('neck_01')
  const shoulder = anatomy.bindPosition('upperarm_l')
  const leftLeg = anatomy.bindPosition('thigh_l')
  const rightLeg = anatomy.bindPosition('thigh_r')
  order.forEach((vertex, at) => {
    point.fromArray(cloth, at * 3).applyMatrix4(inverseBind).toArray(positions, at * 3)
    for (let influence = 0; influence < 4; influence++) {
      joints[at * 4 + influence] = skinIndex.getComponent(vertex, influence)
      weights[at * 4 + influence] = skinWeight.getComponent(vertex, influence)
    }
    garment[at * 3] = coverage[vertex]
    garment[at * 3 + 1] = cloth[at * 3 + 1]
    garment[at * 3 + 2] = coverage[vertex]
    if (panel) {
      const x = body[at * 3], y = body[at * 3 + 1], z = body[at * 3 + 2]
      if (typeof recipe.panel === 'function') {
        panel[at] = recipe.panel((x - neck.x) / (shoulder.x - neck.x), (y - ribs) / (neck.y - ribs), z > chest.z)
      } else if (recipe.panel === 'side-seam') {
        const legCenter = x > chest.x ? leftLeg : rightLeg
        const offset = z - legCenter.z - (y - hip) * 0.44
        panel[at] = Math.min(Math.abs(x - chest.x) - Math.abs(legCenter.x - chest.x) - 0.016, 0.028 - Math.abs(offset))
      } else {
        const outside = x > chest.x ? x - leftLeg.x : rightLeg.x - x
        // A narrow broken stripe follows the outer leg, clear of the cuff.
        const stripe = 0.010 - Math.abs(z - (y - 0.48) * 0.17 + 0.014)
        panel[at] = Math.min(outside - 0.027, stripe, y - 0.20, coverage[vertex] - 0.030)
      }
    }
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  geometry.setAttribute('garment', new Float32BufferAttribute(garment, 3))
  if (panel) geometry.setAttribute('dyePanel', new Float32BufferAttribute(panel, 1))
  geometry.setIndex(indices)
  weldedNormals(geometry, welded)
  if (shape && torsoEase > 0.45) {
    const surface = shape.torso
    const clothNormals = geometry.getAttribute('normal')
    for (let at = 0; at < clothNormals.count; at++) {
      const stiffness = MathUtils.smoothstep(tension[at], 0.42, 0.98)
      if (stiffness === 0) continue
      const x = (cloth[at * 3] - surface.center.x) / surface.halfWidth
      const y = cloth[at * 3 + 1]
      const rise = (panelDepth(surface, x, y + 0.012) - panelDepth(surface, x, y - 0.012)) / 0.024
      // A taut panel spans the small folds of the source topology.
      normal.set(2 * panelCurve * x / surface.halfWidth, -rise, 1).transformDirection(inverseBind)
      point.fromBufferAttribute(clothNormals, at).lerp(normal, stiffness).normalize()
      clothNormals.setXYZ(at, point.x, point.y, point.z)
    }
  }
  // The tread takes the trim colour, so footwear reads as an upper on a sole.
  const soleLine = recipe.sole ? sole + recipe.sole + 0.012 : undefined
  const outline = recipe.last === true || (recipe.drape?.torso ?? 0) < 0.42
  const waistbandLine = recipe.waistband && waistY !== undefined ? waistY - recipe.waistband : undefined
  return skinned(anatomy, geometry, { ...paint, soleLine, waistbandLine }, outline)
}

/**
 * Fills the foot out to its envelope so footwear reads as a last, not a sock:
 * once across each slice of the foot (closing the arch and the gaps between
 * toes seen from the side), then in plan for each height (closing the notches
 * between toes seen from above and in front).
 */
function shoeLast(anatomy: Anatomy, order: number[], cloth: Float32Array, share: (vertex: number, test: (group: CoverGroup | undefined) => boolean) => number) {
  for (const side of ['l', 'r']) {
    const ankle = anatomy.bindPosition(`foot_${side}`)
    const ball = anatomy.bindPosition(`ball_${side}`)
    const forward = new Vector3(ball.x - ankle.x, 0, ball.z - ankle.z).normalize()
    const across = new Vector3(forward.z, 0, -forward.x)
    const members: { at: number; weight: number }[] = []
    order.forEach((vertex, at) => {
      if (Math.sign(anatomy.positions[vertex * 3] - anatomy.head.center.x) !== Math.sign(ankle.x - anatomy.head.center.x)) return
      const weight = MathUtils.clamp(share(vertex, group => group === 'foot' || group === 'ball') * 1.5, 0, 1)
        * (1 - MathUtils.smoothstep(cloth[at * 3 + 1], ankle.y - 0.01, ankle.y + 0.03))
      if (weight > 0) members.push({ at, weight })
    })
    // Foot coordinates: along the foot, across it, and up.
    const read = (at: number) => {
      const x = cloth[at * 3] - ankle.x, z = cloth[at * 3 + 2] - ankle.z
      return [x * forward.x + z * forward.z, x * across.x + z * across.z, cloth[at * 3 + 1]] as const
    }
    const write = (at: number, along: number, wide: number, up: number) => {
      cloth[at * 3] = ankle.x + forward.x * along + across.x * wide
      cloth[at * 3 + 1] = up
      cloth[at * 3 + 2] = ankle.z + forward.z * along + across.z * wide
    }
    // Slice on one coordinate; fill out to the envelope in the other two.
    const pass = (sliceAxis: 0 | 1 | 2, slice: number, bins: number, reach: number) => {
      const [u, v] = ([0, 1, 2] as const).filter(axis => axis !== sliceAxis)
      const coords = members.map(member => read(member.at))
      const slices = new Map<number, { u: number; v: number; n: number; radius: Float32Array }>()
      const keys = coords.map(c => Math.round(c[sliceAxis] / slice))
      coords.forEach((c, at) => {
        let entry = slices.get(keys[at])
        if (!entry) slices.set(keys[at], entry = { u: 0, v: 0, n: 0, radius: new Float32Array(bins) })
        entry.u += c[u]; entry.v += c[v]; entry.n++
      })
      for (const entry of slices.values()) { entry.u /= entry.n; entry.v /= entry.n }
      const polar = (c: readonly number[], entry: { u: number; v: number }) => {
        const du = c[u] - entry.u, dv = c[v] - entry.v
        return { du, dv, radius: Math.hypot(du, dv), bin: Math.floor(((Math.atan2(dv, du) / (Math.PI * 2)) + 1) % 1 * bins) % bins }
      }
      coords.forEach((c, at) => {
        const entry = slices.get(keys[at])!
        const { radius, bin } = polar(c, entry)
        entry.radius[bin] = Math.max(entry.radius[bin], radius)
      })
      coords.forEach((c, at) => {
        const entry = slices.get(keys[at])!
        const { du, dv, radius, bin } = polar(c, entry)
        let envelope = 0
        for (let near = -reach; near <= reach; near++) envelope = Math.max(envelope, entry.radius[(bin + near + bins) % bins])
        if (radius < 1e-5 || envelope <= radius || entry.n < 6) return
        const grow = (envelope / radius - 1) * members[at].weight
        const next = [c[0], c[1], c[2]]
        next[u] += du * grow
        next[v] += dv * grow
        write(members[at].at, next[0], next[1], next[2])
      })
    }
    pass(2, 0.012, 36, 2)
    pass(0, 0.018, 20, 1)
    pass(2, 0.012, 36, 2)
  }
}

/** Builds a skirt in the pelvis frame. Its panels clear the moving legs before drawing. */
export function buildSkirt(anatomy: Anatomy, recipe: SkirtRecipe, paint: GarmentPaint, layer: number) {
  const hip = anatomy.bindPosition('pelvis').y
  const ribs = anatomy.bindPosition('spine_02').y
  const top = hip + (ribs - hip) * recipe.waist
  const rings = 9
  const columns = Math.max(48, (recipe.pleats ?? 0) * 5)
  const bins = 24
  const margin = 0.009 + layer * 0.0025
  const profile = new Float32Array(bins)
  const positions: number[] = []
  const garment: number[] = []
  const indices: number[] = []
  const center = anatomy.girth(top, 0.02, bins).center
  const open = recipe.open ?? 0
  const split = recipe.split ?? 0
  const angles = Array.from({ length: columns + 1 }, (_, column) => {
    const theta = open + (Math.PI * 2 - open * 2) * column / columns
    return { theta, x: Math.sin(theta), z: Math.cos(theta) }
  })
  const rest: number[][] = []
  for (let ring = 0; ring <= rings; ring++) {
    const along = ring / rings
    const y = top - recipe.length * along
    const girth = anatomy.girth(y, 0.018, bins, center)
    for (let bin = 0; bin < bins; bin++) profile[bin] = Math.max(profile[bin], girth.radius[bin] + margin)
    const averaged = profile.map((radius, bin) => {
      const adjacent = (profile[(bin + 1) % bins] + profile[(bin + bins - 1) % bins]) * 0.5
      return MathUtils.lerp(radius, adjacent, 0.4)
    })
    rest.push(angles.map(({ theta, x, z }) => {
      const sample = theta / (Math.PI * 2) * bins + bins - 0.5
      const bin = Math.floor(sample)
      let radius = MathUtils.lerp(averaged[bin % bins], averaged[(bin + 1) % bins], sample - bin)
        + recipe.flare * recipe.length * along ** 1.6 * 0.8
      if (recipe.pleats) radius *= 1 + Math.abs(Math.sin(theta * recipe.pleats / 2)) * 0.05 * along
      positions.push(center.x + x * radius, y, center.z + z * radius)
      const hem = (1 - along) * recipe.length
      const vent = Math.max((0.35 - along) * recipe.length, (Math.abs(theta - Math.PI) - split) * radius)
      const edge = split ? Math.min(hem, vent) : hem
      const panel = open ? Math.min(theta - open, Math.PI * 2 - open - theta) * radius : Infinity
      garment.push(edge, y, Math.min(edge, top - y, panel))
      return radius
    }))
  }
  const width = angles.length
  for (let ring = 0; ring < rings; ring++) {
    for (let column = 0; column < columns; column++) {
      const a = ring * width + column
      const b = a + width
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  const position = new Float32BufferAttribute(positions, 3)
  geometry.setAttribute('position', position)
  geometry.setAttribute('garment', new Float32BufferAttribute(garment, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const frame = anatomy.frame('pelvis', new Vector3())
  const mesh = new Mesh(geometry, new GarmentMaterial(paint))
  mesh.name = 'outfit:skirt'
  mesh.frustumCulled = false
  frame.add(mesh)

  const legs = drapes(anatomy).legs.map((limb, at) => {
    const side = at ? 'r' : 'l'
    const bones = ['thigh', 'calf', 'foot'].map(joint => anatomy.bones.get(`${joint}_${side}`)!)
    const ball = (segment: number, along: number, radius: number) => ({ segment, along, radius, center: new Vector3() })
    // Overlapping samples of the thigh and calf, with extra clearance for the lining.
    const samples = [
      ...Array.from({ length: 7 }, (_, index) => ball(0, index / 6, limb.radius * (1.09 - index * 0.053) + 0.012)),
      ...Array.from({ length: 5 }, (_, index) => ball(1, index / 4, limb.radius * (0.75 - index * 0.046) + 0.01)),
    ]
    return { bones, samples, joints: bones.map(() => new Vector3()) }
  })
  const inverse = new Matrix4()
  const clearance = new Float32Array(width)
  const relaxed = new Float32Array(width)
  const seam = new Vector3()
  const farEdge = new Vector3()

  function update() {
    frame.updateWorldMatrix(true, false)
    inverse.copy(frame.matrixWorld).invert()
    for (const leg of legs) {
      leg.bones.forEach((bone, index) => bone.getWorldPosition(leg.joints[index]).applyMatrix4(inverse))
      for (const { center, segment, along } of leg.samples) center.lerpVectors(leg.joints[segment], leg.joints[segment + 1], along)
    }
    for (let ring = 1; ring <= rings; ring++) {
      const y = top - recipe.length * ring / rings
      clearance.set(rest[ring])
      for (const leg of legs) {
        for (const sample of leg.samples) {
          const dy = y - sample.center.y
          const radius2 = sample.radius ** 2 - dy * dy
          if (radius2 <= 0) continue
          const x = sample.center.x - center.x
          const z = sample.center.z - center.z
          angles.forEach((angle, column) => {
            const side = x * angle.z - z * angle.x
            if (side * side >= radius2) return
            const reach = x * angle.x + z * angle.z + Math.sqrt(radius2 - side * side)
            clearance[column] = Math.max(clearance[column], reach)
          })
        }
      }
      // Ease the panels onto each leg over several columns, keeping the
      // latitude of the waist seam and the shaped opening on coat tails.
      const ease = MathUtils.smoothstep(top - y, 0.008, 0.066)
      for (let column = 0; column < width; column++) {
        let radius = clearance[column]
        for (let offset = -4; offset <= 4; offset++) {
          const at = open ? MathUtils.clamp(column + offset, 0, columns) : (column + offset + columns) % columns
          radius = Math.max(radius, clearance[at] - Math.abs(offset) * 0.010)
        }
        relaxed[column] = MathUtils.lerp(rest[ring][column], radius, ease)
      }
      angles.forEach(({ x, z }, column) => {
        position.setXYZ(ring * width + column, center.x + x * relaxed[column], y, center.z + z * relaxed[column])
      })
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
    if (!open) {
      const normals = geometry.getAttribute('normal')
      for (let ring = 0; ring <= rings; ring++) {
        const first = ring * width
        const last = first + columns
        seam.fromBufferAttribute(normals, first).add(farEdge.fromBufferAttribute(normals, last)).normalize()
        normals.setXYZ(first, seam.x, seam.y, seam.z)
        normals.setXYZ(last, seam.x, seam.y, seam.z)
      }
      normals.needsUpdate = true
    }
  }
  return { frame, update }
}

function skinned(anatomy: Anatomy, geometry: BufferGeometry, paint: GarmentPaint, outline = true) {
  const mesh = new SkinnedMesh(geometry, new GarmentMaterial(paint))
  if (!outline) mesh.material.side = FrontSide
  mesh.name = 'outfit:garment'
  mesh.bind(anatomy.body.skeleton, anatomy.body.bindMatrix)
  mesh.frustumCulled = false
  return outline ? inked(mesh, true) : mesh
}

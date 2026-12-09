import { BufferGeometry, Float32BufferAttribute, MathUtils, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three'
import type { Anatomy, CoverGroup } from './anatomy'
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
  /** Extra offset per metre below the knee, for wide legs. */
  flare?: number
  /** Extra offset on downward-facing surfaces, for soles. */
  sole?: number
  /** Leaves the front open, this many metres either side of the centre line. */
  open?: number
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

const torso = { pelvis: [0.35, 9], spine_01: all, spine_02: all, spine_03: all, clavicle: all } as const
const sleeves = (upper: number, lower?: number) =>
  lower === undefined ? { upperarm: [-9, upper] as Span } : { upperarm: all, lowerarm: [-9, lower] as Span }
const legs = { pelvis: all, spine_01: [-9, 0.32] as Span }

export const shellRecipes: Record<string, ShellRecipe[]> = {
  tee: [{ cover: { ...torso, ...sleeves(0.45) }, thickness: 0.008 }],
  crop: [{ cover: { spine_02: [0.45, 9], spine_03: all, clavicle: all, ...sleeves(0.22) }, thickness: 0.007 }],
  tank: [{ cover: { ...torso, clavicle: [-9, 0.3] }, thickness: 0.007 }],
  sailor: [{ cover: { ...torso, ...sleeves(0.5) }, thickness: 0.009 }],
  turtleneck: [{ cover: { ...torso, neck: [-9, 0.75], ...sleeves(1, 0.92) }, thickness: 0.009 }],
  dress: [{ cover: { ...torso, clavicle: [-9, 0.3] }, thickness: 0.008 }],
  hoodie: [{ cover: { ...torso, pelvis: [0.15, 9], ...sleeves(1, 0.97) }, thickness: 0.024 }],
  bomber: [{ cover: { ...torso, pelvis: [0.45, 9], ...sleeves(1, 0.95) }, thickness: 0.022, open: 0.012 }],
  oversized: [{ cover: { ...torso, pelvis: [0, 9], ...sleeves(1, 0.62) }, thickness: 0.032, open: 0.05 }],
  longcoat: [{ cover: { ...torso, ...sleeves(1, 0.96) }, thickness: 0.02, open: 0.045 }],
  haori: [{ cover: { ...torso, ...sleeves(1, 0.45) }, thickness: 0.03, open: 0.06 }],
  shorts: [{ cover: { ...legs, thigh: [-9, 0.32] }, thickness: 0.013 }],
  pleated: [{ cover: { ...legs, thigh: [-9, 0.05] }, thickness: 0.006 }],
  cargo: [{ cover: { ...legs, thigh: all, calf: [-9, 0.93] }, thickness: 0.019 }],
  joggers: [{ cover: { ...legs, thigh: all, calf: [-9, 0.95] }, thickness: 0.015 }],
  wide: [{ cover: { ...legs, thigh: all, calf: [-9, 1.05] }, thickness: 0.016, flare: 0.16 }],
  socks: [{ cover: { calf: [0.72, 9], foot: all, ball: all }, thickness: 0.004 }],
  'thigh-highs': [{ cover: { thigh: [0.32, 9], calf: all, foot: all, ball: all }, thickness: 0.0045 }],
  striped: [{ cover: { thigh: [0.32, 9], calf: all, foot: all, ball: all }, thickness: 0.0045 }],
  tights: [{ cover: { pelvis: all, spine_01: [-9, 0.22], thigh: all, calf: all, foot: all, ball: all }, thickness: 0.003 }],
  'leg-warmers': [{ cover: { calf: [0.25, 0.97] }, thickness: 0.024 }],
  sneakers: [{ cover: { calf: [0.86, 9], foot: all, ball: all }, thickness: 0.016, sole: 0.012 }],
  platforms: [{ cover: { calf: [0.8, 9], foot: all, ball: all }, thickness: 0.018, sole: 0.03 }],
  boots: [{ cover: { calf: [0.38, 9], foot: all, ball: all }, thickness: 0.019, sole: 0.012 }],
  'jet-boots': [{ cover: { calf: [0.3, 9], foot: all, ball: all }, thickness: 0.022, sole: 0.014 }],
}

export const skirtRecipes: Record<string, SkirtRecipe> = {
  pleated: { waist: 0.55, length: 0.27, flare: 0.38, pleats: 18 },
  dress: { waist: 0.7, length: 0.42, flare: 0.75, pleats: 9 },
  longcoat: { waist: 0.55, length: 0.58, flare: 0.3, open: 0.32, split: 0.12 },
  haori: { waist: 0.65, length: 0.3, flare: 0.25, open: 0.38 },
}

/** Paint, by item, from its dye colours (primary, trim or stripe, accent). */
export function garmentPaint(id: string, colors: number[]): GarmentPaint {
  const [base, second = base] = colors
  switch (id) {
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
      return { base, trim: second, trimWidth: 0.014 }
    case 'sailor': return { base, trim: second, trimWidth: 0.02 }
    case 'bomber': return { base, trim: second, trimWidth: 0.035 }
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

export function buildShell(anatomy: Anatomy, recipe: ShellRecipe, paint: GarmentPaint, layer: number) {
  const source = anatomy.body.geometry
  const count = source.getAttribute('position').count
  const coverage = new Float32Array(count)
  const boneSpans = anatomy.axes.map(axis => axis.group ? recipe.cover[axis.group] : undefined)
  const knee = anatomy.bindPosition('calf_l').y
  for (let vertex = 0; vertex < count; vertex++) {
    let value = anatomy.blend(source, vertex, (bone, t) => {
      const span = boneSpans[bone]
      if (!span) return -edge
      const length = anatomy.axes[bone].length
      return MathUtils.clamp(Math.min(t - span[0], span[1] - t) * length, -edge, edge)
    })
    if (recipe.open) {
      const x = anatomy.positions[vertex * 3]
      const z = anatomy.positions[vertex * 3 + 2]
      if (z > anatomy.head.center.z - 0.02) value = Math.min(value, Math.abs(x) - recipe.open)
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
  const position = source.getAttribute('position')
  const normal = source.getAttribute('normal')
  const skinIndex = source.getAttribute('skinIndex')
  const skinWeight = source.getAttribute('skinWeight')
  const positions = new Float32Array(order.length * 3)
  const normals = new Float32Array(order.length * 3)
  const joints = new Uint16Array(order.length * 4)
  const weights = new Float32Array(order.length * 4)
  const garment = new Float32Array(order.length * 2)
  const point = new Vector3()
  const direction = new Vector3()
  order.forEach((vertex, at) => {
    direction.fromBufferAttribute(normal, vertex).normalize()
    const height = anatomy.positions[vertex * 3 + 1]
    const facing = anatomy.normals[vertex * 3 + 1]
    let offset = recipe.thickness + layer * 0.0025
    if (recipe.flare) offset += recipe.flare * Math.max(0, knee - height)
    if (recipe.sole && facing < -0.55) offset += recipe.sole * Math.min(1, (-facing - 0.55) / 0.3)
    point.fromBufferAttribute(position, vertex).addScaledVector(direction, offset).toArray(positions, at * 3)
    direction.toArray(normals, at * 3)
    for (let influence = 0; influence < 4; influence++) {
      joints[at * 4 + influence] = skinIndex.getComponent(vertex, influence)
      weights[at * 4 + influence] = skinWeight.getComponent(vertex, influence)
    }
    garment[at * 2] = coverage[vertex]
    garment[at * 2 + 1] = height
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  geometry.setAttribute('garment', new Float32BufferAttribute(garment, 2))
  geometry.setIndex(indices)
  return skinned(anatomy, geometry, paint)
}

export function buildSkirt(anatomy: Anatomy, recipe: SkirtRecipe, paint: GarmentPaint, layer: number) {
  const hip = anatomy.bindPosition('pelvis').y
  const ribs = anatomy.bindPosition('spine_02').y
  const top = hip + (ribs - hip) * recipe.waist
  const rings = 7
  const columns = 40
  const bins = 24
  const margin = 0.014 + layer * 0.004
  const profile = Array.from({ length: bins }, () => 0)
  const bones = anatomy.body.skeleton.bones.map(bone => bone.name)
  const pelvis = bones.indexOf('pelvis')
  const spine = bones.indexOf('spine_01')
  const thighs = [bones.indexOf('thigh_r'), bones.indexOf('thigh_l')]
  const legSide = Math.sign(anatomy.bindPosition('thigh_l').x) || 1
  const positions: number[] = []
  const joints: number[] = []
  const weights: number[] = []
  const garment: number[] = []
  const indices: number[] = []
  let center = new Vector3()
  const open = recipe.open ?? 0
  const split = recipe.split ?? 0
  const thetas: number[] = []
  for (let column = 0; column <= columns; column++) {
    thetas.push(open + (Math.PI * 2 - open * 2) * column / columns)
  }
  for (let ring = 0; ring <= rings; ring++) {
    const along = ring / rings
    const y = top - recipe.length * along
    const girth = anatomy.girth(y, 0.025, bins)
    if (ring === 0) center = girth.center
    for (let bin = 0; bin < bins; bin++) profile[bin] = Math.max(profile[bin], girth.radius[bin] + margin)
    for (const theta of thetas) {
      const bin = Math.floor(((theta / (Math.PI * 2)) % 1 + 1) % 1 * bins) % bins
      let radius = profile[bin] + recipe.flare * recipe.length * along * along * 0.9
      if (recipe.pleats && ring > 0) radius *= 1 + Math.abs(Math.sin(theta * recipe.pleats / 2)) * 0.05 * along
      const behind = Math.abs(((theta - Math.PI) + Math.PI * 3) % (Math.PI * 2) - Math.PI)
      const splitHere = split && behind < split && along > 0.35
      positions.push(center.x + Math.sin(theta) * radius, y, center.z + Math.cos(theta) * radius + (splitHere ? 0 : 0))
      const side = Math.sin(theta) * legSide
      const leg = along * along * 0.85
      const left = leg * MathUtils.clamp(0.5 + side * 1.4, 0, 1)
      const right = leg * MathUtils.clamp(0.5 - side * 1.4, 0, 1)
      joints.push(pelvis, spine, thighs[1], thighs[0])
      weights.push((1 - leg) * 0.85, (1 - leg) * 0.15, left, right)
      const hem = (1 - along) * recipe.length
      garment.push(splitHere ? Math.min(hem, behind - split) : hem, y)
    }
  }
  const width = thetas.length
  for (let ring = 0; ring < rings; ring++) {
    for (let column = 0; column < width - 1; column++) {
      const a = ring * width + column
      const b = a + width
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  // The skirt is authored in bind space; the body mesh's own space differs only by its bind matrix.
  const inverseBind = anatomy.body.bindMatrix.clone().invert()
  const point = new Vector3()
  for (let at = 0; at < positions.length; at += 3) {
    point.fromArray(positions, at).applyMatrix4(inverseBind).toArray(positions, at)
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  geometry.setAttribute('garment', new Float32BufferAttribute(garment, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return skinned(anatomy, geometry, paint)
}

function skinned(anatomy: Anatomy, geometry: BufferGeometry, paint: GarmentPaint) {
  const mesh = new SkinnedMesh(geometry, new GarmentMaterial(paint))
  mesh.name = 'outfit:garment'
  mesh.bind(anatomy.body.skeleton, anatomy.body.bindMatrix)
  mesh.frustumCulled = false
  return inked(mesh, true)
}

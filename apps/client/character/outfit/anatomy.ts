import { Box3, Group, Matrix4, Quaternion, Vector3, type Bone, type BufferGeometry, type Object3D, type SkinnedMesh } from 'three'
import { gather, relax, weld, weldedNormals } from './surface'

/**
 * Bind-pose measurements of a pilot body, shared by everything that dresses
 * it. "Bind space" is the model's own space at bind time: +Y up, and the
 * character faces +Z. Every builder works there, so an item authored once
 * fits both bodies.
 */

/** Bones grouped the way garments describe coverage. Sides share a group. */
export const coverGroups = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'clavicle', 'neck', 'head',
  'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball',
] as const
export type CoverGroup = typeof coverGroups[number]

const nextBone: Record<string, string> = {
  pelvis: 'spine_01', spine_01: 'spine_02', spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'Head',
  clavicle_l: 'upperarm_l', clavicle_r: 'upperarm_r', upperarm_l: 'lowerarm_l', upperarm_r: 'lowerarm_r',
  lowerarm_l: 'hand_l', lowerarm_r: 'hand_r', hand_l: 'middle_01_l', hand_r: 'middle_01_r',
  thigh_l: 'calf_l', thigh_r: 'calf_r', calf_l: 'foot_l', calf_r: 'foot_r', foot_l: 'ball_l', foot_r: 'ball_r',
  ball_l: 'ball_leaf_l', ball_r: 'ball_leaf_r',
}

export function groupOf(bone: string): CoverGroup | undefined {
  if (/^(index|middle|ring|pinky|thumb)_/.test(bone)) return 'hand'
  if (bone === 'neck_01') return 'neck'
  if (bone === 'Head') return 'head'
  if (bone === 'root') return 'pelvis'
  const base = bone.replace(/_(l|r)$/, '')
  return (coverGroups as readonly string[]).includes(base) ? base as CoverGroup : undefined
}

export interface BoneAxis { start: Vector3; end: Vector3; length: number; group?: CoverGroup }

export interface HeadShape {
  /** Head centre, in bind space. */
  center: Vector3
  /** Half extents of the skull, not counting the jaw below the eyes. */
  radius: Vector3
  /** Eye centres and half sizes (x right of the character's left eye is +X). */
  eyes: { center: Vector3; size: Vector3 }[]
  chin: number
  /** Front-most point of the face. */
  front: number
}

export class Anatomy {
  readonly bones = new Map<string, Bone>()
  readonly bind = new Map<string, Matrix4>()
  readonly axes: BoneAxis[]
  readonly head: HeadShape
  /** Bind-space body geometry, for builders that sample the surface. */
  readonly positions: Float32Array
  readonly normals: Float32Array

  constructor(readonly root: Object3D, readonly body: SkinnedMesh, readonly eyes?: SkinnedMesh) {
    animeBody(body)
    const { skeleton } = body
    skeleton.bones.forEach((bone, index) => {
      this.bones.set(bone.name, bone)
      this.bind.set(bone.name, skeleton.boneInverses[index].clone().invert())
    })
    this.axes = skeleton.bones.map(bone => {
      const start = new Vector3().setFromMatrixPosition(this.bind.get(bone.name)!)
      const next = nextBone[bone.name]
      const end = next && this.bind.has(next)
        ? new Vector3().setFromMatrixPosition(this.bind.get(next)!)
        : start.clone().add(new Vector3(0, 0.08, 0))
      return { start, end, length: Math.max(0.01, start.distanceTo(end)), group: groupOf(bone.name) }
    })
    const geometry = body.geometry
    const source = geometry.getAttribute('position')
    const sourceNormal = geometry.getAttribute('normal')
    this.positions = new Float32Array(source.count * 3)
    this.normals = new Float32Array(source.count * 3)
    const point = new Vector3()
    const normalMatrix = new Matrix4().copy(body.bindMatrix)
    for (let vertex = 0; vertex < source.count; vertex++) {
      point.fromBufferAttribute(source, vertex).applyMatrix4(body.bindMatrix).toArray(this.positions, vertex * 3)
      point.fromBufferAttribute(sourceNormal, vertex).transformDirection(normalMatrix).toArray(this.normals, vertex * 3)
    }
    this.head = this.measureHead()
  }

  bindPosition(name: string, target = new Vector3()) {
    return target.setFromMatrixPosition(this.bind.get(name)!)
  }

  /**
   * A group parented to a bone whose local frame is bind space translated to
   * `origin`: children authored with +Y up and +Z forward follow the bone.
   */
  frame(boneName: string, origin: Vector3) {
    const bone = this.bones.get(boneName)!
    const frame = new Group()
    frame.name = `outfit:${boneName}`
    const local = this.bind.get(boneName)!.clone().invert().multiply(new Matrix4().makeTranslation(origin.x, origin.y, origin.z))
    local.decompose(frame.position, frame.quaternion as Quaternion, frame.scale)
    bone.add(frame)
    return frame
  }

  /** Per-vertex blend of a per-bone value, weighted by the vertex's skin. */
  blend(geometry: BufferGeometry, vertex: number, value: (bone: number, t: number) => number) {
    const index = geometry.getAttribute('skinIndex')
    const weight = geometry.getAttribute('skinWeight')
    let total = 0
    let sum = 0
    for (let influence = 0; influence < 4; influence++) {
      const w = weight.getComponent(vertex, influence)
      if (w <= 0) continue
      const bone = index.getComponent(vertex, influence)
      sum += w * value(bone, this.along(bone, vertex))
      total += w
    }
    return total > 0 ? sum / total : 0
  }

  /** Where a body vertex sits along a bone: 0 at the joint, 1 at the next joint. */
  along(bone: number, vertex: number) {
    const { start, end } = this.axes[bone]
    const px = this.positions[vertex * 3] - start.x
    const py = this.positions[vertex * 3 + 1] - start.y
    const pz = this.positions[vertex * 3 + 2] - start.z
    const dx = end.x - start.x
    const dy = end.y - start.y
    const dz = end.z - start.z
    return (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)
  }

  /** Dominant bone group of a vertex. */
  dominant(vertex: number) {
    const index = this.body.geometry.getAttribute('skinIndex')
    const weight = this.body.geometry.getAttribute('skinWeight')
    let best = 0
    let bone = 0
    for (let influence = 0; influence < 4; influence++) {
      const w = weight.getComponent(vertex, influence)
      if (w > best) { best = w; bone = index.getComponent(vertex, influence) }
    }
    return this.axes[bone].group
  }

  /** Average radius of the body around the vertical axis at a height, by azimuth bin. */
  girth(height: number, band: number, bins = 16) {
    const radius = new Float32Array(bins)
    const center = new Vector3()
    let count = 0
    for (let vertex = 0; vertex < this.positions.length / 3; vertex++) {
      const y = this.positions[vertex * 3 + 1]
      if (Math.abs(y - height) > band) continue
      const group = this.dominant(vertex)
      if (group === 'hand' || group === 'lowerarm' || group === 'upperarm') continue
      center.x += this.positions[vertex * 3]
      center.z += this.positions[vertex * 3 + 2]
      count++
    }
    if (count) center.multiplyScalar(1 / count)
    for (let vertex = 0; vertex < this.positions.length / 3; vertex++) {
      const y = this.positions[vertex * 3 + 1]
      if (Math.abs(y - height) > band) continue
      const group = this.dominant(vertex)
      if (group === 'hand' || group === 'lowerarm' || group === 'upperarm') continue
      const x = this.positions[vertex * 3] - center.x
      const z = this.positions[vertex * 3 + 2] - center.z
      const bin = Math.floor(((Math.atan2(x, z) / (Math.PI * 2)) + 1) % 1 * bins) % bins
      radius[bin] = Math.max(radius[bin], Math.hypot(x, z))
    }
    // Fill empty bins from their neighbours.
    for (let pass = 0; pass < bins; pass++) {
      for (let bin = 0; bin < bins; bin++) {
        if (radius[bin]) continue
        radius[bin] = Math.max(radius[(bin + 1) % bins], radius[(bin + bins - 1) % bins])
      }
    }
    return { center: new Vector3(center.x, height, center.z), radius }
  }

  private measureHead(): HeadShape {
    const box = new Box3()
    const point = new Vector3()
    const count = this.positions.length / 3
    for (let vertex = 0; vertex < count; vertex++) {
      if (this.dominant(vertex) !== 'head') continue
      box.expandByPoint(point.fromArray(this.positions, vertex * 3))
    }
    const eyes: HeadShape['eyes'] = []
    const anime = this.body.geometry.userData.animeFace as AnimeFace | undefined
    if (anime) {
      for (const side of [-1, 1]) {
        const x = 2 * box.getCenter(point).x - anime.eyeX
        eyes.push({ center: new Vector3(side < 0 ? x : anime.eyeX, anime.eyeY, box.max.z), size: new Vector3(anime.eyeSize, anime.eyeSize * 0.8, 0.01) })
      }
    } else if (this.eyes) {
      const position = this.eyes.geometry.getAttribute('position')
      const sides = [new Box3(), new Box3()]
      for (let vertex = 0; vertex < position.count; vertex++) {
        point.fromBufferAttribute(position, vertex).applyMatrix4(this.eyes.bindMatrix)
        sides[point.x > 0 ? 1 : 0].expandByPoint(point)
      }
      for (const side of sides) {
        if (side.isEmpty()) continue
        eyes.push({ center: side.getCenter(new Vector3()), size: side.getSize(new Vector3()).multiplyScalar(0.5) })
      }
    }
    const eyeHeight = eyes.length ? eyes[0].center.y : box.getCenter(point).y
    const top = box.max.y
    const center = new Vector3((box.min.x + box.max.x) / 2, (eyeHeight + top) / 2 - 0.01, (box.min.z + box.max.z) / 2 - 0.005)
    const radius = new Vector3((box.max.x - box.min.x) / 2, (top - eyeHeight) / 2 + 0.035, (box.max.z - box.min.z) / 2)
    return { center, radius, eyes, chin: box.min.y, front: box.max.z }
  }
}

/** Finds the body, eyes and brows of a loaded pilot model. */
export function pilotParts(root: Object3D) {
  let body: SkinnedMesh | undefined
  let eyes: SkinnedMesh | undefined
  let brows: SkinnedMesh | undefined
  root.traverse(node => {
    const skin = node as SkinnedMesh
    if (!skin.isSkinnedMesh) return
    if (skin.name === 'Eyes') eyes = skin
    else if (skin.name === 'Eyebrows') brows = skin
    else if (!body) body = skin
  })
  return { body: body!, eyes, brows }
}

/** Where the drawn face goes on a remodelled head, in bind space. */
export interface AnimeFace { eyeY: number; eyeX: number; eyeSize: number }

interface Silhouette {
  /** Cranium: centre height below the top and radii, as fractions of head height (x, y) and half-depth (z). */
  cranium: { drop: number; back: number; radii: [number, number, number] }
  /** Jaw: a cone from the cheekbones to the chin point. Fractions of head height, chin forward in half-depths. */
  jaw: { top: number; topRadius: number; chin: number; chinForward: number; chinRadius: number }
  /** Eye line height above the chin, spread from the centre line and eye half-width, all in head heights. */
  eyes: { rise: number; spread: number; size: number }
  /** Per-axis factors on each vertex's offset from a bone's axis, blended by skin weight. */
  limbs: [RegExp, [number, number, number]][]
  /** Swells the chest around each apex: falloff radius and centre depth in metres, growth at the apex. */
  bust?: { radius: number; depth: number; swell: number }
  /** Hands scale about the wrist; feet narrow (x) and shorten (z) about the ankle, keeping the sole on the ground. */
  extremities: { hands: number; feet: [number, number] }
  /**
   * Relaxes the stock sculpt's muscle striations into clean anime planes:
   * Taubin passes, with strength per cover group.
   */
  smooth: { iterations: number; strength: Partial<Record<CoverGroup, number>> }
}

const smoothing: Partial<Record<CoverGroup, number>> = {
  pelvis: 1, spine_01: 1, spine_02: 1, spine_03: 1, clavicle: 1, neck: 0.7, head: 0.8,
  upperarm: 0.9, lowerarm: 0.8, thigh: 0.9, calf: 0.9, foot: 1, ball: 1, hand: 0.25,
}

/**
 * Anime action-game proportions over the stock bodies: a round cranium on a
 * small V chin, a long slim neck, and a lean, athletic frame. Body A is
 * slender and curvy with a narrow waist; body B is a swimmer's build, with
 * shoulders wider than the hips but none of the source sculpt's bulk.
 */
const silhouettes: Record<'a' | 'b', Silhouette> = {
  a: {
    cranium: { drop: 0.42, back: 0.08, radii: [0.36, 0.43, 0.93] },
    jaw: { top: 0.57, topRadius: 0.35, chin: 0.21, chinForward: 0.46, chinRadius: 0.1 },
    eyes: { rise: 0.5, spread: 0.158, size: 0.072 },
    bust: { radius: 0.085, depth: 0.055, swell: 0.26 },
    extremities: { hands: 0.93, feet: [0.84, 0.86] },
    smooth: { iterations: 24, strength: smoothing },
    limbs: [
      [/^neck/, [0.72, 1, 0.78]],
      [/^clavicle/, [1, 0.74, 0.8]],
      [/^upperarm/, [1, 0.72, 0.74]],
      [/^lowerarm/, [1, 0.76, 0.78]],
      [/^hand_/, [0.92, 0.88, 0.88]],
      [/^spine_03/, [0.85, 1, 0.95]],
      [/^spine_02/, [0.74, 1, 0.86]],
      [/^spine_01/, [0.78, 1, 0.88]],
      [/^pelvis/, [1.03, 1, 1.02]],
      [/^thigh/, [0.92, 1, 0.93]],
      [/^calf/, [0.85, 1, 0.86]],
    ],
  },
  b: {
    cranium: { drop: 0.42, back: 0.08, radii: [0.37, 0.43, 0.93] },
    jaw: { top: 0.5, topRadius: 0.32, chin: 0.06, chinForward: 0.47, chinRadius: 0.08 },
    eyes: { rise: 0.43, spread: 0.165, size: 0.066 },
    extremities: { hands: 0.93, feet: [0.86, 0.88] },
    smooth: { iterations: 36, strength: smoothing },
    limbs: [
      [/^neck/, [0.8, 1, 0.84]],
      [/^clavicle/, [1, 0.8, 0.84]],
      [/^upperarm/, [1, 0.76, 0.78]],
      [/^lowerarm/, [1, 0.8, 0.82]],
      [/^hand_/, [0.94, 0.9, 0.9]],
      [/^spine_03/, [0.84, 1, 0.92]],
      [/^spine_02/, [0.84, 1, 0.9]],
      [/^spine_01/, [0.86, 1, 0.92]],
      [/^pelvis/, [0.96, 1, 0.97]],
      [/^thigh/, [0.86, 1, 0.88]],
      [/^calf/, [0.84, 1, 0.86]],
    ],
  },
}

type Vec = [number, number, number]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

function ellipsoid(p: Vec, r: Vec) {
  const k0 = Math.hypot(p[0] / r[0], p[1] / r[1], p[2] / r[2])
  const k1 = Math.hypot(p[0] / (r[0] * r[0]), p[1] / (r[1] * r[1]), p[2] / (r[2] * r[2]))
  return k0 * (k0 - 1) / k1
}

/** Signed distance to a cone with rounded ends of radius r1 at a and r2 at b. */
function roundCone(p: Vec, a: Vec, b: Vec, r1: number, r2: number) {
  const ba: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const l2 = dot(ba, ba)
  const rr = r1 - r2
  const a2 = l2 - rr * rr
  const il2 = 1 / l2
  const pa: Vec = [p[0] - a[0], p[1] - a[1], p[2] - a[2]]
  const y = dot(pa, ba)
  const z = y - l2
  const q: Vec = [pa[0] * l2 - ba[0] * y, pa[1] * l2 - ba[1] * y, pa[2] * l2 - ba[2] * y]
  const x2 = dot(q, q)
  const y2 = y * y * l2
  const z2 = z * z * l2
  const k = Math.sign(rr) * rr * rr * x2
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1
}

const smoothMin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k / 4
}

/** Inflates the chest around the front-most point on each side, with a smooth falloff. */
function swell(body: SkinnedMesh, bust: NonNullable<Silhouette['bust']>, centerX: number) {
  const position = body.geometry.getAttribute('position')
  const index = body.geometry.getAttribute('skinIndex')
  const weight = body.geometry.getAttribute('skinWeight')
  const chest = body.skeleton.bones.findIndex(bone => bone.name === 'spine_03')
  const bind = body.bindMatrix
  const unbind = bind.clone().invert()
  const point = new Vector3()
  const apex = [new Vector3(0, 0, -Infinity), new Vector3(0, 0, -Infinity)]
  for (let vertex = 0; vertex < position.count; vertex++) {
    let w = 0
    for (let influence = 0; influence < 4; influence++) if (index.getComponent(vertex, influence) === chest) w += weight.getComponent(vertex, influence)
    if (w < 0.5) continue
    point.fromBufferAttribute(position, vertex).applyMatrix4(bind)
    const off = Math.abs(point.x - centerX)
    if (off < 0.03 || off > 0.13) continue
    const side = point.x > centerX ? 1 : 0
    if (point.z > apex[side].z) apex[side].copy(point)
  }
  if (!apex.every(point => Number.isFinite(point.z))) return
  const centers = apex.map(point => point.clone().add(new Vector3(0, 0.012, -bust.depth)))
  for (let vertex = 0; vertex < position.count; vertex++) {
    point.fromBufferAttribute(position, vertex).applyMatrix4(bind)
    for (let side = 0; side < 2; side++) {
      const distance = point.distanceTo(apex[side]) / bust.radius
      if (distance >= 1 || point.z < centers[side].z) continue
      const falloff = (1 - distance * distance) ** 2
      point.sub(centers[side]).multiplyScalar(1 + bust.swell * falloff).add(centers[side])
    }
    point.applyMatrix4(unbind)
    position.setXYZ(vertex, point.x, point.y, point.z)
  }
}

/**
 * Remodels a stock body, once per shared geometry, in bind space: the head
 * becomes an anime head (each head vertex slides along a ray from inside the
 * skull onto the new surface) and limbs slim toward their bone axes. Skin
 * weights are untouched, so the body animates exactly as before.
 */
function animeBody(body: SkinnedMesh) {
  const geometry = body.geometry
  if (geometry.userData.animeFace) return
  const shape = silhouettes[/female/i.test(body.name) ? 'a' : 'b']
  const position = geometry.getAttribute('position')
  const index = geometry.getAttribute('skinIndex')
  const weight = geometry.getAttribute('skinWeight')
  const bones = body.skeleton.bones
  const headBone = bones.findIndex(bone => bone.name === 'Head')
  const bind = body.bindMatrix
  const unbind = bind.clone().invert()
  const point = new Vector3()
  const boneWeight = (vertex: number, bone: number) => {
    let total = 0
    for (let influence = 0; influence < 4; influence++) {
      if (index.getComponent(vertex, influence) === bone) total += weight.getComponent(vertex, influence)
    }
    return total
  }
  const box = new Box3()
  for (let vertex = 0; vertex < position.count; vertex++) {
    if (boneWeight(vertex, headBone) >= 0.5) box.expandByPoint(point.fromBufferAttribute(position, vertex).applyMatrix4(bind))
  }
  const top = box.max.y
  const bottom = box.min.y
  const height = top - bottom
  const depth = (box.max.z - box.min.z) / 2
  const midZ = (box.max.z + box.min.z) / 2
  const centerX = (box.min.x + box.max.x) / 2
  const { cranium, jaw, eyes } = shape
  const craniumCenter: Vec = [centerX, top - cranium.drop * height, midZ - cranium.back * depth]
  const craniumRadii: Vec = [cranium.radii[0] * height, cranium.radii[1] * height, cranium.radii[2] * depth]
  const jawTop: Vec = [centerX, top - jaw.top * height, midZ]
  const chin: Vec = [centerX, bottom + jaw.chin * height, midZ + jaw.chinForward * depth]
  const field = (p: Vec) => smoothMin(
    ellipsoid([p[0] - craniumCenter[0], p[1] - craniumCenter[1], p[2] - craniumCenter[2]], craniumRadii),
    roundCone(p, jawTop, chin, jaw.topRadius * height, jaw.chinRadius * height), 0.07)
  // Rays start inside both volumes, so every direction meets the surface once.
  const origin: Vec = [centerX, jawTop[1] - 0.01, midZ]
  const surface = (direction: Vec) => {
    let inside = 0
    let outside = 0.35
    for (let step = 0; step < 24; step++) {
      const s = (inside + outside) / 2
      if (field([origin[0] + direction[0] * s, origin[1] + direction[1] * s, origin[2] + direction[2] * s]) < 0) inside = s
      else outside = s
    }
    return (inside + outside) / 2
  }
  const limbFactors = bones.map(bone => shape.limbs.find(([pattern]) => pattern.test(bone.name))?.[1])
  const axes = bones.map((bone, at) => {
    const start = new Vector3().setFromMatrixPosition(body.skeleton.boneInverses[at].clone().invert())
    const child = bone.children.find(node => (node as Bone).isBone && !/twist/i.test(node.name)) as Bone | undefined
    const childAt = child ? bones.indexOf(child) : -1
    const end = childAt >= 0 ? new Vector3().setFromMatrixPosition(body.skeleton.boneInverses[childAt].clone().invert()) : undefined
    return { start, end }
  })
  const offset = new Vector3()
  const along = new Vector3()
  const moved = new Vector3()
  for (let vertex = 0; vertex < position.count; vertex++) {
    point.fromBufferAttribute(position, vertex).applyMatrix4(bind)
    moved.set(0, 0, 0)
    for (let influence = 0; influence < 4; influence++) {
      const w = weight.getComponent(vertex, influence)
      const bone = index.getComponent(vertex, influence)
      const factor = limbFactors[bone]
      if (w <= 0 || !factor) continue
      const { start, end } = axes[bone]
      offset.subVectors(point, start)
      if (end) {
        along.subVectors(end, start)
        const t = Math.min(1, Math.max(0, offset.dot(along) / along.lengthSq()))
        offset.sub(along.multiplyScalar(t))
      }
      moved.x += w * offset.x * (factor[0] - 1)
      moved.y += w * offset.y * (factor[1] - 1)
      moved.z += w * offset.z * (factor[2] - 1)
    }
    point.add(moved)
    const headWeight = boneWeight(vertex, headBone)
    if (headWeight > 0) {
      const direction: Vec = [point.x - origin[0], point.y - origin[1], point.z - origin[2]]
      const distance = Math.hypot(...direction)
      if (distance > 1e-5) {
        direction[0] /= distance
        direction[1] /= distance
        direction[2] /= distance
        const reach = surface(direction)
        // Fade out toward the neck so the seam stays where the skin weights put it.
        const neck = Math.min(1, Math.max(0, (point.y - (bottom - 0.03)) / 0.05))
        const blend = Math.min(1, headWeight * 1.25) * neck * neck * (3 - 2 * neck)
        point.x += (origin[0] + direction[0] * reach - point.x) * blend
        point.y += (origin[1] + direction[1] * reach - point.y) * blend
        point.z += (origin[2] + direction[2] * reach - point.z) * blend
      }
    }
    point.applyMatrix4(unbind)
    position.setXYZ(vertex, point.x, point.y, point.z)
  }
  extremities(body, shape.extremities)
  relaxBody(body, shape.smooth)
  if (shape.bust) swell(body, shape.bust, centerX)
  position.needsUpdate = true
  weldedNormals(geometry)
  const eyeY = bottom + eyes.rise * height
  const eyeX = eyes.spread * height
  geometry.userData.animeFace = { eyeY, eyeX: centerX + eyeX, eyeSize: eyes.size * height } satisfies AnimeFace
}

/** Smaller hands and narrower, shorter feet: the stock superhero extremities read as clumsy paws. */
function extremities(body: SkinnedMesh, { hands, feet }: Silhouette['extremities']) {
  const position = body.geometry.getAttribute('position')
  const index = body.geometry.getAttribute('skinIndex')
  const weight = body.geometry.getAttribute('skinWeight')
  const bind = body.bindMatrix
  const unbind = bind.clone().invert()
  const { bones, boneInverses } = body.skeleton
  const jointOf = (name: string) => {
    const at = bones.findIndex(bone => bone.name === name)
    return at < 0 ? undefined : new Vector3().setFromMatrixPosition(boneInverses[at].clone().invert())
  }
  const sides = (['l', 'r'] as const).map(side => ({
    wrist: jointOf(`hand_${side}`), ankle: jointOf(`foot_${side}`),
    hand: new Set(bones.flatMap((bone, at) => groupOf(bone.name) === 'hand' && bone.name.endsWith(`_${side}`) ? [at] : [])),
    foot: new Set(bones.flatMap((bone, at) => (groupOf(bone.name) === 'foot' || groupOf(bone.name) === 'ball') && bone.name.endsWith(`_${side}`) ? [at] : [])),
  }))
  const point = new Vector3()
  for (let vertex = 0; vertex < position.count; vertex++) {
    point.fromBufferAttribute(position, vertex).applyMatrix4(bind)
    let moved = false
    for (const side of sides) {
      let hand = 0
      let foot = 0
      for (let influence = 0; influence < 4; influence++) {
        const bone = index.getComponent(vertex, influence)
        if (side.hand.has(bone)) hand += weight.getComponent(vertex, influence)
        if (side.foot.has(bone)) foot += weight.getComponent(vertex, influence)
      }
      if (hand > 0 && side.wrist) {
        const s = 1 + (hands - 1) * Math.min(1, hand)
        point.sub(side.wrist).multiplyScalar(s).add(side.wrist)
        moved = true
      }
      if (foot > 0 && side.ankle) {
        const w = Math.min(1, foot)
        point.x = side.ankle.x + (point.x - side.ankle.x) * (1 + (feet[0] - 1) * w)
        point.z = side.ankle.z + (point.z - side.ankle.z) * (1 + (feet[1] - 1) * w)
        moved = true
      }
    }
    if (!moved) continue
    point.applyMatrix4(unbind)
    position.setXYZ(vertex, point.x, point.y, point.z)
  }
}

/** Relaxes the sculpt, keeping UV seams closed by moving welded points together. */
function relaxBody(body: SkinnedMesh, { iterations, strength }: Silhouette['smooth']) {
  const geometry = body.geometry
  const position = geometry.getAttribute('position')
  const index = geometry.getAttribute('skinIndex')
  const weight = geometry.getAttribute('skinWeight')
  const groups = body.skeleton.bones.map(bone => groupOf(bone.name))
  const positions = new Float32Array(position.count * 3)
  for (let vertex = 0; vertex < position.count; vertex++) {
    positions[vertex * 3] = position.getX(vertex)
    positions[vertex * 3 + 1] = position.getY(vertex)
    positions[vertex * 3 + 2] = position.getZ(vertex)
  }
  const welded = weld(positions, geometry.getIndex()!.array)
  const points = gather(positions, welded)
  const amount = new Float32Array(welded.count)
  for (let vertex = 0; vertex < position.count; vertex++) {
    let value = 0
    for (let influence = 0; influence < 4; influence++) {
      const group = groups[index.getComponent(vertex, influence)]
      value += weight.getComponent(vertex, influence) * (group ? strength[group] ?? 0 : 0)
    }
    amount[welded.group[vertex]] = value
  }
  relax(points, welded, amount, iterations)
  for (let vertex = 0; vertex < position.count; vertex++) {
    const at = welded.group[vertex] * 3
    position.setXYZ(vertex, points[at], points[at + 1], points[at + 2])
  }
}

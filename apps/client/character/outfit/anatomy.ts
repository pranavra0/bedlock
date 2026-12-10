import { Box3, Group, Matrix4, Quaternion, Vector3, type Bone, type BufferGeometry, type Object3D, type SkinnedMesh } from 'three'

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
  /** Front surface at a bind-space coordinate. */
  frontAt: (x: number, y: number) => number | undefined
}

export class Anatomy {
  readonly bones = new Map<string, Bone>()
  readonly bind = new Map<string, Matrix4>()
  readonly axes: BoneAxis[]
  readonly head: HeadShape
  /** Bind-space body geometry, for builders that sample the surface. */
  readonly positions: Float32Array
  readonly normals: Float32Array

  constructor(readonly root: Object3D, readonly body: SkinnedMesh) {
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
  girth(height: number, band: number, bins = 16, about?: Vector3) {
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
    if (about) center.copy(about)
    else if (count) center.multiplyScalar(1 / count)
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
    const onHead = new Uint8Array(count)
    for (let vertex = 0; vertex < count; vertex++) {
      if (this.dominant(vertex) !== 'head') continue
      onHead[vertex] = 1
      box.expandByPoint(point.fromArray(this.positions, vertex * 3))
    }
    const triangles: number[] = []
    const index = this.body.geometry.index!
    for (let face = 0; face < index.count; face += 3) {
      const a = index.getX(face), b = index.getX(face + 1), c = index.getX(face + 2)
      if (onHead[a] || onHead[b] || onHead[c]) triangles.push(a * 3, b * 3, c * 3)
    }
    const frontAt = (x: number, y: number) => frontSurface(this.positions, triangles, x, y)
    // The base model says where the drawn face's eyes go (scripts/characters/build-anime-pilots.py).
    const anime = this.body.userData.animeFace as AnimeFace
    const eyes = [-1, 1].map(side => {
      const x = side < 0 ? 2 * box.getCenter(point).x - anime.eyeX : anime.eyeX
      return { center: new Vector3(x, anime.eyeY, frontAt(x, anime.eyeY) ?? box.max.z), size: new Vector3(anime.eyeSize, anime.eyeSize * 0.8, 0.01) }
    })
    const eyeHeight = anime.eyeY
    const top = box.max.y
    const center = new Vector3((box.min.x + box.max.x) / 2, (eyeHeight + top) / 2 - 0.01, (box.min.z + box.max.z) / 2 - 0.005)
    const radius = new Vector3((box.max.x - box.min.x) / 2, (top - eyeHeight) / 2 + 0.035, (box.max.z - box.min.z) / 2)
    return { center, radius, eyes, chin: box.min.y, front: box.max.z, frontAt }
  }
}

/** Intersect a forward-facing ray by interpolating depth on triangles in the xy plane. */
function frontSurface(positions: Float32Array, triangles: number[], x: number, y: number) {
  let front: number | undefined
  for (let face = 0; face < triangles.length; face += 3) {
    const a = triangles[face], b = triangles[face + 1], c = triangles[face + 2]
    const bx = positions[b] - positions[a], by = positions[b + 1] - positions[a + 1]
    const cx = positions[c] - positions[a], cy = positions[c + 1] - positions[a + 1]
    const dx = x - positions[a], dy = y - positions[a + 1]
    const det = bx * cy - by * cx
    if (Math.abs(det) < 1e-9) continue
    const u = (dx * cy - dy * cx) / det
    const v = (dy * bx - dx * by) / det
    if (u < 0 || v < 0 || u + v > 1) continue
    const z = positions[a + 2] * (1 - u - v) + positions[b + 2] * u + positions[c + 2] * v
    front = Math.max(front ?? -Infinity, z)
  }
  return front
}

/** Finds the body of a loaded pilot model. */
export function pilotBody(root: Object3D) {
  let body: SkinnedMesh | undefined
  root.traverse(node => {
    const skin = node as SkinnedMesh
    if (skin.isSkinnedMesh && !body) body = skin
  })
  return body!
}

/** Where the drawn face puts the eyes (the character's left eye), in bind space. */
interface AnimeFace { eyeY: number; eyeX: number; eyeSize: number }

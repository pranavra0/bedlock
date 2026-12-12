import {
  DataTexture, FloatType, Matrix4, Mesh, MeshBasicMaterial, Quaternion, RGBAFormat, ShaderChunk, Vector3,
  type Object3D, type Scene, type Skeleton, type SkinnedMesh,
} from 'three'
import { poseStepping } from './poses'

/**
 * Smear frames. When a stepped pose jumps a long way, the next frame or two
 * stretch the trailing side of each moving limb back to where it was in the
 * previous pose, so one frame reads as a long, fast limb.
 *
 * The previous pose rides in the skeleton's own bone texture, packed at its
 * tail with a marker block, so every material that skins with the stock chunks
 * (cel paint, ink hulls, faces) smears together without extra uniforms.
 * Skeletons without the marker skin exactly as before.
 */

const marker = 1234.5
const markerTag = 7777

ShaderChunk.skinnormal_vertex += '\n#define SMEAR_NORMAL\n'
ShaderChunk.skinning_vertex = ShaderChunk.skinning_vertex.replace(/#endif\s*$/, /* glsl */ `
  #ifdef SMEAR_NORMAL
  {
    int smearSize = textureSize( boneTexture, 0 ).x;
    int smearAt = smearSize * smearSize - 4;
    vec4 smearInfo = texelFetch( boneTexture, ivec2( smearAt % smearSize, smearAt / smearSize ), 0 );
    if ( smearInfo.w == ${marker.toFixed(1)} && smearInfo.z == ${markerTag.toFixed(1)} && smearInfo.x > 0.0 ) {
      float smearBase = float( smearAt / 4 ) - smearInfo.y;
      // Each remembered matrix carries its bone's smear weight in the bottom row, which an affine matrix leaves at zero.
      mat4 beforeX = getBoneMatrix( smearBase + skinIndex.x );
      mat4 beforeY = getBoneMatrix( smearBase + skinIndex.y );
      mat4 beforeZ = getBoneMatrix( smearBase + skinIndex.z );
      mat4 beforeW = getBoneMatrix( smearBase + skinIndex.w );
      float fast = dot( vec4( beforeX[0][3], beforeY[0][3], beforeZ[0][3], beforeW[0][3] ), skinWeight );
      beforeX[0][3] = 0.0; beforeY[0][3] = 0.0; beforeZ[0][3] = 0.0; beforeW[0][3] = 0.0;
      vec4 before = beforeX * skinVertex * skinWeight.x + beforeY * skinVertex * skinWeight.y
        + beforeZ * skinVertex * skinWeight.z + beforeW * skinVertex * skinWeight.w;
      vec3 previous = ( bindMatrixInverse * before ).xyz;
      vec3 travel = transformed - previous;
      // The trailing side stays behind in the last pose; the leading side is already in the new one.
      float trailing = smoothstep( 0.3, -0.35, dot( normalize( objectNormal ), travel / max( length( travel ), 1e-5 ) ) );
      transformed = mix( transformed, previous, smearInfo.x * trailing * fast );
    }
  }
  #endif
#endif
`)

const relative = new Matrix4()
const inverse = new Matrix4()
const point = new Vector3()

/** Holds one skeleton's previous pose and switches its smear on for a frame or two. */
class SkeletonSmear {
  private readonly previous: Float32Array
  /** Each bone's head, then how far its span travelled in the last step, relative to the root. */
  private readonly heads: Vector3[]
  private readonly travel: Float32Array
  private readonly children: number[][]
  private readonly info: number

  constructor(private readonly skeleton: Skeleton) {
    const { bones } = skeleton
    const count = bones.length
    const size = Math.max(4, Math.ceil(Math.sqrt(count * 8 + 4) / 4) * 4)
    const matrices = new Float32Array(size * size * 4)
    if (skeleton.boneMatrices) matrices.set(skeleton.boneMatrices.subarray(0, count * 16))
    skeleton.boneTexture?.dispose()
    skeleton.boneMatrices = matrices
    const texture = new DataTexture(matrices, size, size, RGBAFormat, FloatType)
    texture.needsUpdate = true
    skeleton.boneTexture = texture
    this.info = (size * size - 4) * 4
    this.previous = new Float32Array(count * 16)
    this.heads = bones.map(() => new Vector3())
    this.travel = new Float32Array(count)
    this.children = bones.map(bone => bone.children.map(child => bones.indexOf(child as never)).filter(index => index >= 0))
    matrices.set([0, count, markerTag, marker], this.info)
  }

  /** Remembers the pose last propagated, relative to the figure's root. */
  capture(rootInverse: Matrix4) {
    const { bones, boneInverses } = this.skeleton
    for (const [index, bone] of bones.entries()) {
      relative.multiplyMatrices(bone.matrixWorld, boneInverses[index]).premultiply(rootInverse).toArray(this.previous, index * 16)
      this.heads[index].setFromMatrixPosition(bone.matrixWorld).applyMatrix4(rootInverse)
    }
  }

  /**
   * How far the fastest bone named by `limbs` travelled since `capture`. A bone's span counts its own head
   * and its children's.
   */
  measure(rootInverse: Matrix4, limbs: RegExp) {
    const { bones } = this.skeleton
    for (const [index, bone] of bones.entries()) {
      this.travel[index] = point.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(rootInverse).distanceTo(this.heads[index])
    }
    let fastest = 0
    for (const [index, children] of this.children.entries()) {
      for (const child of children) this.travel[index] = Math.max(this.travel[index], this.travel[child])
      if (limbs.test(bones[index].name)) fastest = Math.max(fastest, this.travel[index])
      else this.travel[index] = 0
    }
    return fastest
  }

  /** Weights each bone by how close its travel came to the fastest, so only the whipping parts smear. */
  weigh(from: number, to: number) {
    for (const [index, travel] of this.travel.entries()) {
      const t = Math.min(1, Math.max(0, (travel - from) / (to - from)))
      this.previous[index * 16 + 3] = t * t * (3 - 2 * t)
    }
  }

  /** Writes the remembered pose where the root is now, at `amount` smear; zero turns it off. */
  show(root: Matrix4, amount: number) {
    const { boneMatrices } = this.skeleton
    if (!boneMatrices) return
    const tail = this.info - this.previous.length
    if (amount > 0) {
      for (let index = 0; index < this.previous.length; index += 16) {
        const weight = this.previous[index + 3]
        this.previous[index + 3] = 0
        relative.fromArray(this.previous, index).premultiply(root).toArray(boneMatrices, tail + index)
        this.previous[index + 3] = weight
        boneMatrices[tail + index + 3] = weight
      }
    }
    boneMatrices[this.info] = amount
    if (this.skeleton.boneTexture) this.skeleton.boneTexture.needsUpdate = true
  }
}

/** Smears a pilot's skinned meshes across a stepped pose change. */
export class PoseSmear {
  private readonly skeletons: SkeletonSmear[] = []
  private remaining = 0
  private amount = 0

  constructor(figure: Object3D, private readonly root: Object3D) {
    const seen = new Set<Skeleton>()
    figure.traverse(node => {
      const skeleton = (node as SkinnedMesh).isSkinnedMesh ? (node as SkinnedMesh).skeleton : undefined
      if (!skeleton || seen.has(skeleton)) return
      seen.add(skeleton)
      this.skeletons.push(new SkeletonSmear(skeleton))
    })
  }

  /** Called before a new pose is sampled; the bones still hold the pose last drawn. */
  capture() {
    inverse.copy(this.root.matrixWorld).invert()
    for (const skeleton of this.skeletons) skeleton.capture(inverse)
  }

  /**
   * Called after the new pose has propagated. Smears when a bone named by `limbs` jumped far enough
   * relative to the root, and then only those of them moving nearly as fast.
   */
  measure(limbs: RegExp, strength = 1) {
    if (!poseStepping.smear) return 0
    inverse.copy(this.root.matrixWorld).invert()
    let jump = 0
    for (const skeleton of this.skeletons) jump = Math.max(jump, skeleton.measure(inverse, limbs))
    const amount = Math.min(1, Math.max(0, (jump - 0.3) / 0.4)) * strength
    if (amount <= 0) return 0
    for (const skeleton of this.skeletons) skeleton.weigh(jump * 0.55, jump * 0.85)
    this.amount = 0.55 + amount * 0.35
    this.remaining = 1 / 30
    return amount
  }

  /** Called once a frame after the root has its final transform for the frame. */
  update(elapsed: number) {
    if (this.remaining <= 0 && this.amount === 0) return
    const amount = this.remaining > 0 ? this.amount : 0
    for (const skeleton of this.skeletons) skeleton.show(this.root.matrixWorld, amount)
    this.remaining -= elapsed
    if (amount === 0) this.amount = 0
  }

  clear() {
    this.remaining = 0
    if (this.amount === 0) return
    this.amount = 0
    for (const skeleton of this.skeletons) skeleton.show(this.root.matrixWorld, 0)
  }
}

const ghostPosition = new Vector3()
const ghostRotation = new Quaternion()
const ghostScale = new Vector3()
const fromPosition = new Vector3()
const fromRotation = new Quaternion()
const fromScale = new Vector3()
const toPosition = new Vector3()
const toRotation = new Quaternion()

/**
 * Cartoon multiples: a few copies of the blade strung along the gap a stepped
 * swing jumps across, shown for a frame or two.
 */
export class BladeMultiples {
  private readonly ghosts: Mesh[] = []
  private readonly materials: MeshBasicMaterial[]
  private readonly from = new Matrix4()
  private readonly local = new Matrix4()
  private remaining = 0

  /** `source` is the blade's model inside the `blade` group that moves with the hand. */
  constructor(scene: Scene, blade: Object3D, source: Object3D, private readonly root: Object3D, count = 3) {
    this.materials = Array.from({ length: count }, (_, index) => new MeshBasicMaterial({
      color: 0xffe1af, transparent: true, opacity: 0.3 + 0.45 * (index + 1) / (count + 1), depthWrite: false, toneMapped: false,
    }))
    for (const material of this.materials) {
      const ghost = new Mesh()
      ghost.matrixAutoUpdate = false
      ghost.visible = false
      source.traverse(node => {
        if (!(node as Mesh).isMesh) return
        const piece = new Mesh((node as Mesh).geometry, material)
        piece.matrixAutoUpdate = false
        // The piece's place within the blade, from local transforms alone.
        for (let link: Object3D | null = node; link && link !== blade; link = link.parent) {
          link.updateMatrix()
          piece.matrix.premultiply(link.matrix)
        }
        ghost.add(piece)
      })
      scene.add(ghost)
      this.ghosts.push(ghost)
    }
  }

  /** Remembers where the blade was drawn, relative to the figure's root. */
  capture(blade: Object3D) {
    this.from.copy(this.root.matrixWorld).invert().multiply(blade.matrixWorld)
  }

  /** Strings the copies between the remembered blade and where it is now, if its tip jumped far enough. */
  show(blade: Object3D, tip = 0.93) {
    if (!poseStepping.smear) return
    this.local.copy(this.root.matrixWorld).invert().multiply(blade.matrixWorld)
    const jump = ghostPosition.set(0, tip, 0).applyMatrix4(this.from).distanceTo(toPosition.set(0, tip, 0).applyMatrix4(this.local))
    if (jump < 0.45) return
    this.from.decompose(fromPosition, fromRotation, fromScale)
    this.local.decompose(toPosition, toRotation, ghostScale)
    for (const [index, ghost] of this.ghosts.entries()) {
      const t = (index + 1) / (this.ghosts.length + 1)
      ghostPosition.lerpVectors(fromPosition, toPosition, t)
      ghostRotation.slerpQuaternions(fromRotation, toRotation, t)
      ghost.matrix.compose(ghostPosition, ghostRotation, ghostScale).premultiply(this.root.matrixWorld)
      ghost.matrixWorldNeedsUpdate = true
      ghost.visible = true
    }
    this.remaining = 1 / 30
  }

  update(elapsed: number) {
    if (this.remaining <= 0) return
    this.remaining -= elapsed
    if (this.remaining <= 0) this.idle()
  }

  idle() {
    this.remaining = 0
    for (const ghost of this.ghosts) ghost.visible = false
  }

  dispose() {
    for (const ghost of this.ghosts) ghost.removeFromParent()
    for (const material of this.materials) material.dispose()
  }
}

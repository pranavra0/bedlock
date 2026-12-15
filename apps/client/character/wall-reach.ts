import { MathUtils, Matrix4, Quaternion, Vector3, type Object3D } from 'three'
import type { Vec3 } from '../../../packages/shared/movement/math'

const up = new Vector3(0, 1, 0)
const down = new Vector3(0, -1, 0)
// The pilot rigs flex around local X. This is the signed normal for axis × bend.
const hingeAxis = new Vector3(-1, 0, 0)

export type WallSurfaceAt = (origin: Vec3, direction: Vec3, distance: number) =>
  { normal: Vec3; timeOfImpact: number } | null

type Bones = readonly [string, string, string]

/** A two-bone pose with an explicit bend plane and a surface frame for the palm or sole. */
class Limb {
  private readonly upperFrame = new Quaternion()
  private readonly lowerFrame = new Quaternion()
  private readonly endFrame = new Quaternion()
  private readonly animated = [new Quaternion(), new Quaternion(), new Quaternion()]
  private readonly fingers: { bone: Object3D; rest: Quaternion; animated: Quaternion }[] = []
  private readonly matrix = new Matrix4()
  private readonly across = new Vector3()
  private readonly binormal = new Vector3()
  private readonly axis = new Vector3()
  private readonly bend = new Vector3()
  private readonly hinge = new Vector3()
  private readonly joint = new Vector3()
  private readonly segment = new Vector3()
  private readonly upperWorld = new Quaternion()
  private readonly lowerWorld = new Quaternion()
  private readonly endWorld = new Quaternion()
  private readonly local = new Quaternion()
  private corrected = false
  readonly upperLength: number
  readonly lowerLength: number
  readonly root = new Vector3()
  readonly contact = new Vector3()
  readonly normal = new Vector3()
  plant = 0

  constructor(private readonly upper: Object3D, private readonly lower: Object3D, private readonly end: Object3D,
    readonly side: number, readonly arm: boolean) {
    this.upperLength = lower.position.length()
    this.lowerLength = end.position.length()
    this.frame(this.upperFrame, this.segment.copy(lower.position).normalize(), hingeAxis).invert()
    this.frame(this.lowerFrame, this.segment.copy(end.position).normalize(), hingeAxis).invert()
    // In model space, both palms and soles face down in the bind pose. Fingers
    // follow the arm; toes face +Z. Express that frame in each end bone's axes.
    const inverse = end.getWorldQuaternion(new Quaternion()).invert()
    const along = (arm ? new Vector3(-side, 0, 0) : new Vector3(0, 0, 1)).applyQuaternion(inverse)
    this.frame(this.endFrame, along, down.clone().applyQuaternion(inverse)).invert()
    if (arm) end.traverse(bone => {
      if (/^(index|middle|ring|pinky|thumb)_0[123]_/.test(bone.name)) {
        this.fingers.push({ bone, rest: bone.quaternion.clone(), animated: new Quaternion() })
      }
    })
  }

  restore() {
    if (!this.corrected) return
    this.upper.quaternion.copy(this.animated[0])
    this.lower.quaternion.copy(this.animated[1])
    this.end.quaternion.copy(this.animated[2])
    for (const { bone, animated } of this.fingers) bone.quaternion.copy(animated)
    this.corrected = false
  }

  locate() { this.upper.getWorldPosition(this.root) }

  solve(target: Vector3, pole: Vector3, facing: Vector3, weight: number, scale: number) {
    const upperLength = this.upperLength * scale
    const lowerLength = this.lowerLength * scale
    const requested = this.axis.subVectors(target, this.root).length()
    if (requested < 0.001) return
    this.axis.multiplyScalar(1 / requested)
    this.bend.copy(pole).addScaledVector(this.axis, -pole.dot(this.axis))
    if (this.bend.lengthSq() < 1e-6) return
    this.bend.normalize()
    this.hinge.crossVectors(this.axis, this.bend)
    // Leave a little flex at full reach so elbows and knees never lock out flat.
    const distance = MathUtils.clamp(requested, Math.abs(upperLength - lowerLength) + 0.01 * scale,
      (upperLength + lowerLength) * 0.99)
    const along = (upperLength ** 2 + distance ** 2 - lowerLength ** 2) / (2 * distance)
    this.joint.copy(this.axis).multiplyScalar(along)
      .addScaledVector(this.bend, Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)))
    this.frame(this.upperWorld, this.segment.copy(this.joint).normalize(), this.hinge).multiply(this.upperFrame)
    this.frame(this.lowerWorld, this.segment.copy(this.axis).multiplyScalar(distance).sub(this.joint).normalize(), this.hinge)
      .multiply(this.lowerFrame)
    this.frame(this.endWorld, facing, down).multiply(this.endFrame)
    if (this.plant > 0.001) {
      // Fingers and toes point up the surface. Project up for slanted faces.
      this.segment.copy(up).addScaledVector(this.normal, -up.dot(this.normal)).normalize()
      this.frame(this.local, this.segment, this.normal).multiply(this.endFrame)
      this.endWorld.slerp(this.local, this.plant)
    }

    this.animated[0].copy(this.upper.quaternion)
    this.animated[1].copy(this.lower.quaternion)
    this.animated[2].copy(this.end.quaternion)
    this.upper.quaternion.slerp(this.upper.parent!.getWorldQuaternion(this.local).invert().multiply(this.upperWorld), weight)
    this.lower.quaternion.slerp(this.local.copy(this.upperWorld).invert().multiply(this.lowerWorld), weight)
    this.end.quaternion.slerp(this.local.copy(this.lowerWorld).invert().multiply(this.endWorld), weight)
    for (const { bone, rest, animated } of this.fingers) {
      animated.copy(bone.quaternion)
      bone.quaternion.slerp(rest, weight * this.plant)
    }
    this.corrected = true
  }

  private frame(rotation: Quaternion, along: Vector3, across: Vector3) {
    this.binormal.crossVectors(across, along).normalize()
    this.across.crossVectors(along, this.binormal)
    return rotation.setFromRotationMatrix(this.matrix.makeBasis(this.across, along, this.binormal))
  }
}

/** A render-only wall brace. Contact is two-sided head-on and mirrored on either flank. */
export class WallReach {
  private readonly limbs: Limb[]
  private readonly surface = new Vector3()
  private readonly tangent = new Vector3()
  private readonly wallRight = new Vector3()
  private readonly bodyRight = new Vector3()
  private readonly target = new Vector3()
  private readonly probe = new Vector3()
  private readonly normal = new Vector3()
  private readonly pole = new Vector3()
  private blend = 0

  constructor(rig: Object3D, arms: readonly [Bones, Bones], legs: readonly [Bones, Bones], private readonly surfaceAt?: WallSurfaceAt) {
    this.limbs = [...arms, ...legs].flatMap(([a, b, c], i) => {
      const upper = rig.getObjectByName(a)
      const lower = rig.getObjectByName(b)
      const end = rig.getObjectByName(c)
      return upper && lower?.parent === upper && end?.parent === lower ? [new Limb(upper, lower, end, i % 2 ? 1 : -1, i < 2)] : []
    })
  }

  restore() { this.limbs.forEach(limb => limb.restore()) }

  reset() {
    this.restore()
    this.blend = 0
    for (const limb of this.limbs) limb.plant = 0
  }

  grip(anchor: Vec3, facing: Vector3) {
    this.reset()
    this.bodyRight.set(-facing.z, 0, facing.x)
    for (const limb of this.limbs) {
      if (!limb.arm) continue
      limb.locate()
      this.target.copy(anchor).addScaledVector(this.bodyRight, limb.side * .19)
      this.pole.copy(this.bodyRight).multiplyScalar(limb.side).addScaledVector(facing, -.55)
      limb.solve(this.target, this.pole, facing, 1, 1)
    }
  }

  /** The wall vector points toward the face. Pass the last face while the brace releases. */
  apply(elapsed: number, active: boolean, feet: Vector3, wall: Vector3, reach: number, scale: number, facing: Vector3) {
    const toward = wall.dot(facing)
    const close = 1 - MathUtils.smoothstep(reach / scale, 0.49, 0.72)
    const supported = active ? close * MathUtils.smoothstep(toward, -0.55, -0.1) : 0
    if (supported === 0 && this.blend < 0.001) return

    const frontal = MathUtils.smoothstep(toward, 0.38, 0.94)
    this.tangent.copy(facing).addScaledVector(wall, -toward)
    this.wallRight.set(-wall.z, 0, wall.x)
    this.bodyRight.set(-facing.z, 0, facing.x)
    this.surface.copy(feet).addScaledVector(wall, reach)

    let strongest = 0
    for (const limb of this.limbs) {
      limb.locate()
      const near = MathUtils.smoothstep(limb.side * wall.dot(this.bodyRight), 0.05, 0.65)
      const share = MathUtils.lerp(near, 1, frontal)
      const strength = supported > 0 && share > 0.001 ? this.findContact(limb, wall, frontal, scale) * share : 0
      limb.plant = MathUtils.damp(limb.plant, strength, strength > limb.plant ? 22 : 24, elapsed)
      strongest = Math.max(strongest, strength)
    }
    const brace = supported * MathUtils.smoothstep(strongest, 0, 0.45)
    this.blend = MathUtils.damp(this.blend, brace, brace > this.blend ? 18 : 17, elapsed)
    if (this.blend < 0.001) return

    for (const limb of this.limbs) {
      // The free arm stays near the chest. The free foot trails under the hips.
      this.target.copy(limb.root)
        .addScaledVector(this.bodyRight, limb.side * (limb.arm ? 0.15 : 0.08) * scale)
        .addScaledVector(facing, (limb.arm ? 0.15 : -0.12) * scale)
      this.target.y -= (limb.arm ? 0.29 : 0.63) * scale
      this.target.lerp(limb.contact, limb.plant)
      if (limb.arm) {
        this.pole.copy(down).addScaledVector(this.bodyRight, limb.side * 0.36).addScaledVector(facing, -0.30)
      } else {
        this.pole.copy(facing).lerp(wall, limb.plant).addScaledVector(this.bodyRight, limb.side * 0.18)
      }
      limb.solve(this.target, this.pole, facing, this.blend, scale)
    }
  }

  private findContact(limb: Limb, wall: Vector3, frontal: number, scale: number) {
    const span = (limb.upperLength + limb.lowerLength) * scale
    const offset = (limb.arm ? 0.026 : 0.113) * scale
    // Spread the contacts across the torso head-on and reach ahead on a flank.
    this.target.copy(this.surface).addScaledVector(this.wallRight, limb.side * (limb.arm ? 0.27 : 0.13) * frontal * scale)
      .addScaledVector(this.tangent, (limb.arm ? 0.22 : 0.05) * (1 - frontal) * scale)
    this.target.y = limb.root.y - 0.07 * scale
    if (!limb.arm) {
      // Set the ankle height from the rig's leg length so the knee stays outside the wall.
      const horizontal = this.probe.copy(this.target).addScaledVector(wall, -offset).sub(limb.root).setY(0).lengthSq()
      this.target.y = limb.root.y - Math.sqrt(Math.max((0.48 * scale) ** 2, (0.94 * span) ** 2 - horizontal))
    }
    this.normal.copy(wall)
    if (this.surfaceAt) {
      const sample = 0.24 * scale
      const hit = this.surfaceAt(this.probe.copy(this.target).addScaledVector(wall, -sample), wall, 2 * sample)
      if (!hit || hit.timeOfImpact < 0.001 || this.normal.copy(hit.normal).dot(wall) > -0.75) return 0
      this.normal.negate()
      // Release the old face before replanting around a sharp corner.
      if (limb.plant > 0.12 && limb.normal.dot(this.normal) < 0.65) return 0
      this.target.copy(this.probe).addScaledVector(wall, hit.timeOfImpact)
    }
    // Offset the wrist and ankle so the skin or boot reaches the face.
    this.target.addScaledVector(this.normal, -offset)
    const distance = this.target.distanceTo(limb.root)
    const reachable = 1 - MathUtils.smoothstep(distance / span, 0.98, 1.16)
    if (reachable > 0) {
      limb.contact.copy(this.target)
      limb.normal.copy(this.normal)
    }
    return reachable
  }
}

import { MathUtils, Quaternion, Vector3, type Object3D } from 'three'

/** Render-only two-bone reach that places a hand or foot at a world point. Collision stays with the shared movement motor. */
class Limb {
  private readonly a = new Vector3()
  private readonly b = new Vector3()
  private readonly c = new Vector3()
  private readonly axis = new Vector3()
  private readonly bend = new Vector3()
  private readonly goal = new Vector3()
  private readonly joint = new Vector3()
  private readonly from = new Vector3()
  private readonly to = new Vector3()
  private readonly swing = new Quaternion()
  private readonly reference = new Quaternion()
  private readonly worldEnd = new Quaternion()
  private readonly animatedUpper = new Quaternion()
  private readonly animatedLower = new Quaternion()
  private readonly animatedEnd = new Quaternion()
  private corrected = false

  constructor(readonly upper: Object3D, private readonly lower: Object3D, private readonly end: Object3D) {}

  restore() {
    if (!this.corrected) return
    this.upper.quaternion.copy(this.animatedUpper)
    this.lower.quaternion.copy(this.animatedLower)
    this.end.quaternion.copy(this.animatedEnd)
    this.corrected = false
  }

  root(into: Vector3) { return this.upper.getWorldPosition(into) }

  /** Moves the animated hand or foot toward `target` by `weight` and bends the joint along its authored direction. */
  solve(target: Vector3, weight: number) {
    this.upper.getWorldPosition(this.a)
    this.lower.getWorldPosition(this.b)
    this.end.getWorldPosition(this.c)
    const upperLength = this.a.distanceTo(this.b)
    const lowerLength = this.b.distanceTo(this.c)
    if (upperLength < 0.01 || lowerLength < 0.01) return
    this.goal.copy(this.c).lerp(target, weight)
    this.axis.subVectors(this.goal, this.a)
    const requested = this.axis.length()
    if (requested < 0.001) return
    this.axis.multiplyScalar(1 / requested)
    const distance = MathUtils.clamp(requested, Math.abs(upperLength - lowerLength) + 0.001, upperLength + lowerLength - 0.001)
    this.goal.copy(this.a).addScaledVector(this.axis, distance)
    this.bend.subVectors(this.b, this.a)
    this.bend.addScaledVector(this.axis, -this.bend.dot(this.axis))
    // A fully extended authored arm has no bend plane. Let the authored pose stand.
    if (this.bend.lengthSq() < 0.00005) return
    this.bend.normalize()
    const along = (upperLength ** 2 + distance ** 2 - lowerLength ** 2) / (2 * distance)
    this.joint.copy(this.a).addScaledVector(this.axis, along)
      .addScaledVector(this.bend, Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)))

    this.animatedUpper.copy(this.upper.quaternion)
    this.animatedLower.copy(this.lower.quaternion)
    this.animatedEnd.copy(this.end.quaternion)
    this.end.getWorldQuaternion(this.worldEnd)
    this.turn(this.upper, this.b, this.joint, this.a)
    this.lower.getWorldPosition(this.b)
    this.end.getWorldPosition(this.c)
    this.turn(this.lower, this.c, this.goal, this.b)
    this.end.parent!.getWorldQuaternion(this.reference).invert()
    this.end.quaternion.multiplyQuaternions(this.reference, this.worldEnd)
    this.corrected = true
  }

  private turn(bone: Object3D, current: Vector3, goal: Vector3, origin: Vector3) {
    this.swing.setFromUnitVectors(this.from.subVectors(current, origin).normalize(), this.to.subVectors(goal, origin).normalize())
    bone.getWorldQuaternion(this.reference)
    this.swing.multiply(this.reference)
    bone.parent!.getWorldQuaternion(this.reference).invert()
    bone.quaternion.multiplyQuaternions(this.reference, this.swing)
  }
}

/** Plants the nearest hand and foot on a wall while a pilot is airborne beside one. */
export class WallReach {
  private readonly arms: Limb[]
  private readonly legs: Limb[]
  private readonly root = new Vector3()
  private readonly target = new Vector3()
  private readonly surface = new Vector3()
  private readonly tangent = new Vector3()
  private readonly side = new Vector3()
  private readonly gaps = [0, 0]
  private readonly sides = [1, -1]
  private blend = 0

  constructor(rig: Object3D,
    arms: readonly (readonly [string, string, string])[], legs: readonly (readonly [string, string, string])[]) {
    const limbs = (names: readonly (readonly [string, string, string])[]) => names.flatMap(([a, b, c]) => {
      const upper = rig.getObjectByName(a)
      const lower = rig.getObjectByName(b)
      const end = rig.getObjectByName(c)
      return upper && lower?.parent === upper && end?.parent === lower ? [new Limb(upper, lower, end)] : []
    })
    this.arms = limbs(arms)
    this.legs = limbs(legs)
  }

  restore() {
    this.arms.forEach(limb => limb.restore())
    this.legs.forEach(limb => limb.restore())
  }

  /**
   * `wall` is the unit direction from the pilot toward the wall face, `reach` the distance from the body axis to that
   * face and `height` the pilot's height. Call after the mixer has sampled the pose.
   */
  apply(elapsed: number, active: boolean, feet: Vector3, wall: Vector3, reach: number, height: number, facing: Vector3) {
    this.blend = MathUtils.damp(this.blend, active ? 1 : 0, active ? 16 : 11, elapsed)
    if (this.blend < 0.02) return
    const toward = wall.dot(facing)
    // A wall behind the pilot would fold the limbs through the torso. Fade the reach out as the wall swings behind.
    const weight = this.blend * MathUtils.smoothstep(toward, -0.8, -0.2)
    if (weight < 0.02) return
    // Beside the pilot only the near limbs reach, ahead along the wall. Facing the wall, both hands and feet go up on it.
    const frontal = MathUtils.smoothstep(toward, 0.35, 0.85)
    this.tangent.copy(facing).addScaledVector(wall, -toward)
    if (this.tangent.lengthSq() > 1e-4) this.tangent.normalize()
    else this.tangent.set(0, 0, 0)
    this.side.set(-wall.z, 0, wall.x)
    this.surface.copy(feet).addScaledVector(wall, reach)
    this.place(this.arms, feet, wall, weight, frontal, 0.76 * height, 0.24, 0.15 * height)
    this.place(this.legs, feet, wall, weight, frontal, 0.36 * height, 0.04, 0.11 * height)
  }

  private place(limbs: readonly Limb[], feet: Vector3, wall: Vector3, weight: number, frontal: number, up: number, ahead: number, spread: number) {
    for (let i = 0; i < limbs.length; i++) {
      this.gaps[i] = this.target.subVectors(this.surface, limbs[i].root(this.root)).dot(wall)
      this.sides[i] = Math.sign(this.root.sub(feet).dot(this.side)) || 1
    }
    for (let i = 0; i < limbs.length; i++) {
      // The nearer limb always reaches. The other joins as the wall comes round in front.
      const other = limbs.length > 1 ? this.gaps[1 - i] : Infinity
      const share = Math.max(frontal, MathUtils.smoothstep(other - this.gaps[i], -0.08, 0.08))
      if (weight * share < 0.02) continue
      this.target.copy(this.surface).addScaledVector(this.tangent, ahead * (1 - frontal))
        .addScaledVector(this.side, this.sides[i] * spread * frontal)
      this.target.y += up
      limbs[i].solve(this.target, weight * share)
    }
  }
}

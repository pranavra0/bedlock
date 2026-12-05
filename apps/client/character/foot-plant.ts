import { MathUtils, Quaternion, Vector3, type Object3D } from 'three'
import type { Vec3 } from '../../../packages/shared/movement/math'

const worldUp = new Vector3(0, 1, 0)
export type GroundAt = (position: Vec3) => Vec3 | undefined

/** Render-only two-bone correction. Collision stays with the shared movement motor. */
class Leg {
  private readonly a = new Vector3()
  private readonly b = new Vector3()
  private readonly c = new Vector3()
  private readonly axis = new Vector3()
  private readonly bend = new Vector3()
  private readonly target = new Vector3()
  private readonly knee = new Vector3()
  private readonly from = new Vector3()
  private readonly to = new Vector3()
  private readonly swing = new Quaternion()
  private readonly reference = new Quaternion()
  private readonly worldFoot = new Quaternion()
  private readonly animatedUpper = new Quaternion()
  private readonly animatedLower = new Quaternion()
  private readonly animatedFoot = new Quaternion()
  private corrected = false

  constructor(private readonly upper: Object3D, private readonly lower: Object3D, private readonly foot: Object3D) {}

  restore() {
    if (!this.corrected) return
    this.upper.quaternion.copy(this.animatedUpper)
    this.lower.quaternion.copy(this.animatedLower)
    this.foot.quaternion.copy(this.animatedFoot)
    this.corrected = false
  }

  solve(groundAt: GroundAt, floorY: number, range: number, compression: number, weight: number, scale: number) {
    this.foot.getWorldPosition(this.c)
    // Let the authored animation own swings, liftoff and walking strides.
    if (this.c.y - floorY > range * 0.86) return
    const surface = groundAt(this.target.set(this.c.x, Math.max(floorY, this.c.y) + range, this.c.z))
    if (!surface) return
    const adjust = MathUtils.clamp(surface.y - floorY - 0.105 * scale + compression, -range * 0.8, range * 0.8)
    if (Math.abs(adjust) < 0.018 * scale) return
    this.target.copy(this.c).addScaledVector(worldUp, adjust * weight)
    this.upper.getWorldPosition(this.a)
    this.lower.getWorldPosition(this.b)
    const upperLength = this.a.distanceTo(this.b)
    const lowerLength = this.b.distanceTo(this.c)
    const requested = this.axis.subVectors(this.target, this.a).length()
    if (requested < 0.001 || upperLength < 0.01 || lowerLength < 0.01) return
    this.axis.multiplyScalar(1 / requested)
    const distance = MathUtils.clamp(requested, Math.abs(upperLength - lowerLength) + 0.001, upperLength + lowerLength - 0.001)
    this.target.copy(this.a).addScaledVector(this.axis, distance)
    this.bend.subVectors(this.b, this.a).addScaledVector(this.axis, -this.bend.dot(this.axis))
    // A fully extended rig has no stable bend plane. Let the authored pose stand.
    if (this.bend.lengthSq() < 0.00005) return
    this.bend.normalize()
    const along = (upperLength ** 2 + distance ** 2 - lowerLength ** 2) / (2 * distance)
    this.knee.copy(this.a).addScaledVector(this.axis, along)
      .addScaledVector(this.bend, Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)))

    this.animatedUpper.copy(this.upper.quaternion)
    this.animatedLower.copy(this.lower.quaternion)
    this.animatedFoot.copy(this.foot.quaternion)
    this.foot.getWorldQuaternion(this.worldFoot)
    this.turn(this.upper, this.b, this.knee, this.a)
    this.lower.getWorldPosition(this.b)
    this.foot.getWorldPosition(this.c)
    this.turn(this.lower, this.c, this.target, this.b)
    this.foot.parent!.getWorldQuaternion(this.reference).invert()
    this.foot.quaternion.multiplyQuaternions(this.reference, this.worldFoot)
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

export class FootPlant {
  private readonly legs: Leg[]

  constructor(rig: Object3D, names: readonly (readonly [string, string, string])[]) {
    this.legs = names.flatMap(([hip, knee, ankle]) => {
      const upper = rig.getObjectByName(hip)
      const lower = rig.getObjectByName(knee)
      const foot = rig.getObjectByName(ankle)
      return upper && lower?.parent === upper && foot?.parent === lower ? [new Leg(upper, lower, foot)] : []
    })
  }

  restore() { this.legs.forEach(leg => leg.restore()) }

  apply(groundAt: GroundAt, floorY: number, range: number, compression: number, weight: number, scale = 1) {
    this.legs.forEach(leg => leg.solve(groundAt, floorY, range, compression, weight, scale))
  }
}

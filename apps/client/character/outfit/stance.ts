import { Quaternion, Vector3, type Object3D } from 'three'
import type { Anatomy } from './anatomy'

/**
 * Poise: a small client-only correction layered on the idle clip, which was
 * authored for a bulkier body and stands guarded, elbows out and fists
 * clenched. It drops and sets back the shoulders, lifts the chest, brings
 * the arms and feet in and loosens the hands. Applied after the mixer samples
 * and removed before it samples again, so it never accumulates through a
 * cross-fade and never reaches the simulation.
 */

interface Turn { bone: Object3D; axis: Vector3; angle: number }
interface Ease { bone: Object3D; rest: Quaternion; amount: number }

const degrees = Math.PI / 180

export class Stance {
  private readonly turns: Turn[] = []
  private readonly eases: Ease[] = []
  private readonly saved = new Map<Object3D, Quaternion>()
  private readonly turn = new Quaternion()

  constructor(anatomy: Anatomy) {
    const center = anatomy.head.center.x
    const curvy = /female/i.test(anatomy.body.name)
    const bindRotation = (name: string) => {
      const rotation = new Quaternion()
      anatomy.bind.get(name)!.decompose(new Vector3(), rotation, new Vector3())
      return rotation
    }
    // An axis given in bind (model) space, expressed in the bone's parent frame, so it follows the torso.
    const add = (name: string, axis: [number, number, number], angle: number) => {
      const bone = anatomy.bones.get(name)
      const parent = bone?.parent
      if (!bone || !parent || !anatomy.bind.has(parent.name)) return
      const local = new Vector3(...axis).applyQuaternion(bindRotation(parent.name).invert()).normalize()
      this.turns.push({ bone, axis: local, angle })
    }
    for (const suffix of ['l', 'r']) {
      const side = Math.sign(anatomy.bindPosition(`upperarm_${suffix}`).x - center) || 1
      add(`clavicle_${suffix}`, [0, 0, 1], -side * 3 * degrees)
      add(`clavicle_${suffix}`, [0, 1, 0], side * 4 * degrees)
      // Body A's hips sit wide of its slim waist, so its arms come in less and its forearms angle out past the hips.
      add(`upperarm_${suffix}`, [0, 0, 1], -side * (curvy ? 2 : 4.5) * degrees)
      add(`lowerarm_${suffix}`, [0, 0, 1], side * (curvy ? 6 : 3) * degrees)
      add(`thigh_${suffix}`, [0, 0, 1], -side * 2.5 * degrees)
      for (const bone of anatomy.bones.values()) {
        if (!bone.name.endsWith(`_${suffix}`) || !/^(index|middle|ring|pinky|thumb)_0[123]/.test(bone.name)) continue
        const rest = bindRotation(bone.parent!.name).invert().multiply(bindRotation(bone.name))
        this.eases.push({ bone, rest, amount: bone.name.startsWith('thumb') ? 0.25 : 0.45 })
      }
    }
    add('spine_03', [1, 0, 0], -3 * degrees)
  }

  apply(weight: number) {
    if (weight <= 0.001) return
    for (const { bone } of [...this.turns, ...this.eases]) {
      if (!this.saved.has(bone)) this.saved.set(bone, bone.quaternion.clone())
    }
    for (const { bone, axis, angle } of this.turns) bone.quaternion.premultiply(this.turn.setFromAxisAngle(axis, angle * weight))
    for (const { bone, rest, amount } of this.eases) bone.quaternion.slerp(rest, amount * weight)
  }

  /** Puts back the clip's own pose. */
  restore() {
    for (const [bone, rotation] of this.saved) bone.quaternion.copy(rotation)
    this.saved.clear()
  }
}

import RAPIER from '@dimforge/rapier3d-compat'
import { MathUtils, Matrix4, Quaternion, Vector3, type Object3D } from 'three'
import type { Vec3 } from '../../../packages/shared/movement/math'
import type { RagdollWorld } from './ragdoll-world'

type Shape =
  | { end: string; radius: number; extension?: number }
  | { halfSize: readonly [number, number, number] }
  | { radius: number; offset: readonly [number, number, number] }

interface Segment {
  bone: string
  mass: number
  shape: Shape
}

// In hierarchy order, using the pilot.glb skin in metres.
const segments: readonly Segment[] = [
  { bone: 'pelvis', mass: 5.2, shape: { halfSize: [0.16, 0.115, 0.105] } },
  { bone: 'spine_01', mass: 6.2, shape: { end: 'neck_01', radius: 0.17 } },
  { bone: 'Head', mass: 1.3, shape: { radius: 0.13, offset: [0, 0.095, 0.018] } },
  { bone: 'upperarm_l', mass: 1.5, shape: { end: 'lowerarm_l', radius: 0.077 } },
  { bone: 'lowerarm_l', mass: 1.1, shape: { end: 'hand_l', radius: 0.064, extension: 0.045 } },
  { bone: 'upperarm_r', mass: 1.5, shape: { end: 'lowerarm_r', radius: 0.077 } },
  { bone: 'lowerarm_r', mass: 1.1, shape: { end: 'hand_r', radius: 0.064, extension: 0.045 } },
  { bone: 'thigh_l', mass: 3.1, shape: { end: 'calf_l', radius: 0.11 } },
  { bone: 'calf_l', mass: 2, shape: { end: 'foot_l', radius: 0.085, extension: 0.055 } },
  { bone: 'thigh_r', mass: 3.1, shape: { end: 'calf_r', radius: 0.11 } },
  { bone: 'calf_r', mass: 2, shape: { end: 'foot_r', radius: 0.085, extension: 0.055 } },
]

interface Joint {
  parent: string
  child: string
  anchor?: string
  flexion?: number
  stiffness?: number
}

const joints: readonly Joint[] = [
  { parent: 'pelvis', child: 'spine_01', stiffness: 7 },
  { parent: 'spine_01', child: 'Head', anchor: 'neck_01', stiffness: 5 },
  { parent: 'spine_01', child: 'upperarm_l' },
  { parent: 'upperarm_l', child: 'lowerarm_l', flexion: 2.55 },
  { parent: 'spine_01', child: 'upperarm_r' },
  { parent: 'upperarm_r', child: 'lowerarm_r', flexion: 2.55 },
  { parent: 'pelvis', child: 'thigh_l' },
  { parent: 'thigh_l', child: 'calf_l', flexion: 2.4 },
  { parent: 'pelvis', child: 'thigh_r' },
  { parent: 'thigh_r', child: 'calf_r', flexion: 2.4 },
]

const collisionGroups = 0x0002_0003
const up = new Vector3(0, 1, 0)
const worldPosition = new Vector3()
const worldRotation = new Quaternion()
const parentPosition = new Vector3()
const parentRotation = new Quaternion()
const parentScale = new Vector3()
const inverseParent = new Matrix4()

interface Binding {
  bone: Object3D
  body: RAPIER.RigidBody
  positionOffset: Vector3
  rotationOffset: Quaternion
  animatedPosition: Vector3
  animatedRotation: Quaternion
  direction?: Vector3
}

export class Ragdoll {
  private readonly bindings = new Map<string, Binding>()
  private readonly originOffset: Vector3
  private readonly animatedOrigin: Vector3
  readonly position = new Vector3()

  constructor(private readonly root: Object3D, private readonly physics: RagdollWorld, velocity: Vec3) {
    // Resolve the loaded rig before allocating anything in Rapier.
    const bones = new Map<string, Object3D>()
    for (const { bone, shape } of segments) {
      bones.set(bone, this.findBone(bone))
      if ('end' in shape) bones.set(shape.end, this.findBone(shape.end))
    }
    for (const { anchor } of joints) if (anchor) bones.set(anchor, this.findBone(anchor))

    root.updateWorldMatrix(true, true)
    this.animatedOrigin = root.position.clone()
    // Sharing an initial frame gives the hinges a zero angle in the captured pose.
    const rotation = root.getWorldQuaternion(new Quaternion())
    const inverse = rotation.clone().invert()
    try {
      for (const { bone, shape, mass } of segments) {
        const object = bones.get(bone)!
        const start = object.getWorldPosition(new Vector3())
        const boneRotation = object.getWorldQuaternion(new Quaternion())
        const center = start.clone()
        let direction: Vector3 | undefined
        let collider: RAPIER.ColliderDesc
        if ('end' in shape) {
          direction = bones.get(shape.end)!.getWorldPosition(new Vector3()).sub(start)
          const length = direction.length() + (shape.extension ?? 0)
          direction.normalize()
          center.addScaledVector(direction, length / 2)
          collider = RAPIER.ColliderDesc.capsule(Math.max(0.01, length / 2 - shape.radius), shape.radius)
            .setRotation(new Quaternion().setFromUnitVectors(up, direction).premultiply(inverse))
        } else if ('halfSize' in shape) {
          collider = RAPIER.ColliderDesc.roundCuboid(...shape.halfSize, 0.025)
            .setRotation(boneRotation.clone().premultiply(inverse))
        } else {
          center.add(new Vector3(...shape.offset).applyQuaternion(boneRotation))
          collider = RAPIER.ColliderDesc.ball(shape.radius)
        }
        const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(center.x, center.y, center.z).setRotation(rotation)
          .setLinvel(velocity.x, velocity.y, velocity.z)
          .setLinearDamping(0.24).setAngularDamping(1.5).setCcdEnabled(true))
        this.bindings.set(bone, {
          bone: object, body, direction,
          positionOffset: start.sub(center).applyQuaternion(inverse),
          rotationOffset: boneRotation.premultiply(inverse),
          animatedPosition: object.position.clone(),
          animatedRotation: object.quaternion.clone(),
        })
        physics.world.createCollider(collider.setMass(mass).setCollisionGroups(collisionGroups)
          .setFriction(0.75).setRestitution(0.02), body)
      }

      for (const { parent, child, anchor, flexion, stiffness } of joints) {
        const a = this.bindings.get(parent)!
        const b = this.bindings.get(child)!
        const point = bones.get(anchor ?? child)!.getWorldPosition(new Vector3())
        const fromA = point.clone().sub(a.body.translation()).applyQuaternion(inverse)
        const fromB = point.sub(b.body.translation()).applyQuaternion(inverse)
        if (flexion !== undefined) {
          // In this skin, +X turns the forearm forward and the shin backward.
          const axis = new Vector3(1, 0, 0).applyQuaternion(b.bone.getWorldQuaternion(worldRotation))
          const bend = a.direction!.angleTo(b.direction!)
          const signedBend = Math.sign(worldPosition.crossVectors(a.direction!, b.direction!).dot(axis)) * bend
          const hinge = physics.world.createImpulseJoint(
            RAPIER.JointData.revolute(fromA, fromB, axis.applyQuaternion(inverse)), a.body, b.body, true,
          ) as RAPIER.RevoluteImpulseJoint
          hinge.setLimits(Math.min(0, -0.12 - signedBend), Math.max(0, flexion - signedBend))
          hinge.setContactsEnabled(false)
        } else {
          const joint = physics.world.createImpulseJoint(
            RAPIER.JointData.spherical(fromA, fromB), a.body, b.body, true,
          ) as RAPIER.SphericalImpulseJoint
          joint.setContactsEnabled(false)
          if (stiffness !== undefined) {
            for (const axis of [RAPIER.JointAxis.AngX, RAPIER.JointAxis.AngY, RAPIER.JointAxis.AngZ]) {
              joint.configureMotorPosition(axis, 0, stiffness, 1)
            }
          }
        }
      }
    } catch (error) {
      this.dispose()
      throw error
    }

    this.readPosition()
    this.originOffset = root.getWorldPosition(new Vector3()).sub(this.position)
    const pelvis = this.bindings.get('pelvis')!.body
    pelvis.applyTorqueImpulse({
      x: MathUtils.randFloatSpread(0.46), y: MathUtils.randFloatSpread(0.20), z: MathUtils.randFloatSpread(0.46),
    }, true)
  }

  private findBone(name: string) {
    const bone = this.root.getObjectByName(name)
    if (!bone) throw new Error(`Ragdoll bone not found: ${name}`)
    return bone
  }

  private readPosition() {
    const pelvis = this.bindings.get('pelvis')!.body.translation()
    const torso = this.bindings.get('spine_01')!.body.translation()
    this.position.copy(pelvis).lerp(torso, 0.5)
  }

  update() {
    this.readPosition()
    // Keep the model's culling bounds and outline LODs with the moving skeleton.
    this.root.position.copy(this.position).add(this.originOffset)
    this.root.parent?.worldToLocal(this.root.position)
    for (const { bone, body, positionOffset, rotationOffset } of this.bindings.values()) {
      const q = body.rotation()
      worldRotation.set(q.x, q.y, q.z, q.w)
      worldPosition.copy(positionOffset).applyQuaternion(worldRotation).add(body.translation())
      worldRotation.multiply(rotationOffset)

      const parent = bone.parent!
      parent.updateWorldMatrix(true, false)
      parent.matrixWorld.decompose(parentPosition, parentRotation, parentScale)
      bone.position.copy(worldPosition).applyMatrix4(inverseParent.copy(parent.matrixWorld).invert())
      bone.quaternion.copy(parentRotation.invert()).multiply(worldRotation)
    }
    this.root.updateMatrixWorld(true)
  }

  dispose() {
    // Rapier also removes the body's colliders and joints.
    for (const { bone, body, animatedPosition, animatedRotation } of this.bindings.values()) {
      this.physics.world.removeRigidBody(body)
      bone.position.copy(animatedPosition)
      bone.quaternion.copy(animatedRotation)
    }
    this.bindings.clear()
    this.root.position.copy(this.animatedOrigin)
  }
}

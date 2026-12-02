import { FootPlant } from './character/foot-plant'
import type { Vec3 } from '../../packages/shared/movement/math'
import { AnimationMixer, Box3, Group, LoopOnce, MathUtils, Vector3, type Scene, type SkinnedMesh } from 'three'
import { model, animationClips, fitModel, weaponModel } from './assets/models'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { length, flat } from '../../packages/shared/movement/math'

/** George's own embedded Quaternius clips drive the mech silhouette. */
export class MechView {
  readonly root = new Group()
  private readonly body: Group
  private readonly mixer: AnimationMixer
  private readonly actions = new Map<string, ReturnType<AnimationMixer['clipAction']>>()
  private readonly drone = new Group()
  private readonly droneModel = model('drone', true)
  private readonly droneMixer: AnimationMixer
  private readonly droneGun = new Group()
  private readonly gun = weaponModel('launcher')
  private readonly sword = new Group()
  private readonly droneForward = new Vector3(0, 0, -1)
  private readonly droneAim = new Vector3()
  private current = ''
  private yaw = 0
  private time = 0
  private reveal = 0
  private attackFor = 0
  private readonly feet: FootPlant
  private readonly baseHeight: number
  private bank = 0
  private pitch = 0
  private grounded = false
  private fallSpeed = 0
  private impact = 0
  private gunRecoil = 0

  constructor(private readonly scene: Scene) {
    this.body = fitModel(model('mech-george', true), 6.4)
    this.baseHeight = this.body.position.y
    this.feet = new FootPlant(this.body, [
      ['MidLeg.L', 'LowerLeg.L', 'FootBack.L'], ['MidLeg.R', 'LowerLeg.R', 'FootBack.R'],
    ])
    const katana = model('katana')
    const bounds = new Box3().setFromObject(katana, true)
    const bladeHeight = bounds.max.y - bounds.min.y
    const bladeScale = 5.6 / (bladeHeight * this.body.scale.x)
    katana.scale.multiplyScalar(bladeScale)
    katana.position.y -= (bounds.min.y + bladeHeight * 0.13) * bladeScale
    this.sword.add(katana)
    // Keep the blade upright in the mech's grip so it reads clearly at range.
    this.sword.rotation.set(0.12, 0, -0.42)
    this.body.getObjectByName('PalmI.R')?.add(this.sword)
    this.root.add(this.body)
    this.droneModel.scale.setScalar(0.37)
    this.droneModel.rotation.y = Math.PI
    this.drone.add(this.droneModel, this.droneGun)
    this.droneGun.add(this.gun)
    this.droneMixer = new AnimationMixer(this.droneModel)
    this.droneMixer.clipAction(animationClips('drone').find(clip => clip.name === 'Idle')!).play()
    scene.add(this.drone)
    this.mixer = new AnimationMixer(this.body)
    for (const clip of animationClips('mech-george')) {
      const action = this.mixer.clipAction(clip)
      if (clip.name === 'Punch') {
        action.setLoop(LoopOnce, 1)
        action.clampWhenFinished = true
      }
      this.actions.set(clip.name, action)
    }
    scene.add(this.root)
    this.play('Idle')
    this.hide()
  }

  update(operator: Pick<OperatorState, 'position' | 'velocity' | 'aim' | 'health' | 'maxHealth' | 'grounded'>,
    elapsed: number, groundAt?: (position: Vec3) => Vec3 | undefined) {
    this.time += elapsed
    this.root.position.set(operator.position.x, operator.position.y, operator.position.z)
    this.drone.visible = this.root.visible = true
    this.reveal = Math.min(1, this.reveal + elapsed / 0.82)
    this.root.scale.setScalar(0.02 + 0.98 * this.reveal)
    const speed = length(flat(operator.velocity))
    const desired = operator.aim.yaw + Math.PI
    this.yaw += Math.atan2(Math.sin(desired - this.yaw), Math.cos(desired - this.yaw)) * (1 - Math.exp(-elapsed * 7))
    this.attackFor = Math.max(0, this.attackFor - elapsed)
    const { velocity, grounded } = operator
    if (grounded && !this.grounded && this.fallSpeed < -2.5) this.impact = Math.min(0.55, -this.fallSpeed * 0.036)
    this.fallSpeed = velocity.y
    this.grounded = grounded
    this.impact = MathUtils.damp(this.impact, 0, 7, elapsed)
    const strafe = Math.cos(desired) * velocity.x - Math.sin(desired) * velocity.z
    this.bank = MathUtils.damp(this.bank, MathUtils.clamp(strafe * 0.012, -0.19, 0.19), 5, elapsed)
    this.pitch = MathUtils.damp(this.pitch, MathUtils.clamp(velocity.y * 0.013 - this.gunRecoil * 0.28, -0.16, 0.16), 7, elapsed)
    this.root.rotation.set(this.pitch, this.yaw, this.bank, 'YXZ')
    if (!this.attackFor) {
      this.play(operator.health <= 0 ? 'Death' : speed > 3.6 ? 'Run' : speed > 0.7 ? 'Walk' : 'Idle')
    }
    this.feet.restore()
    this.mixer.update(elapsed)
    this.body.position.y = this.baseHeight + Math.sin(this.time * 2.2) * (speed < 0.35 ? 0.015 : 0.045) - this.impact
    if (operator.health > 0 && grounded && groundAt && speed < 2.8 && this.reveal > 0.7) {
      this.feet.apply(groundAt, operator.position.y, 0.72, this.impact, 1 - MathUtils.smoothstep(speed, 1.1, 2.8))
    }
    this.droneMixer.update(elapsed)
    const faceX = -Math.sin(operator.aim.yaw)
    const faceZ = -Math.cos(operator.aim.yaw)
    this.drone.position.set(operator.position.x - faceZ * 2.5, operator.position.y + 4.7,
      operator.position.z + faceX * 2.5)
    this.drone.position.y += Math.sin(this.time * 3) * 0.12
    this.droneAim.set(Math.cos(operator.aim.pitch) * faceX, Math.sin(operator.aim.pitch),
      Math.cos(operator.aim.pitch) * faceZ)
    this.drone.quaternion.setFromUnitVectors(this.droneForward, this.droneAim)
    this.gunRecoil *= Math.exp(-elapsed * 20)
    this.gun.position.z = this.gunRecoil
  }

  event(type: 'shot' | 'melee') {
    if (type === 'shot') this.gunRecoil = 0.2
    else {
      this.attackFor = 0.7
      this.play('Punch')
    }
  }

  hide() {
    this.drone.visible = this.root.visible = false
    this.feet.restore()
    this.time = this.reveal = this.attackFor = this.gunRecoil = 0
    this.bank = this.pitch = this.impact = this.fallSpeed = 0
    this.grounded = false
  }

  dispose() {
    this.mixer.stopAllAction()
    this.droneMixer.stopAllAction()
    this.droneMixer.uncacheRoot(this.droneModel)
    this.scene.remove(this.root)
    this.scene.remove(this.drone)
    for (const root of [this.root, this.drone]) {
      root.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) (node as SkinnedMesh).skeleton.dispose() })
    }
  }

  private play(name: string) {
    const action = this.actions.get(name)
    if (!action || this.current === name) return
    this.actions.get(this.current)?.fadeOut(0.16)
    action.reset().setEffectiveWeight(1).fadeIn(0.16).play()
    this.current = name
  }
}

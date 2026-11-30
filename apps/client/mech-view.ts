import { AnimationMixer, Box3, Group, LoopOnce, Mesh, MeshToonMaterial, Vector3, type Scene, type SkinnedMesh } from 'three'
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
  private reveal = 0
  private attackUntil = 0
  private gunRecoil = 0
  private readonly materials: MeshToonMaterial[] = []

  constructor(private readonly scene: Scene) {
    this.body = fitModel(model('mech-george', true), 6.4)
    this.body.traverse(node => {
      if (!(node instanceof Mesh)) return
      const cloneMaterial = (material: MeshToonMaterial) => {
        const copy = material.clone()
        this.materials.push(copy)
        return copy
      }
      node.material = Array.isArray(node.material) ? node.material.map(cloneMaterial) : cloneMaterial(node.material as MeshToonMaterial)
    })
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
    this.root.visible = false
  }

  update(operator: Pick<OperatorState, 'position' | 'velocity' | 'aim' | 'health' | 'maxHealth'>, elapsed: number) {
    this.root.position.set(operator.position.x, operator.position.y, operator.position.z)
    this.root.visible = true
    this.reveal = Math.min(1, this.reveal + elapsed / 0.82)
    this.root.scale.setScalar(0.02 + 0.98 * this.reveal)
    const speed = length(flat(operator.velocity))
    const desired = operator.aim.yaw + Math.PI
    this.yaw += Math.atan2(Math.sin(desired - this.yaw), Math.cos(desired - this.yaw)) * (1 - Math.exp(-elapsed * 7))
    this.root.rotation.y = this.yaw
    if (performance.now() >= this.attackUntil) {
      this.play(operator.health <= 0 ? 'Death' : speed > 3.6 ? 'Run' : speed > 0.7 ? 'Walk' : 'Idle')
    }
    this.mixer.update(elapsed)
    this.body.position.y = Math.sin(performance.now() * 0.0022) * (speed < 0.35 ? 0.015 : 0.045)
    this.droneMixer.update(elapsed)
    const faceX = -Math.sin(operator.aim.yaw)
    const faceZ = -Math.cos(operator.aim.yaw)
    this.drone.position.set(operator.position.x - faceZ * 2.5, operator.position.y + 4.7,
      operator.position.z + faceX * 2.5)
    this.drone.position.y += Math.sin(performance.now() * 0.003) * 0.12
    this.droneAim.set(Math.cos(operator.aim.pitch) * faceX, Math.sin(operator.aim.pitch),
      Math.cos(operator.aim.pitch) * faceZ)
    this.drone.quaternion.setFromUnitVectors(this.droneForward, this.droneAim)
    this.gunRecoil *= Math.exp(-elapsed * 20)
    this.gun.position.z = this.gunRecoil
  }

  event(type: 'shot' | 'melee') {
    if (type === 'shot') this.gunRecoil = 0.2
    else {
      this.attackUntil = performance.now() + 700
      this.play('Punch')
    }
  }

  dispose() {
    this.mixer.stopAllAction()
    this.droneMixer.stopAllAction()
    this.droneMixer.uncacheRoot(this.droneModel)
    this.scene.remove(this.root)
    this.scene.remove(this.drone)
    this.drone.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) (node as SkinnedMesh).skeleton.dispose() })
    this.materials.forEach(material => material.dispose())
  }

  private play(name: string) {
    const action = this.actions.get(name)
    if (!action || this.current === name) return
    this.actions.get(this.current)?.fadeOut(0.16)
    action.reset().setEffectiveWeight(1).fadeIn(0.16).play()
    this.current = name
  }
}

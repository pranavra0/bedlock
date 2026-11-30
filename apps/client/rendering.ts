import {
  BoxGeometry, CircleGeometry, Color, DodecahedronGeometry, Group, MathUtils, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Scene,
} from 'three'
import type { MovementController } from '../../packages/shared/movement/controller'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { ItemDefinition } from '../../packages/shared/items/loadout'
import { flat, length } from '../../packages/shared/movement/math'
import { movementTuning } from '../../packages/shared/movement/tuning'

const box = new BoxGeometry(1, 1, 1)
const helmet = new DodecahedronGeometry(0.255)
const shadow = new CircleGeometry(0.52, 24)
type RunnerPose = Pick<MovementController, 'velocity' | 'height' | 'grounded' | 'sliding' | 'mode'>

function block(parent: Group, material: MeshBasicMaterial | MeshStandardMaterial, x: number, y: number, z: number,
  width: number, height: number, depth: number) {
  const mesh = new Mesh(box, material)
  mesh.position.set(x, y, z)
  mesh.scale.set(width, height, depth)
  parent.add(mesh)
  return mesh
}

function lightMaterial(color: number) {
  return new MeshBasicMaterial({ color })
}

export class Runner {
  readonly body = new Group()
  readonly shadow: Mesh
  private readonly chest = new Group()
  private readonly leftLeg = new Group()
  private readonly rightLeg = new Group()
  private readonly leftArm = new Group()
  private readonly rightArm = new Group()
  private readonly weapon = new Group()
  private readonly attachments = new Map<NonNullable<ItemDefinition['attachment']>, Mesh[]>()
  private readonly visor = lightMaterial(0x9cf5d9)
  private phase = 0
  private bearing = 0
  private recoil = 0
  private swing = 0
  private swingSpeed = 4.5
  private reloading = false
  private reloadPose = 0
  private readonly dashColor = new Color(0xffcc87)
  private readonly idleColor = new Color(0x9cf5d9)
  private readonly suit = new MeshStandardMaterial({ color: 0xb56941, roughness: 0.7 })

  constructor(scene: Scene, faction?: number) {
    const suit = this.suit
    const shell = new MeshStandardMaterial({ color: 0x414461, roughness: 0.82, flatShading: true })
    const trim = new MeshStandardMaterial({ color: 0xd4b088, roughness: 0.66 })
    const head = new Mesh(helmet, shell)
    head.position.y = 1.52
    head.scale.set(0.91, 0.9, 0.93)
    head.rotation.y = Math.PI / 5
    this.chest.add(head)
    block(this.chest, this.visor, 0, 1.55, -0.12, 0.23, 0.045, 0.095)
    block(this.chest, this.visor, 0, 1.54, 0.207, 0.145, 0.032, 0.015)
    block(this.chest, suit, 0, 1.13, 0, 0.46, 0.47, 0.26)
    block(this.chest, shell, 0, 0.83, 0, 0.35, 0.18, 0.25)
    block(this.chest, shell, 0, 1.16, 0.18, 0.29, 0.34, 0.16)
    block(this.chest, this.visor, 0, 1.18, 0.268, 0.16, 0.046, 0.018)
    for (const [side, leg, arm] of [[-1, this.leftLeg, this.leftArm], [1, this.rightLeg, this.rightArm]] as const) {
      leg.position.set(side * 0.12, 0.78, 0)
      block(leg, shell, 0, -0.27, 0, 0.185, 0.54, 0.19)
      block(leg, suit, 0, -0.39, -0.07, 0.19, 0.3, 0.1)
      block(leg, shell, 0, -0.66, -0.055, 0.2, 0.20, 0.32)
      arm.position.set(side * 0.29, 1.28, 0)
      block(arm, trim, 0, -0.05, 0, 0.17, 0.18, 0.23)
      block(arm, suit, 0, -0.24, 0, 0.15, 0.30, 0.16)
      block(arm, shell, 0, -0.43, 0, 0.14, 0.14, 0.16)
      this.chest.add(arm)
      this.body.add(leg)
    }
    this.weapon.position.set(0.31, 1.27, -0.33)
    block(this.weapon, shell, 0, 0, 0, 0.14, 0.15, 0.42)
    block(this.weapon, trim, 0, 0.047, -0.22, 0.085, 0.07, 0.22)
    block(this.weapon, this.visor, 0, 0.081, -0.038, 0.07, 0.03, 0.15)
    block(this.weapon, shell, 0, -0.10, 0, 0.075, 0.19, 0.10)
    const gearLight = lightMaterial(0xa0b9ff)
    this.attachments.set('boots', [
      block(this.leftLeg, gearLight, -0.103, -0.61, -0.06, 0.022, 0.09, 0.22),
      block(this.rightLeg, gearLight, 0.103, -0.61, -0.06, 0.022, 0.09, 0.22),
    ])
    this.attachments.set('pack', [block(this.chest, gearLight, 0.215, 1.19, 0.19, 0.09, 0.30, 0.14)])
    this.attachments.set('armor', [
      block(this.chest, trim, -0.29, 1.29, 0, 0.21, 0.13, 0.24),
      block(this.chest, trim, 0.29, 1.29, 0, 0.21, 0.13, 0.24),
    ])
    this.attachments.set('barrel', [block(this.weapon, lightMaterial(0xffad74), 0, 0.06, -0.37, 0.1, 0.08, 0.07)])
    this.equip([])
    this.chest.add(this.weapon)
    this.body.add(this.chest)
    this.shadow = new Mesh(shadow, new MeshBasicMaterial({
      color: 0x131e1d, transparent: true, opacity: 0.44, depthWrite: false,
    }))
    this.shadow.rotation.x = -Math.PI / 2
    scene.add(this.body, this.shadow)
    this.setFaction(faction)
  }

  setFaction(color?: number) {
    this.idleColor.setHex(color ?? 0x9cf5d9)
    this.suit.color.setHex(color ?? 0xb56941)
    if (color !== undefined) this.suit.color.multiplyScalar(0.62)
  }

  dispose() {
    this.body.removeFromParent()
    this.shadow.removeFromParent()
    const materials = new Set<MeshBasicMaterial | MeshStandardMaterial>()
    const collect = (object: unknown) => {
      if (object instanceof Mesh) {
        for (const material of [object.material].flat()) materials.add(material)
      }
    }
    collect(this.shadow)
    this.body.traverse(collect)
    for (const material of materials) material.dispose()
  }

  fire() { this.recoil = 0.082 }
  melee(heavy: boolean) {
    this.swing = 1
    this.swingSpeed = heavy ? 3.3 : 5.9
  }
  reload(active: boolean) { this.reloading = active }
  resetCombatPose() {
    this.recoil = this.swing = this.reloadPose = 0
    this.reloading = false
  }

  equip(items: readonly ItemDefinition[]) {
    for (const [type, meshes] of this.attachments) {
      const show = items.some(item => item.attachment === type)
      for (const mesh of meshes) mesh.visible = show
    }
  }

  update(position: Vec3, player: RunnerPose, aim: Vec3, elapsed: number,
    cameraDistance: number, alive: boolean, parrying: boolean, charging: boolean) {
    this.body.position.copy(position)
    const horizontal = flat(player.velocity)
    const speed = length(horizontal)
    this.bearing = speed > 0.25 ? Math.atan2(-horizontal.x, -horizontal.z) : Math.atan2(-aim.x, -aim.z)
    const rotation = Math.atan2(Math.sin(this.bearing - this.body.rotation.y), Math.cos(this.bearing - this.body.rotation.y))
    this.body.rotation.y += rotation * (1 - Math.exp(-elapsed * 16))
    this.chest.rotation.y = Math.atan2(-aim.x, -aim.z) - this.body.rotation.y
    const crouch = player.height < movementTuning.standingHeight
    this.body.scale.y = MathUtils.damp(this.body.scale.y, crouch ? 0.65 : 1, 19, elapsed)
    const aimPitch = Math.asin(MathUtils.clamp(aim.y, -1, 1))
    const posture = player.sliding ? -0.35 : speed > 9 ? -0.15 : 0
    this.chest.rotation.x = MathUtils.damp(this.chest.rotation.x, aimPitch + posture, 13, elapsed)
    this.phase += elapsed * speed * 1.85
    const stride = player.grounded && !player.sliding
      ? Math.sin(this.phase) * Math.min(speed / 7, 1) * 0.58
      : 0.3
    this.leftLeg.rotation.x = MathUtils.damp(this.leftLeg.rotation.x, stride, 20, elapsed)
    this.rightLeg.rotation.x = -this.leftLeg.rotation.x
    this.recoil = MathUtils.damp(this.recoil, 0, 30, elapsed)
    this.swing = Math.max(0, this.swing - elapsed * this.swingSpeed)
    this.reloadPose = MathUtils.damp(this.reloadPose, Number(this.reloading), 15, elapsed)
    this.weapon.position.z = -0.33 + this.recoil
    this.weapon.rotation.x = this.reloadPose * -0.48
    this.leftArm.rotation.x = parrying ? 2 : charging ? 0.12 : 0.95 + Math.sin(this.swing * Math.PI) * 1.5
    this.rightArm.rotation.x = 1.48 - this.reloadPose * 0.35
    this.visor.color.copy(player.mode.includes('Dash') || charging ? this.dashColor : this.idleColor)
    this.body.visible = alive && cameraDistance > 1.15
    this.shadow.position.set(position.x, position.y + 0.014, position.z)
    this.shadow.visible = alive && player.grounded
  }
}

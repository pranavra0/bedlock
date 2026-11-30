import {
  BackSide, BoxGeometry, CircleGeometry, Color, DodecahedronGeometry, DynamicDrawUsage, Group, InstancedMesh,
  MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, Scene, Vector3,
} from 'three'
import type { MovementController } from '../../packages/shared/movement/controller'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { ItemDefinition } from '../../packages/shared/items/loadout'
import { flat, length } from '../../packages/shared/movement/math'
import { movementTuning } from '../../packages/shared/movement/tuning'
import { droneMuzzle } from '../../packages/shared/combat/pilot'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'

const box = new BoxGeometry(1, 1, 1)
const helmet = new DodecahedronGeometry(0.255)
const shadow = new CircleGeometry(0.52, 24)
type RunnerPose = Pick<MovementController, 'velocity' | 'height' | 'grounded' | 'sliding' | 'mode'>

const materials = {
  shell: new MeshStandardMaterial({ color: 0x51595d, roughness: 0.82, flatShading: true }),
  suit: new MeshStandardMaterial({ roughness: 0.7 }),
  trim: new MeshStandardMaterial({ color: 0xa3a9aa, roughness: 0.66 }),
  light: new MeshBasicMaterial(),
  outline: new MeshBasicMaterial({ side: BackSide }),
}
type Finish = keyof typeof materials
type RunnerPart = { pose: Object3D; finish: Finish; form: 'box' | 'helmet'; tint?: Color; outline?: boolean }

class RunnerBatches {
  readonly runners = new Set<Runner>()
  private readonly batches = new Map<string, InstancedMesh>()
  private readonly silhouette = new Matrix4()
  private readonly edge = new Color()

  constructor(private readonly scene: Scene) {}

  private batch(finish: Finish, form: RunnerPart['form']) {
    const key = finish + ':' + form
    let mesh = this.batches.get(key)
    if (!mesh) {
      mesh = new InstancedMesh(form === 'box' ? box : helmet, materials[finish], 256)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      this.batches.set(key, mesh)
      this.scene.add(mesh)
    }
    return mesh
  }

  private place(finish: Finish, form: RunnerPart['form'], transform: Matrix4, tint?: Color) {
    const batch = this.batch(finish, form)
    const index = batch.count++
    batch.setMatrixAt(index, transform)
    if (tint) batch.setColorAt(index, tint)
  }

  draw() {
    for (const batch of this.batches.values()) batch.count = 0
    for (const runner of this.runners) {
      if (!runner.body.visible) continue
      runner.body.updateMatrixWorld(true)
      for (const { pose, finish, form, tint, outline } of runner.parts) {
        if (!pose.visible || !pose.parent?.visible) continue
        this.place(finish, form, pose.matrixWorld, tint)
        if (outline && runner.outlined) {
          this.silhouette.copy(pose.matrixWorld).scale(outlineScale)
          this.place('outline', form, this.silhouette, this.edge.copy(runner.factionTint).multiplyScalar(0.29))
        }
      }
    }
    for (const batch of this.batches.values()) {
      batch.instanceMatrix.needsUpdate = true
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true
    }
  }
}

const outlineScale = new Vector3(1.06, 1.055, 1.07)
const actorBatches = new WeakMap<Scene, RunnerBatches>()
const gearLight = new Color(0xaac0c5)
const muzzleLight = new Color(0xffad74)

export function drawRunners(scene: Scene) { actorBatches.get(scene)?.draw() }

export class Runner {
  readonly body = new Group()
  readonly parts: RunnerPart[] = []
  readonly factionTint = new Color()
  private readonly batch: RunnerBatches
  readonly shadow: Mesh<CircleGeometry, MeshBasicMaterial>
  private readonly chest = new Group()
  private readonly leftLeg = new Group()
  private readonly rightLeg = new Group()
  private readonly leftArm = new Group()
  private readonly rightArm = new Group()
  private readonly weapon = new Group()
  private readonly drone = new Group()
  private readonly droneTip: Object3D
  private readonly blade: Object3D
  private readonly exhaust: Object3D[] = []
  private readonly dronePoint = new Vector3()
  private readonly droneLook = new Vector3()
  private droneTime = 0
  pilotWeapon?: PilotWeapon
  private readonly attachments = new Map<NonNullable<ItemDefinition['attachment']>, Object3D[]>()
  private readonly visor = new Color(0xbad2d2)
  private phase = 0
  private bearing = 0
  private recoil = 0
  private swing = 0
  private swingSpeed = 4.5
  private reloading = false
  private reloadPose = 0
  private readonly dashColor = new Color(0xffcc87)
  private readonly idleColor = new Color(0xbad2d2)
  private readonly suit = new Color(0x728084)

  constructor(scene: Scene, faction?: number, public outlined = false) {
    let batch = actorBatches.get(scene)
    if (!batch) {
      batch = new RunnerBatches(scene)
      actorBatches.set(scene, batch)
    }
    this.batch = batch
    batch.runners.add(this)
    const block = (parent: Group, finish: Finish, x: number, y: number, z: number,
      width: number, height: number, depth: number, tint?: Color, outline?: boolean) =>
      this.part(parent, finish, 'box', x, y, z, width, height, depth, tint, outline)
    const head = this.part(this.chest, 'shell', 'helmet', 0, 1.52, 0, 0.91, 0.9, 0.93, undefined, true)
    head.rotation.y = Math.PI / 5
    block(this.chest, 'light', 0, 1.55, -0.12, 0.23, 0.045, 0.095, this.visor)
    block(this.chest, 'light', 0, 1.54, 0.207, 0.145, 0.032, 0.015, this.visor)
    block(this.chest, 'suit', 0, 1.13, 0, 0.46, 0.47, 0.26, this.suit, true)
    block(this.chest, 'shell', 0, 0.83, 0, 0.35, 0.18, 0.25)
    block(this.chest, 'shell', 0, 1.16, 0.18, 0.29, 0.34, 0.16)
    block(this.chest, 'light', 0, 1.18, 0.268, 0.16, 0.046, 0.018, this.visor)
    for (const [side, leg, arm] of [[-1, this.leftLeg, this.leftArm], [1, this.rightLeg, this.rightArm]] as const) {
      leg.position.set(side * 0.12, 0.78, 0)
      block(leg, 'shell', 0, -0.27, 0, 0.185, 0.54, 0.19)
      block(leg, 'suit', 0, -0.39, -0.07, 0.19, 0.3, 0.1, this.suit)
      block(leg, 'shell', 0, -0.66, -0.055, 0.2, 0.20, 0.32)
      this.exhaust.push(block(leg, 'light', 0, -0.64, 0.22, 0.08, 0.08, 0.28, muzzleLight))
      arm.position.set(side * 0.29, 1.28, 0)
      block(arm, 'trim', 0, -0.05, 0, 0.17, 0.18, 0.23)
      block(arm, 'suit', 0, -0.24, 0, 0.15, 0.30, 0.16, this.suit)
      block(arm, 'shell', 0, -0.43, 0, 0.14, 0.14, 0.16)
      this.chest.add(arm)
      this.body.add(leg)
    }
    this.weapon.position.set(0.31, 1.27, -0.33)
    block(this.weapon, 'shell', 0, 0, 0, 0.14, 0.15, 0.42)
    block(this.weapon, 'trim', 0, 0.047, -0.22, 0.085, 0.07, 0.22)
    block(this.weapon, 'light', 0, 0.081, -0.038, 0.07, 0.03, 0.15, this.visor)
    block(this.weapon, 'shell', 0, -0.10, 0, 0.075, 0.19, 0.10)
    this.attachments.set('boots', [
      block(this.leftLeg, 'light', -0.103, -0.61, -0.06, 0.022, 0.09, 0.22, gearLight),
      block(this.rightLeg, 'light', 0.103, -0.61, -0.06, 0.022, 0.09, 0.22, gearLight),
    ])
    this.attachments.set('pack', [block(this.chest, 'light', 0.215, 1.19, 0.19, 0.09, 0.30, 0.14, gearLight)])
    this.attachments.set('armor', [
      block(this.chest, 'trim', -0.29, 1.29, 0, 0.21, 0.13, 0.24),
      block(this.chest, 'trim', 0.29, 1.29, 0, 0.21, 0.13, 0.24),
    ])
    this.attachments.set('barrel', [block(this.weapon, 'light', 0, 0.06, -0.37, 0.1, 0.08, 0.07, muzzleLight)])
    this.equip([])
    this.chest.add(this.weapon)
    this.body.add(this.chest)
    this.body.add(this.drone)
    this.part(this.drone, 'shell', 'helmet', 0, 0, 0, 1.48, 0.94, 1.38)
    block(this.drone, 'trim', 0, -0.08, -0.18, 0.2, 0.12, 0.24)
    this.droneTip = block(this.drone, 'shell', 0, -0.08, -0.28, 0.1, 0.08, 0.08)
    block(this.drone, 'light', 0, 0.07, -0.21, 0.25, 0.04, 0.05, this.visor)
    this.blade = block(this.leftArm, 'trim', -0.025, -0.75, -0.045, 0.045, 0.76, 0.11)
    this.shadow = new Mesh(shadow, new MeshBasicMaterial({
      color: 0x131e1d, transparent: true, opacity: 0.44, depthWrite: false,
    }))
    this.shadow.rotation.x = -Math.PI / 2
    scene.add(this.shadow)
    this.setFaction(faction)
  }

  setFaction(color?: number) {
    this.idleColor.setHex(color ?? 0xbad2d2)
    this.factionTint.copy(this.idleColor)
    this.suit.setHex(color ?? 0x728084)
    if (color !== undefined) this.suit.multiplyScalar(0.62)
  }

  private part(parent: Group, finish: Finish, form: RunnerPart['form'], x: number, y: number, z: number,
    width: number, height: number, depth: number, tint?: Color, outline?: boolean) {
    const pose = new Object3D()
    pose.position.set(x, y, z)
    pose.scale.set(width, height, depth)
    parent.add(pose)
    this.parts.push({ pose, finish, form, tint, outline })
    return pose
  }

  dispose() {
    this.batch.runners.delete(this)
    this.shadow.removeFromParent()
    this.shadow.material.dispose()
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
    const pilot = Boolean(this.pilotWeapon)
    this.rightArm.rotation.x = pilot ? -this.leftLeg.rotation.x * 0.6 : 1.48 - this.reloadPose * 0.35
    if (pilot) this.leftArm.rotation.x = charging ? -0.5 : -this.rightLeg.rotation.x * 0.6 + Math.sin(this.swing * Math.PI) * 1.8
    this.weapon.visible = !pilot
    this.drone.visible = pilot
    this.blade.visible = pilot
    for (const exhaust of this.exhaust) exhaust.visible = pilot && player.mode === 'Boost'
    if (pilot) {
      this.droneTime += elapsed
      const horizontal = Math.hypot(aim.x, aim.z) || 1
      const length = this.pilotWeapon === 'launcher' ? 0.48 : this.pilotWeapon === 'precision' ? 0.45 : 0.32
      this.droneTip.scale.set(this.pilotWeapon === 'launcher' ? 0.18 : 0.10, 0.09, length - 0.23)
      this.droneTip.position.z = -(0.23 + length) / 2
      this.dronePoint.copy(droneMuzzle(position, player.height, { x: aim.x / horizontal, y: 0, z: aim.z / horizontal }))
        .addScaledVector(aim, -length + this.recoil)
      this.dronePoint.y += Math.sin(this.droneTime * 5) * 0.035 + this.reloadPose * 0.13 + 0.08
      this.droneLook.copy(this.dronePoint).addScaledVector(aim, -1)
      this.body.updateMatrixWorld(true)
      this.drone.position.copy(this.body.worldToLocal(this.dronePoint))
      this.drone.lookAt(this.droneLook)
    }
    this.visor.copy(player.mode.includes('Dash') || player.mode === 'Boost' || charging ? this.dashColor : this.idleColor)
    this.body.visible = alive && cameraDistance > 1.15
    this.shadow.position.set(position.x, position.y + 0.014, position.z)
    this.shadow.visible = alive && player.grounded
  }
}

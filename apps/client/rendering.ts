import {
  AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Color, DirectionalLight, DodecahedronGeometry,
  EquirectangularReflectionMapping, FogExp2,
  GridHelper, Group, InstancedMesh, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry,
  PlaneGeometry, Quaternion, Scene, SRGBColorSpace, TorusGeometry, Vector3, WebGLRenderer,
} from 'three'
import { playground, stations } from '../../packages/content/maps/playground'
import type { MovementController } from '../../packages/shared/movement/controller'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { ItemDefinition } from '../../packages/shared/items/loadout'
import { flat, length } from '../../packages/shared/movement/math'

type Material = MeshBasicMaterial | MeshStandardMaterial
const box = new BoxGeometry(1, 1, 1)

function block(parent: Scene | Group, material: Material, x: number, y: number, z: number,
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

export function makeStage(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65))

  const scene = new Scene()
  scene.background = paintedSky()
  scene.fog = new FogExp2(0x898fbe, 0.016)
  scene.add(new AmbientLight(0xb5baff, 1.65))
  const sun = new DirectionalLight(0xffe5c9, 2.3)
  sun.position.set(-32, 45, 24)
  scene.add(sun)

  const tones = {
    floor: new MeshStandardMaterial({ color: 0x2b304a, roughness: 0.96 }),
    steel: new MeshStandardMaterial({ color: 0x424969, roughness: 0.84 }),
    ramp: new MeshStandardMaterial({ color: 0x535d82, roughness: 0.87 }),
    ledge: new MeshStandardMaterial({ color: 0x625d77, roughness: 0.9 }),
    wall: new MeshStandardMaterial({ color: 0x343957, roughness: 0.89 }),
  }
  const dark = new MeshStandardMaterial({ color: 0x242744, roughness: 0.9 })
  const amber = lightMaterial(0xf3ae73)
  const mint = lightMaterial(0xa1b7f7)
  const stageBlocks = new Group()
  for (const { center, size, rotation, tone } of playground) {
    const structure = new Group()
    structure.position.set(center.x, center.y, center.z)
    if (rotation) structure.quaternion.copy(new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w))
    const { x: w, y: h, z: d } = size
    block(structure, tones[tone], 0, 0, 0, w, h, d)

    if (tone === 'ledge' || tone === 'steel') {
      const trim = tone === 'ledge' ? amber : mint
      block(structure, trim, 0, h / 2 - 0.11, d / 2 + 0.004, w - 0.14, 0.045, 0.012)
      block(structure, dark, 0, h / 2 - 0.245, d / 2 + 0.005, w - 0.14, 0.12, 0.014)
      block(structure, trim, -w / 2 - 0.004, h / 2 - 0.11, 0, 0.012, 0.045, d - 0.14)
    } else if (tone === 'ramp') {
      for (const side of [-1, 1]) {
        block(structure, mint, side * (w / 2 - 0.15), h / 2 + 0.008, 0, 0.06, 0.014, d)
      }
      for (let z = -d / 2 + 0.5; z < d / 2; z += 0.75) {
        block(structure, dark, 0, h / 2 + 0.004, z, w - 0.55, 0.008, 0.035)
      }
    } else if (tone === 'wall') {
      for (const side of [-1, 1]) {
        block(structure, mint, side * (w / 2 + 0.004), h / 2 - 0.25, 0, 0.012, 0.055, d)
        for (let z = -d / 2 + 0.6; z < d / 2; z += 1.95) {
          block(structure, dark, side * (w / 2 + 0.006), 0, z, 0.015, h - 0.82, 0.11)
        }
      }
    }
    stageBlocks.add(structure)
  }

  const grid = new GridHelper(56, 28, 0x606485, 0x4e5270)
  grid.position.set(0, 0.012, -10)
  scene.add(grid)

  const lane = lightMaterial(0xc39670)
  const mutedMint = lightMaterial(0x6977a5)
  for (let z = 10; z > -19; z -= 2) {
    block(stageBlocks, lane, -2.15, 0.018, z, 0.04, 0.012, 1.23)
    block(stageBlocks, lane, 2.15, 0.018, z, 0.04, 0.012, 1.23)
  }
  for (const x of [-26.7, 26.7]) {
    block(stageBlocks, mutedMint, x, 0.019, -10, 0.035, 0.012, 54)
  }
  for (const station of stations) addStation(scene, station)

  const distant = new MeshStandardMaterial({ color: 0x4a4c7e, roughness: 0.96 })
  for (let i = 0; i < 18; i++) {
    const x = (i - 8.5) * 7
    const h = 4 + ((i * 13) % 19)
    const z = -52 - (i % 4) * 4
    block(stageBlocks, distant, x, h / 2 - 4, z, 4 + i % 3, h, 4)
    if (i % 3 === 0) block(stageBlocks, distant, x + 0.8, h - 2.5, z, 0.3, 3, 0.3)
    if (i % 2 === 0) {
      block(stageBlocks, amber, x - 0.6, h - 5.2, z + 2.01, 0.12, 1.4, 0.014)
      block(stageBlocks, amber, x + 0.6, h - 5.2, z + 2.01, 0.12, 1.4, 0.014)
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const x = side * (42 + (i % 3) * 7)
      const z = 28 - i * 7
      const height = 6 + ((i * 11 + side * 3) % 16 + 16) % 16
      block(stageBlocks, distant, x, height / 2 - 5, z, 5 + i % 3, height, 4 + i % 4)
      if (i % 3 === 1) {
        block(stageBlocks, distant, x, height - 4.1, z, 1.5, 2.3, 1.7)
        block(stageBlocks, amber, x - side * 2.8, height - 6.4, z - 0.7, 0.022, 1.15, 0.14)
      }
    }
  }
  batchBlocks(scene, stageBlocks)
  const monument = new Group()
  monument.position.set(0, 16.5, -49)
  monument.rotation.set(0.27, -0.15, -0.42)
  const halo = new Mesh(new TorusGeometry(4.2, 0.19, 6, 16), dark)
  const rim = new Mesh(new TorusGeometry(4.2, 0.035, 5, 16), amber)
  rim.position.z = 0.18
  const crystal = new Mesh(new OctahedronGeometry(1.43), new MeshStandardMaterial({
    color: 0xba839b, emissive: 0xad4b76, emissiveIntensity: 0.7, flatShading: true,
  }))
  crystal.scale.y = 1.67
  monument.add(halo, rim, crystal)
  scene.add(monument)
  const underside = new Mesh(new PlaneGeometry(400, 400), tones.floor)
  underside.rotation.x = -Math.PI / 2
  underside.position.y = -14
  scene.add(underside)
  return { scene, renderer }
}

function batchBlocks(scene: Scene, stage: Group) {
  stage.updateMatrixWorld(true)
  const batches = new Map<Material, Mesh[]>()
  stage.traverse(object => {
    if (!(object instanceof Mesh)) return
    const material = object.material as Material
    const batch = batches.get(material)
    if (batch) batch.push(object)
    else batches.set(material, [object])
  })
  for (const [material, meshes] of batches) {
    const instances = new InstancedMesh(box, material, meshes.length)
    meshes.forEach((mesh, index) => instances.setMatrixAt(index, mesh.matrixWorld))
    instances.computeBoundingSphere()
    scene.add(instances)
  }
}

function paintedSky() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const context = canvas.getContext('2d')!
  const gradient = context.createLinearGradient(0, 0, 0, 128)
  gradient.addColorStop(0, '#535996')
  gradient.addColorStop(0.33, '#777cb4')
  gradient.addColorStop(0.5, '#a3a5c9')
  gradient.addColorStop(0.65, '#9699be')
  gradient.addColorStop(1, '#4b4b71')
  context.fillStyle = gradient
  context.fillRect(0, 0, 256, 128)
  const texture = new CanvasTexture(canvas)
  texture.mapping = EquirectangularReflectionMapping
  texture.colorSpace = SRGBColorSpace
  return texture
}

function addStation(scene: Scene, station: typeof stations[number]) {
  const label = document.createElement('canvas')
  label.width = 512
  label.height = 120
  const context = label.getContext('2d')!
  const accent = '#' + station.color.toString(16).padStart(6, '0')
  context.fillStyle = '#22243b'
  context.fillRect(0, 0, 512, 120)
  context.strokeStyle = accent
  context.lineWidth = 4
  context.strokeRect(3, 3, 506, 114)
  context.fillStyle = accent
  context.fillRect(23, 32, 4, 56)
  context.font = 'bold 41px monospace'
  context.textBaseline = 'middle'
  context.fillText(station.name, 51, 62)
  const texture = new CanvasTexture(label)
  texture.colorSpace = SRGBColorSpace
  const marker = new Mesh(new PlaneGeometry(3.55, 0.83), new MeshBasicMaterial({ map: texture }))
  marker.position.set(station.center.x, 0.76, station.center.z)
  scene.add(marker)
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

  constructor(scene: Scene) {
    const suit = new MeshStandardMaterial({ color: 0xb56941, roughness: 0.7 })
    const shell = new MeshStandardMaterial({ color: 0x414461, roughness: 0.82, flatShading: true })
    const trim = new MeshStandardMaterial({ color: 0xd4b088, roughness: 0.66 })
    const head = new Mesh(new DodecahedronGeometry(0.255), shell)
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
    this.shadow = new Mesh(new CircleGeometry(0.52, 24), new MeshBasicMaterial({
      color: 0x131e1d, transparent: true, opacity: 0.44, depthWrite: false,
    }))
    this.shadow.rotation.x = -Math.PI / 2
    scene.add(this.body, this.shadow)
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

  update(position: Vector3, player: MovementController, aim: Vec3, elapsed: number,
    cameraDistance: number, alive: boolean, parrying: boolean, charging: boolean) {
    this.body.position.copy(position)
    const horizontal = flat(player.velocity)
    const speed = length(horizontal)
    if (speed > 0.25) this.bearing = Math.atan2(-horizontal.x, -horizontal.z)
    const rotation = Math.atan2(Math.sin(this.bearing - this.body.rotation.y), Math.cos(this.bearing - this.body.rotation.y))
    this.body.rotation.y += rotation * (1 - Math.exp(-elapsed * 16))
    this.chest.rotation.y = Math.atan2(-aim.x, -aim.z) - this.body.rotation.y
    const crouch = player.height < player.tuning.standingHeight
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

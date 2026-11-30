import {
  AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Color, DirectionalLight, FogExp2,
  GridHelper, Group, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry,
  PlaneGeometry, Quaternion, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three'
import { playground, stations } from '../../packages/content/maps/playground'
import type { MovementController } from '../../packages/shared/movement/controller'
import type { Vec3 } from '../../packages/shared/movement/math'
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))

  const scene = new Scene()
  scene.background = new Color(0x70837f)
  scene.fog = new FogExp2(0x70837f, 0.018)
  scene.add(new AmbientLight(0xb2cdca, 2.0))
  const sun = new DirectionalLight(0xffe3bc, 2.65)
  sun.position.set(-32, 45, 24)
  scene.add(sun)

  const tones = {
    floor: new MeshStandardMaterial({ color: 0x2b3333, roughness: 0.96 }),
    steel: new MeshStandardMaterial({ color: 0x4c5b5a, roughness: 0.84 }),
    ramp: new MeshStandardMaterial({ color: 0x586764, roughness: 0.87 }),
    ledge: new MeshStandardMaterial({ color: 0x60655d, roughness: 0.9 }),
    wall: new MeshStandardMaterial({ color: 0x384947, roughness: 0.89 }),
  }
  const dark = new MeshStandardMaterial({ color: 0x253432, roughness: 0.9 })
  const amber = lightMaterial(0xe4aa72)
  const mint = lightMaterial(0x75c8ba)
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
    scene.add(structure)
  }

  const grid = new GridHelper(56, 56, 0x53645d, 0x414d47)
  grid.position.set(0, 0.012, -10)
  scene.add(grid)

  const lane = lightMaterial(0x987859)
  const mutedMint = lightMaterial(0x47746d)
  for (let z = 10; z > -19; z -= 2) {
    block(scene, lane, -2.15, 0.018, z, 0.04, 0.012, 1.23)
    block(scene, lane, 2.15, 0.018, z, 0.04, 0.012, 1.23)
  }
  for (const x of [-26.7, 26.7]) {
    block(scene, mutedMint, x, 0.019, -10, 0.035, 0.012, 54)
  }
  for (const station of stations) addStation(scene, station)

  const distant = new MeshStandardMaterial({ color: 0x405350, roughness: 0.96 })
  for (let i = 0; i < 18; i++) {
    const x = (i - 8.5) * 7
    const h = 4 + ((i * 13) % 19)
    const z = -52 - (i % 4) * 4
    block(scene, distant, x, h / 2 - 4, z, 4 + i % 3, h, 4)
    if (i % 3 === 0) block(scene, distant, x + 0.8, h - 2.5, z, 0.3, 3, 0.3)
  }
  const underside = new Mesh(new PlaneGeometry(400, 400), tones.floor)
  underside.rotation.x = -Math.PI / 2
  underside.position.y = -14
  scene.add(underside)
  return { scene, renderer }
}

function addStation(scene: Scene, station: typeof stations[number]) {
  const label = document.createElement('canvas')
  label.width = 512
  label.height = 120
  const context = label.getContext('2d')!
  const accent = '#' + station.color.toString(16).padStart(6, '0')
  context.fillStyle = '#172423'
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
  // Leave the center of the dash lane visually clear.
  if (station.name === 'DASH / SLIDE') marker.position.x += 3.15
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
  private readonly visor = lightMaterial(0x9cf5d9)
  private phase = 0
  private bearing = 0
  private aimBearing = 0
  private readonly dashColor = new Color(0xffcc87)
  private readonly idleColor = new Color(0x9cf5d9)

  constructor(scene: Scene) {
    const suit = new MeshStandardMaterial({ color: 0xb56941, roughness: 0.7 })
    const shell = new MeshStandardMaterial({ color: 0x263637, roughness: 0.82 })
    const trim = new MeshStandardMaterial({ color: 0xd4b088, roughness: 0.66 })
    const head = new Mesh(new OctahedronGeometry(0.26), shell)
    head.position.y = 1.53
    head.scale.set(0.86, 0.9, 0.9)
    head.rotation.y = Math.PI / 4
    this.chest.add(head)
    block(this.chest, this.visor, 0, 1.55, -0.12, 0.23, 0.045, 0.095)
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
    this.body.add(this.chest)
    this.shadow = new Mesh(new CircleGeometry(0.52, 24), new MeshBasicMaterial({
      color: 0x131e1d, transparent: true, opacity: 0.44, depthWrite: false,
    }))
    this.shadow.rotation.x = -Math.PI / 2
    scene.add(this.body, this.shadow)
  }

  update(position: Vector3, player: MovementController, aim: Vec3, elapsed: number, cameraDistance: number) {
    this.body.position.copy(position)
    const horizontal = flat(player.velocity)
    const speed = length(horizontal)
    if (speed > 0.25) this.bearing = Math.atan2(-horizontal.x, -horizontal.z)
    this.aimBearing = Math.atan2(-aim.x, -aim.z)
    const rotation = Math.atan2(Math.sin(this.bearing - this.body.rotation.y), Math.cos(this.bearing - this.body.rotation.y))
    this.body.rotation.y += rotation * (1 - Math.exp(-elapsed * 16))
    const localAim = Math.atan2(Math.sin(this.aimBearing - this.body.rotation.y), Math.cos(this.aimBearing - this.body.rotation.y))
    this.chest.rotation.y = MathUtils.damp(this.chest.rotation.y, localAim, 18, elapsed)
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
    this.leftArm.rotation.x = -this.leftLeg.rotation.x * 0.8
    this.rightArm.rotation.x = this.leftLeg.rotation.x * 0.8
    this.visor.color.copy(player.mode.includes('Dash') ? this.dashColor : this.idleColor)
    this.body.visible = cameraDistance > 1.15
    this.shadow.position.set(position.x, position.y + 0.014, position.z)
    this.shadow.visible = player.grounded
  }
}

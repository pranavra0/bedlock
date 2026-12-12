import {
  CylinderGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Shape, ShapeGeometry, Vector3, type Quaternion, type Scene,
} from 'three'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'
import type { Vec3 } from '../../packages/shared/movement/math'

const brass = new MeshStandardMaterial({ color: 0xffbf55, emissive: 0x592200, emissiveIntensity: 0.24, roughness: 0.34, metalness: 0.4 })
const shotgunRed = new MeshStandardMaterial({ color: 0xd44030, roughness: 0.62 })
const dark = new MeshStandardMaterial({ color: 0x453225, roughness: 0.57 })
const shellGeometry = new CylinderGeometry(0.065, 0.068, 0.24, 10)
const rimGeometry = new CylinderGeometry(0.078, 0.078, 0.037, 10)
const mouthGeometry = new CylinderGeometry(0.052, 0.052, 0.012, 10)
const starShape = new Shape()
for (let index = 0; index < 8; index++) {
  const angle = index * Math.PI / 4
  const radius = index % 2 ? 0.2 : 1
  if (index === 0) starShape.moveTo(radius, 0)
  else starShape.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
}
starShape.closePath()
const starGeometry = new ShapeGeometry(starShape)
const gold = new MeshBasicMaterial({ color: 0xffc45f, toneMapped: false })
const white = new MeshBasicMaterial({ color: 0xfff7ce, toneMapped: false })

interface Fragment {
  root: Group
  velocity: Vector3
  spin: Vector3
  age: number
  life: number
  size: number
  floorGap: number
}

interface Star {
  root: Group
  core: Mesh
  velocity: Vector3
  age: number
  life: number
  size: number
}

type Surface = (point: Vec3, direction: Vec3, distance: number) => { timeOfImpact: number; normal: Vec3 } | undefined

export class ToyEffects {
  private readonly pieces: Fragment[] = []
  private readonly stars: Star[] = []
  private readonly heading = new Vector3()
  private readonly normal = new Vector3()

  constructor(private readonly scene: Scene) {}

  eject(weapon: PilotWeapon, origin: Vec3, aim: Vec3, inherited?: Vec3) {
    const size = { pistol: 1, smg: 0.85, shotgun: 1.58, sniper: 1.72, launcher: 2.1 }[weapon]
    const root = new Group()
    const side = new Vector3(-aim.z, 0, aim.x).normalize()
    root.position.copy(origin).addScaledVector(side, 0.14)
    root.rotation.set(0.35, Math.random() * 3, 0.8)
    const tube = new Mesh(shellGeometry, weapon === 'shotgun' ? shotgunRed : brass)
    const rim = new Mesh(rimGeometry, brass)
    rim.position.y = -0.116
    const mouth = new Mesh(mouthGeometry, dark)
    mouth.position.y = 0.121
    root.add(tube, rim, mouth)
    const velocity = side.multiplyScalar(2.4 + size).addScaledVector(aim, -1.5).setY(2.5 + size)
    if (inherited) velocity.addScaledVector(inherited, 0.32)
    this.fragment(root, velocity, size)
  }

  twinkle(point: Vec3) {
    this.star(point, 2.1, 0.6)
    this.star(new Vector3().copy(point).add(new Vector3(1, 1, 0)), 0.65, 0.44)
  }

  private fragment(root: Group, velocity: Vector3, size: number) {
    if (this.pieces.length >= 120) this.pieces.shift()!.root.removeFromParent()
    root.scale.setScalar(size)
    this.scene.add(root)
    this.pieces.push({ root, velocity, spin: new Vector3(5 + Math.random() * 9, 3, -5 - Math.random() * 6),
      age: 0, size, life: 2.55, floorGap: size * 0.072 })
  }

  private star(point: Vec3, size: number, life: number, velocity = new Vector3()) {
    if (this.stars.length >= 48) this.stars.shift()!.root.removeFromParent()
    const root = new Group()
    const core = new Mesh(starGeometry, white)
    core.position.z = 0.01
    root.add(new Mesh(starGeometry, gold), core)
    root.position.copy(point)
    root.scale.setScalar(0.01)
    this.scene.add(root)
    this.stars.push({ root, core, velocity, age: 0, size, life })
  }

  update(elapsed: number, camera: Quaternion, surface: Surface, clink: (point: Vec3) => void) {
    let clinks = 0
    for (let index = this.pieces.length - 1; index >= 0; index--) {
      const piece = this.pieces[index]
      const { root, velocity, spin } = piece
      piece.age += elapsed
      if (piece.age >= piece.life) {
        root.removeFromParent()
        this.pieces.splice(index, 1)
        continue
      }
      root.scale.setScalar(piece.size * (1 - MathUtils.smoothstep(piece.age, piece.life - 0.2, piece.life)))
      if (velocity.lengthSq() === 0) continue
      const dt = Math.min(elapsed, 0.05)
      if (dt <= 0) continue
      velocity.y -= 19 * dt
      const distance = velocity.length() * dt
      this.heading.copy(velocity).normalize()
      const contact = surface(root.position, this.heading, distance + piece.floorGap)
      if (contact) {
        root.position.addScaledVector(this.heading, Math.max(0, contact.timeOfImpact - piece.floorGap))
        this.normal.copy(contact.normal)
        const incoming = -velocity.dot(this.normal)
        if (incoming > 0) velocity.reflect(this.normal).multiplyScalar(0.48)
        spin.multiplyScalar(0.63)
        if (incoming > 1.8 && clinks < 3) {
          clink(root.position)
          clinks++
        }
        if (contact.normal.y > 0.6 && velocity.lengthSq() < 1.25) {
          root.rotation.x = Math.PI / 2
          velocity.set(0, 0, 0)
          piece.life = piece.age + 2
        }
      } else root.position.addScaledVector(this.heading, distance)
      root.rotation.x += spin.x * dt
      root.rotation.y += spin.y * dt
      root.rotation.z += spin.z * dt
    }
    for (let index = this.stars.length - 1; index >= 0; index--) {
      const star = this.stars[index]
      star.age += elapsed
      const t = star.age / star.life
      if (t >= 1) {
        star.root.removeFromParent()
        this.stars.splice(index, 1)
        continue
      }
      star.root.position.addScaledVector(star.velocity, elapsed)
      star.root.quaternion.copy(camera)
      star.root.rotateZ(t * 0.65)
      star.root.scale.setScalar(star.size * MathUtils.smoothstep(t, 0, 0.15) * (1 - MathUtils.smoothstep(t, 0.2, 1)))
      star.core.scale.setScalar(0.77 + Math.sin(t * 19) * 0.06)
    }
  }

  clear() {
    for (const effect of [...this.pieces, ...this.stars]) effect.root.removeFromParent()
    this.pieces.length = this.stars.length = 0
  }
}

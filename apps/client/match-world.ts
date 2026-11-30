import {
  BufferGeometry, Color, CylinderGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Mesh, MeshBasicMaterial,
  Object3D, OctahedronGeometry, TetrahedronGeometry, TorusGeometry, type Scene,
} from 'three'
import { type MatchState } from '../../packages/shared/match/protocol'
import { vec, type Vec3 } from '../../packages/shared/movement/math'
import { emissionLayer, type EnvironmentMaterials } from './environment/materials'
import { palette } from './environment/palette'
import { factions } from './environment/vesper'

const bands = new TorusGeometry(0.5, 0.026, 5, 12)
const prism = new OctahedronGeometry(0.5)
const shard = new TetrahedronGeometry(0.5)
const coin = new CylinderGeometry(0.5, 0.5, 0.2, 8)

export class MatchWorld {
  private readonly root = new Group()
  private readonly hearts: InstancedMesh
  private readonly halos: InstancedMesh
  private readonly shields: InstancedMesh
  private readonly souls: InstancedMesh
  private readonly restoration: InstancedMesh
  private readonly essence: InstancedMesh
  private readonly relics: InstancedMesh
  private readonly boundary = new Mesh(new CylinderGeometry(1, 1, 14, 96, 1, true),
    new MeshBasicMaterial({ color: palette.hazard, transparent: true, opacity: 0.13, side: DoubleSide, depthWrite: false }))
  private readonly pose = new Object3D()
  private readonly color = new Color()

  constructor(scene: Scene, materials: EnvironmentMaterials) {
    scene.add(this.root)
    const batch = (geometry: BufferGeometry, amount: number, finish: Parameters<EnvironmentMaterials['get']>[0]) => {
      const mesh = new InstancedMesh(geometry, materials.get(finish), amount)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false
      if (materials.emits(finish)) mesh.layers.enable(emissionLayer)
      this.root.add(mesh)
      return mesh
    }
    this.hearts = batch(prism, 8, 'objective')
    this.halos = batch(bands, 16, 'trim')
    this.shields = batch(bands, 8, 'lamp')
    this.souls = batch(coin, 16, 'amber')
    this.restoration = batch(bands, 8, 'objective')
    this.essence = batch(shard, 8, 'objective')
    this.relics = batch(prism, 48, 'relic')
    this.root.visible = false
    this.root.add(this.boundary)
  }

  private place(mesh: InstancedMesh, point: Vec3, size: Vec3, pitch: number, yaw: number, roll: number, color?: number) {
    if (mesh.count >= mesh.instanceMatrix.count) return
    this.pose.position.copy(point)
    this.pose.scale.copy(size)
    this.pose.rotation.set(pitch, yaw, roll)
    this.pose.updateMatrix()
    const index = mesh.count++
    mesh.setMatrixAt(index, this.pose.matrix)
    if (color !== undefined) mesh.setColorAt(index, this.color.setHex(color))
  }

  update(state: MatchState | undefined, now: number) {
    this.root.visible = Boolean(state)
    if (!state) return
    const meshes = [this.hearts, this.halos, this.shields, this.souls, this.restoration, this.essence, this.relics]
    for (const mesh of meshes) mesh.count = 0
    const t = now / 1000
    for (const { seat, patron } of state.seats) {
      if (!patron) continue
      const { color, yaw, patron: p, soul, heal } = factions[seat]
      this.place(this.hearts, vec(p.x, 3.78 + Math.sin(t * 1.7 + seat) * 0.16, p.z),
        vec(2.18, 4.88, 2.18), 0.13, yaw + t * 0.48, 0.09, color)
      this.place(this.halos, vec(p.x, 3.82, p.z), vec(4.2, 4.2, 5.3), 0.22, yaw, 0.16)
      this.place(this.halos, vec(p.x, 2.62, p.z), vec(3.52, 3.52, 4.3), 1.37, yaw + t * 0.3, 0.1)
      if (state.protectedFor > 0) this.place(this.shields, vec(p.x, 4.25, p.z),
        vec(4.04, 4.04, 3.2), -0.24, yaw + t * 0.22, -0.12)
      if (state.status === 'live') {
        this.place(this.souls, vec(soul.x, 0.48 + Math.sin(t * 4) * 0.075, soul.z),
          vec(0.46, 0.46, 0.46), 1.5, t * 1.7, 0)
        this.place(this.restoration, vec(heal.x, heal.y + 0.11, heal.z),
          vec(1.89, 1.89, 0.54), Math.PI / 2, 0, 0, 0x8df0d9)
      }
    }
    for (const { position: p, currency } of state.pickups) {
      const center = vec(p.x, p.y + 0.69 + Math.sin(t * 3 + p.x) * 0.12, p.z)
      if (currency === 'souls') this.place(this.souls, center, vec(0.76, 0.76, 0.76), 1.44, t * 1.8, 0.17)
      else if (currency === 'essence') this.place(this.essence, center, vec(0.79, 0.89, 0.79), 0.24, t * 1.45, 0, 0x8df0d9)
      else this.place(this.relics, center, vec(0.88, 1.41, 0.88), 0.14, t, 0.16)
    }
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    this.boundary.visible = state.radius !== null
    if (state.radius !== null) this.boundary.scale.set(state.radius, 1, state.radius)
  }
}

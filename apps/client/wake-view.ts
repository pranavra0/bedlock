import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage,
  Mesh, MeshBasicMaterial, Vector3, type Scene,
} from 'three'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { Quality } from './environment/palette'

const capacity = 24
const maxPilots = 8
const spacing = 1.05
/** Ribbon half-width at the pilot, tapering to nothing at the tail. */
const ribbonWidth = 0.2
const white = new Color(0xfff5dc)
const colors = [0xff9865, 0x8ed6eb, 0xf4adf5, 0xa7e391, 0xebd383, 0xb6a6ff, 0xebb39b, 0x88edcc]
  .map(hex => new Color(hex))

interface Wake {
  samples: Vector3[]
  count: number
  head: number
  revision: number
  warps?: number
}

export class WakeView {
  private readonly paths = new Map<string, Wake>()
  private readonly point = new Vector3()
  private readonly offset = new Vector3()
  private readonly side = new Vector3()
  private readonly toEye = new Vector3()
  private readonly positions = new BufferAttribute(new Float32Array(maxPilots * capacity * 2 * 3), 3).setUsage(DynamicDrawUsage)
  private readonly colors = new BufferAttribute(new Float32Array(this.positions.array.length), 3).setUsage(DynamicDrawUsage)
  private readonly geometry = new BufferGeometry()
  private readonly ribbon: Mesh

  constructor(scene: Scene, private readonly tier: Quality) {
    this.geometry.setAttribute('position', this.positions).setAttribute('color', this.colors)
    this.geometry.setIndex(new BufferAttribute(new Uint32Array(maxPilots * capacity * 6), 1).setUsage(DynamicDrawUsage))
    this.ribbon = new Mesh(this.geometry, new MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, side: DoubleSide, toneMapped: false, fog: false,
    }))
    this.ribbon.frustumCulled = false
    scene.add(this.ribbon)
  }

  update(actors: readonly PilotViewState[], own: string, eye: Vector3) {
    let used = 0
    let indices = 0
    const triangles = this.geometry.index!
    for (const id of this.paths.keys()) if (!actors.some(actor => actor.id === id)) this.paths.delete(id)
    for (const [index, actor] of actors.entries()) {
      const { id, revision, warps } = actor
      let path = this.paths.get(id)
      if (!path) {
        path = { head: 0, count: 0, revision, warps, samples: Array.from({ length: capacity }, () => new Vector3()) }
        this.paths.set(id, path)
      }
      const charge = actor.titan?.phase === 'charge'
      // A slide throws a ribbon just like flight, hugging the ground.
      const grounded = actor.grounded && !charge && !actor.sliding
      if (path.revision !== revision || path.warps !== warps || actor.health <= 0 || grounded) {
        path.count = 0
        path.revision = revision
        path.warps = warps
      }
      const speed = Math.hypot(actor.velocity.x, actor.velocity.y, actor.velocity.z)
      if (actor.health <= 0 || grounded || speed < (actor.sliding ? 6 : 9)) {
        path.count = 0
        continue
      }
      this.point.copy(actor.position).addScaledVector(this.offset.copy(actor.velocity).normalize(), actor.role === 'mech' ? -1.2 : -0.48)
      this.point.y += actor.sliding ? 0.18 : actor.height * 0.35
      const previous = path.samples[path.head]
      if (!path.count || previous.distanceToSquared(this.point) > spacing * spacing) {
        if (previous.distanceToSquared(this.point) > 16 * 16) path.count = 0
        path.head = (path.head + 1) % capacity
        path.samples[path.head].copy(this.point)
        path.count = Math.min(capacity, path.count + 1)
      }
      const tint = charge || actor.titan?.overdrive ? colors[0] : id === own ? white : colors[index % colors.length]
      const count = Math.min(path.count, this.tier === 'low' ? 14 : capacity)
      if (count < 2) continue
      // One strip per pilot: two vertices per sample, widened across the view so it always reads as a flat painted band.
      const first = used
      for (let segment = 0; segment < count; segment++) {
        const a = path.samples[(path.head - segment + capacity) % capacity]
        // The last sample keeps the previous tangent.
        if (segment + 1 < count) this.offset.subVectors(a, path.samples[(path.head - segment - 1 + capacity) % capacity])
        this.toEye.subVectors(eye, a)
        this.side.crossVectors(this.offset, this.toEye)
        if (this.side.lengthSq() < 1e-6) this.side.set(0, 1, 0)
        this.side.normalize()
        const life = 1 - segment / (count - 1)
        const width = ribbonWidth * (actor.role === 'mech' ? 2.4 : 1) * Math.pow(life, 0.8)
        // Hot white core at the pilot cooling into the pilot's colour; the quad fades to nothing at the tail.
        const heat = life * life
        const r = tint.r + (1 - tint.r) * heat * 0.7
        const g = tint.g + (1 - tint.g) * heat * 0.7
        const bl = tint.b + (1 - tint.b) * heat * 0.7
        const fade = Math.max(0.05, life)
        for (const sign of [-1, 1]) {
          this.positions.setXYZ(used, a.x + sign * this.side.x * width, a.y + sign * this.side.y * width, a.z + sign * this.side.z * width)
          this.colors.setXYZ(used++, r * fade, g * fade, bl * fade)
        }
      }
      for (let segment = 0; segment < count - 1; segment++) {
        const v = first + segment * 2
        triangles.setX(indices++, v); triangles.setX(indices++, v + 1); triangles.setX(indices++, v + 2)
        triangles.setX(indices++, v + 1); triangles.setX(indices++, v + 3); triangles.setX(indices++, v + 2)
      }
    }
    this.ribbon.visible = used > 0
    this.geometry.setDrawRange(0, indices)
    if (used) {
      this.positions.needsUpdate = this.colors.needsUpdate = triangles.needsUpdate = true
    }
  }
}

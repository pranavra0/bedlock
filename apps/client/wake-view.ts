import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage,
  LineBasicMaterial, LineSegments, Vector3, type Scene,
} from 'three'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { Quality } from './environment/palette'

const capacity = 24
const maxPilots = 8
const spacing = 1.05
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
  private readonly positions = new BufferAttribute(new Float32Array(maxPilots * capacity * 4 * 3), 3).setUsage(DynamicDrawUsage)
  private readonly colors = new BufferAttribute(new Float32Array(this.positions.array.length), 3).setUsage(DynamicDrawUsage)
  private readonly geometry = new BufferGeometry()
  private readonly line: LineSegments

  constructor(scene: Scene, private readonly tier: Quality) {
    this.geometry.setAttribute('position', this.positions).setAttribute('color', this.colors)
    this.line = new LineSegments(this.geometry, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.82, depthWrite: false }))
    this.line.frustumCulled = false
    scene.add(this.line)
  }

  update(actors: readonly PilotViewState[], own: string) {
    let used = 0
    for (const id of this.paths.keys()) if (!actors.some(actor => actor.id === id)) this.paths.delete(id)
    for (const [index, actor] of actors.entries()) {
      const { id, revision, warps } = actor
      let path = this.paths.get(id)
      if (!path) {
        path = { head: 0, count: 0, revision, warps, samples: Array.from({ length: capacity }, () => new Vector3()) }
        this.paths.set(id, path)
      }
      const charge = actor.titan?.phase === 'charge'
      const grounded = actor.grounded && !charge
      if (path.revision !== revision || path.warps !== warps || actor.health <= 0 || grounded) {
        path.count = 0
        path.revision = revision
        path.warps = warps
      }
      const speed = Math.hypot(actor.velocity.x, actor.velocity.y, actor.velocity.z)
      if (actor.health <= 0 || grounded || speed < 9) {
        path.count = 0
        continue
      }
      this.point.copy(actor.position).addScaledVector(this.offset.copy(actor.velocity).normalize(), actor.role === 'mech' ? -1.2 : -0.48)
      this.point.y += actor.height * 0.35
      const previous = path.samples[path.head]
      if (!path.count || previous.distanceToSquared(this.point) > spacing * spacing) {
        if (previous.distanceToSquared(this.point) > 16 * 16) path.count = 0
        path.head = (path.head + 1) % capacity
        path.samples[path.head].copy(this.point)
        path.count = Math.min(capacity, path.count + 1)
      }
      const tint = charge || actor.titan?.overdrive ? colors[0] : id === own ? white : colors[index % colors.length]
      const count = Math.min(path.count - 1, this.tier === 'low' ? 13 : capacity - 1)
      for (let segment = 0; segment < count; segment++) {
        const a = path.samples[(path.head - segment + capacity) % capacity]
        const b = path.samples[(path.head - segment - 1 + capacity) % capacity]
        const ink = Math.max(0.14, 1 - segment / (count + 1))
        for (const sign of [-1, 1]) {
          this.positions.setXYZ(used, a.x + sign * 0.17, a.y, a.z)
          this.colors.setXYZ(used++, tint.r * ink, tint.g * ink, tint.b * ink)
          this.positions.setXYZ(used, b.x + sign * 0.17, b.y, b.z)
          this.colors.setXYZ(used++, tint.r * ink, tint.g * ink, tint.b * ink)
        }
      }
    }
    this.line.visible = used > 0
    this.geometry.setDrawRange(0, used)
    if (used) {
      this.positions.needsUpdate = this.colors.needsUpdate = true
    }
  }
}

import { Group, Mesh, MeshBasicMaterial, SphereGeometry, TorusGeometry, type Scene } from 'three'
import { gallery, gates as gateRun } from '../../packages/content/match/finals'
import type { ArenaMap } from '../../packages/content/maps/arena'
import type { FinalState } from '../../packages/shared/match/ffa'

/**
 * Plain markers for the finals (rough MVP, docs/match-flow-plan.md §2): a ring for each Gate Run gate, the local
 * pilot's next gate lit, and a ball for each Gunbot Gallery target, gold ones gold. The courses themselves are stage
 * solids (`environment/courses.ts`).
 */
export class FinalView {
  private readonly group = new Group()
  private readonly rings = new Map<string, Mesh[]>()
  private readonly targets = new Map<string, Mesh>()
  private readonly dim = new MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.35, depthWrite: false })
  private readonly lit = new MeshBasicMaterial({ color: 0xfff27a, transparent: true, opacity: 0.9, depthWrite: false })
  private readonly plain = new MeshBasicMaterial({ color: 0xff6b6b })
  private readonly gold = new MeshBasicMaterial({ color: 0xffd23f })
  private readonly ball = new SphereGeometry(gallery.radius, 16, 12)

  constructor(scene: Scene, map: ArenaMap) {
    scene.add(this.group)
    const venues = map.finals
    for (const [id, venue, radius] of [['gates', venues?.gates, gateRun.radius]] as const) {
      if (!venue) continue
      const geometry = new TorusGeometry(radius, 0.18, 8, 48)
      this.rings.set(id, venue.gates.map((gate, index) => {
        const ring = new Mesh(geometry, this.dim)
        ring.position.set(gate.x, gate.y, gate.z)
        // Face the ring along the course: from the previous gate (or the start) toward this one.
        const from = venue.gates[index - 1] ?? venue.seats[0].spawn
        ring.lookAt(gate.x * 2 - from.x, gate.y, gate.z * 2 - from.z)
        ring.visible = false
        this.group.add(ring)
        return ring
      }))
    }
  }

  update(state: FinalState | undefined, active: boolean, self: string) {
    const rank = state?.ranking.find(entry => entry.id === self)
    for (const [id, rings] of this.rings) {
      const shown = active && state?.id === id
      rings.forEach((ring, index) => {
        ring.visible = shown
        ring.material = index === (rank?.gate ?? 0) ? this.lit : this.dim
      })
    }
    const live = new Set<string>()
    for (const target of active && state?.targets || []) {
      live.add(target.id)
      let mesh = this.targets.get(target.id)
      if (!mesh) {
        mesh = new Mesh(this.ball, target.gold ? this.gold : this.plain)
        if (target.gold) mesh.scale.setScalar(1.2)
        this.targets.set(target.id, mesh)
        this.group.add(mesh)
      }
      mesh.position.set(target.position.x, target.position.y, target.position.z)
    }
    for (const [id, mesh] of this.targets) {
      if (live.has(id)) continue
      this.group.remove(mesh)
      this.targets.delete(id)
    }
  }
}

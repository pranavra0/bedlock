import { CanvasTexture, Group, Mesh, MeshBasicMaterial, SphereGeometry, Sprite, SpriteMaterial, TorusGeometry, type Scene } from 'three'
import { gallery, gates as gateRun } from '../../packages/content/match/finals'
import type { ArenaMap } from '../../packages/content/maps/arena'
import type { FinalState } from '../../packages/shared/match/ffa'
import type { Vec3 } from '../../packages/shared/movement/math'

/**
 * Plain markers for the finals (rough MVP, docs/match-flow-plan.md §2): a ring for each Gate Run gate, the local
 * pilot's next gate lit, a ball for each Gunbot Gallery target, gold ones gold, and a percent tag over each rival in
 * Sumo. The courses themselves are stage solids (`environment/courses.ts`).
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
  private readonly tags = new Map<string, { sprite: Sprite; canvas: HTMLCanvasElement; texture: CanvasTexture; shown: number }>()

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

  /** Sumo: each rival's percent as a small tag over its head, reddening as it climbs. */
  percents(pilots: readonly { id: string; position: Vec3; percent?: number; health: number }[]) {
    const live = new Set<string>()
    for (const pilot of pilots) {
      if (pilot.percent === undefined || pilot.health <= 0) continue
      live.add(pilot.id)
      let tag = this.tags.get(pilot.id)
      if (!tag) {
        const canvas = document.createElement('canvas')
        canvas.width = 128
        canvas.height = 64
        const texture = new CanvasTexture(canvas)
        const sprite = new Sprite(new SpriteMaterial({ map: texture, depthTest: false, transparent: true }))
        sprite.scale.set(1.6, 0.8, 1)
        sprite.renderOrder = 10
        tag = { sprite, canvas, texture, shown: -1 }
        this.tags.set(pilot.id, tag)
        this.group.add(sprite)
      }
      if (tag.shown !== pilot.percent) {
        tag.shown = pilot.percent
        const context = tag.canvas.getContext('2d')!
        context.clearRect(0, 0, 128, 64)
        context.font = 'bold 44px sans-serif'
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        context.lineWidth = 6
        context.strokeStyle = '#1b1020'
        context.fillStyle = `hsl(${Math.max(0, 55 - pilot.percent * 0.4)} 100% ${Math.max(55, 92 - pilot.percent * 0.25)}%)`
        context.strokeText(pilot.percent + '%', 64, 34)
        context.fillText(pilot.percent + '%', 64, 34)
        tag.texture.needsUpdate = true
      }
      tag.sprite.position.set(pilot.position.x, pilot.position.y + 2.6, pilot.position.z)
    }
    for (const [id, tag] of this.tags) {
      if (live.has(id)) continue
      this.group.remove(tag.sprite)
      tag.texture.dispose()
      tag.sprite.material.dispose()
      this.tags.delete(id)
    }
  }
}

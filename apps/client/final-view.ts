import { BoxGeometry, EdgesGeometry, LineBasicMaterial, LineSegments, CanvasTexture, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry, Sprite, SpriteMaterial, TorusGeometry, type Scene } from 'three'
import { colosseum } from '../../packages/content/maps/courses/colosseum'
import { salvage, gates as gateRun } from '../../packages/content/match/finals'
import type { ArenaMap } from '../../packages/content/maps/arena'
import type { FinalState } from '../../packages/shared/match/ffa'
import type { Vec3 } from '../../packages/shared/movement/math'

function depotLabel() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#093238'
  ctx.fillRect(0, 0, 256, 64)
  ctx.fillStyle = '#69ffe0'
  ctx.font = 'bold 40px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('▼ DEPOT', 128, 47)
  const label = new Sprite(new SpriteMaterial({ map: new CanvasTexture(canvas), depthTest: false, depthWrite: false }))
  label.scale.set(5, 1.25, 1)
  label.renderOrder = 9
  return label
}

function salvageMarkers() {
  const group = new Group()
  const { min, max } = colosseum.box
  const volume = new BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z)
  const edge = new LineBasicMaterial({ color: 0xff6045 })
  const fence = new LineSegments(new EdgesGeometry(volume), edge)
  fence.position.set((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2)
  group.add(fence)
  const stripe = fence.clone()
  stripe.scale.y = 0.01
  stripe.position.y = colosseum.depots[0].y + 1
  group.add(stripe)
  volume.dispose()
  const ring = new TorusGeometry(salvage.depotRadius, 0.13, 8, 48)
  const mint = new MeshBasicMaterial({ color: 0x43ffbd })
  for (const depot of colosseum.depots) {
    const label = depotLabel()
    label.position.set(depot.x, depot.y + salvage.depotHeight + 1, depot.z)
    group.add(label)
    for (const height of [0.15, salvage.depotHeight]) {
      const hoop = new Mesh(ring, mint)
      hoop.rotation.x = Math.PI / 2
      hoop.position.set(depot.x, depot.y + height, depot.z)
      group.add(hoop)
    }
  }
  return group
}

export class FinalView {
  private readonly decks: { group: Group; material: MeshStandardMaterial; droppedAt?: number }[] = []
  private readonly group = new Group()
  private readonly rings = new Map<string, Mesh[]>()
  private readonly markers = salvageMarkers()
  private readonly targets = new Map<string, Mesh>()
  private readonly dim = new MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.35, depthWrite: false })
  private readonly lit = new MeshBasicMaterial({ color: 0xfff27a, transparent: true, opacity: 0.9, depthWrite: false })
  private readonly plain = new MeshBasicMaterial({ color: 0x93eaff })
  private readonly gold = new MeshBasicMaterial({ color: 0xffd23f })
  private readonly crystal = new OctahedronGeometry(0.55)
  private readonly tags = new Map<string, { sprite: Sprite; canvas: HTMLCanvasElement; texture: CanvasTexture; shown: number }>()

  constructor(scene: Scene, map: ArenaMap) {
    this.markers.visible = false
    this.group.add(this.markers)
    scene.add(this.group)
    const venues = map.finals
    for (const [index, panels] of (venues?.lastStand?.rings ?? []).entries()) {
      const material = new MeshStandardMaterial({ color: index % 2 ? 0x506980 : 0x41566c, roughness: 0.75 })
      const seam = new LineBasicMaterial({ color: 0x90e1ef })
      const group = new Group()
      for (const { center, size } of panels) {
        const panel = new Mesh(new BoxGeometry(size.x, size.y, size.z), material)
        panel.position.copy(center)
        panel.add(new LineSegments(new EdgesGeometry(panel.geometry), seam))
        panel.receiveShadow = true
        group.add(panel)
      }
      this.group.add(group)
      this.decks.push({ group, material })
    }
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
    const fallen = state?.collapse?.fallen ?? 0
    const now = performance.now() / 1000
    for (const [index, deck] of this.decks.entries()) {
      const warning = active && index === fallen && state?.collapse?.warning
      const { group, material } = deck
      material.emissive.setHex(warning ? 0xff430d : 0)
      if (warning) material.emissiveIntensity = 0.55 + 0.35 * Math.sin(now * 12)
      if (index < fallen) deck.droppedAt ??= now
      else deck.droppedAt = undefined
      const age = deck.droppedAt === undefined ? 0 : now - deck.droppedAt
      group.visible = age < 1.2
      if (group.visible) group.position.y = -24 * age * age
    }
    this.markers.visible = active && state?.id === 'salvage'
    const rank = state?.ranking.find(entry => entry.id === self)
    for (const [id, rings] of this.rings) {
      const shown = active && state?.id === id
      rings.forEach((ring, index) => {
        ring.visible = shown
        ring.material = index === (rank?.gate ?? 0) ? this.lit : this.dim
      })
    }
    const live = new Set<string>()
    for (const target of active && state?.salvage || []) {
      live.add(target.id)
      let mesh = this.targets.get(target.id)
      if (!mesh) {
        mesh = new Mesh(this.crystal, target.value === salvage.points.high ? this.gold : this.plain)
        if (target.value === salvage.points.high) mesh.scale.setScalar(1.6)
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

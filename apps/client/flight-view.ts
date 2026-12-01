import { BufferGeometry, ConeGeometry, Group, LineBasicMaterial, LineSegments, MathUtils, Mesh, MeshBasicMaterial,
  OctahedronGeometry, PlaneGeometry, RingGeometry, Vector3, type Scene } from 'three'
import type { PilotProjectile } from '../../packages/shared/combat/pilot'
import type { BotReport, Loot, ProgressEvent, SupplyDelivery, SupplyState } from '../../packages/shared/match/ffa'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { fitModel, model, weaponModel } from './assets/models'
import { DropshipView, supplyCapsuleModel } from './dropship-view'

const ring = new RingGeometry(0.48, 0.51, 32)
ring.rotateX(-Math.PI / 2)
const healthRail = new PlaneGeometry(0.88, 0.043)
const rocketShape = new ConeGeometry(0.10, 0.38, 7)
const exhaustShape = new ConeGeometry(0.12, 0.68, 7)
const rocketShell = new MeshBasicMaterial({ color: 0xffdfb0 })
const rocketTrail = new MeshBasicMaterial({ color: 0xff8149, transparent: true, opacity: 0.64, depthWrite: false })
const chip = new OctahedronGeometry(0.20)
const chipMaterial = new MeshBasicMaterial({ color: 0x8bdee9 })
const colors = {
  chip: new MeshBasicMaterial({ color: 0x77cbe6 }), credits: new MeshBasicMaterial({ color: 0xd9ad64 }),
  health: new MeshBasicMaterial({ color: 0x8bb778 }), weapon: new MeshBasicMaterial({ color: 0xddaa7e }),
}
const capsuleMaterial = new MeshBasicMaterial({ color: 0xd6b67c })
const rangeMaterial = new MeshBasicMaterial({ color: 0x413f38 })

export class FlightView {
  private readonly loot = new Map<number, { root: Group; model: Group }>()
  private readonly capsules = new Map<string, { root: Group; shell: Group; marker: Group; health: Mesh }>()
  private readonly ships = new Map<string, DropshipView>()
  private readonly rockets: Group[] = []
  private readonly bursts = Array.from({ length: 5 }, () => {
    const ringMesh = new Mesh(ring, new MeshBasicMaterial({ color: 0xe7b877, transparent: true, depthWrite: false }))
    ringMesh.visible = false
    return { mesh: ringMesh, remaining: 0 }
  })
  private readonly up = new Vector3(0, 1, 0)
  private readonly direction = new Vector3()
  private readonly route = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xe5c58b }))
  private lastRoutes?: readonly BotReport[]
  private nextBurst = 0

  constructor(private readonly scene: Scene) {
    scene.add(this.route, ...this.bursts.map(({ mesh }) => mesh))
    this.route.visible = false
  }

  routes(bots?: readonly BotReport[]) {
    this.route.visible = Boolean(bots?.length)
    if (!bots?.length || bots === this.lastRoutes) return
    this.lastRoutes = bots
    const points: Vector3[] = []
    for (const bot of bots) {
      let from = bot.position
      for (const { position } of bot.route) {
        points.push(new Vector3(from.x, from.y + 0.25, from.z), new Vector3(position.x, position.y + 0.25, position.z))
        from = position
      }
    }
    if (points.length !== this.route.geometry.getAttribute('position')?.count) {
      this.route.geometry.dispose()
      this.route.geometry = new BufferGeometry().setFromPoints(points)
    } else this.route.geometry.setFromPoints(points)
    if (points.length) this.route.geometry.computeBoundingSphere()
  }

  event(event: ProgressEvent) {
    if (event.type !== 'supplyArrival' && event.type !== 'supplyBreak') return
    const burst = this.bursts[this.nextBurst++ % this.bursts.length]
    burst.remaining = 0.48
    burst.mesh.position.copy(event.position)
    burst.mesh.position.y += 0.05
  }

  deliveries(deliveries: readonly SupplyDelivery[], now: number, advance: number, elapsed: number) {
    for (const [id, ship] of this.ships) {
      if (deliveries.some(delivery => delivery.id === id)) continue
      ship.dispose()
      this.ships.delete(id)
    }
    for (const delivery of deliveries) {
      let ship = this.ships.get(delivery.id)
      if (!ship) {
        ship = new DropshipView(delivery)
        this.scene.add(ship.root)
        this.ships.set(delivery.id, ship)
      }
      ship.update(delivery, now, advance, elapsed)
    }
  }

  update(pickups: readonly Loot[], supplies: readonly SupplyState[], actors: readonly OperatorState[],
    own: readonly PilotProjectile[], now: number, elapsed: number, camera: Scene['quaternion']) {
    for (const [id, item] of this.loot) {
      if (pickups.some(pickup => pickup.id === id)) continue
      item.root.removeFromParent()
      this.loot.delete(id)
    }
    for (const pickup of pickups) {
      let item = this.loot.get(pickup.id)
      if (!item) {
        const root = new Group()
        const base = new Mesh(ring, colors[pickup.kind])
        const display = pickup.kind === 'weapon' ? weaponModel(pickup.weapon) : pickup.kind === 'chip'
          ? new Mesh(chip, chipMaterial) : fitModel(model(pickup.kind), pickup.kind === 'credits' ? 0.28 : 0.36)
        const pivot = new Group()
        if (pickup.kind === 'weapon') display.position.z = -0.36
        pivot.add(display)
        root.add(base, pivot)
        item = { root, model: pivot }
        this.loot.set(pickup.id, item)
        this.scene.add(root)
      }
      item.root.position.copy(pickup.position)
      item.root.position.y -= 0.088
      item.model.position.y = 0.48 + Math.sin(now * 0.003 + pickup.id) * 0.065
      item.model.rotation.y = now * 0.0015
    }
    for (const [id, item] of this.capsules) {
      if (supplies.some(supply => supply.id === id)) continue
      item.root.removeFromParent()
      this.capsules.delete(id)
    }
    for (const supply of supplies) {
      let item = this.capsules.get(supply.id)
      if (!item) {
        const root = new Group()
        const modelPivot = new Group()
        modelPivot.add(supplyCapsuleModel())
        const marker = new Group()
        const track = new Mesh(healthRail, rangeMaterial)
        const health = new Mesh(healthRail, capsuleMaterial)
        health.position.z = 0.01
        marker.position.y = 1.52
        marker.add(track, health)
        root.position.copy(supply.position)
        root.position.y -= supply.height
        modelPivot.position.y = supply.height
        const pad = new Mesh(ring, capsuleMaterial)
        pad.scale.setScalar(1.6)
        root.add(pad, modelPivot)
        modelPivot.add(marker)
        this.scene.add(root)
        item = { root, shell: modelPivot, marker, health }
        this.capsules.set(supply.id, item)
      }
      item.shell.position.y = MathUtils.damp(item.shell.position.y, supply.height, 18, elapsed)
      item.marker.quaternion.copy(camera)
      const fraction = supply.health / supply.maxHealth
      item.health.scale.x = fraction
      item.health.position.x = -0.44 * (1 - fraction)
    }

    for (const burst of this.bursts) {
      burst.remaining = Math.max(0, burst.remaining - elapsed)
      burst.mesh.visible = burst.remaining > 0
      if (burst.mesh.visible) {
        burst.mesh.scale.setScalar(1 + (1 - burst.remaining / 0.48) * 5)
        burst.mesh.material.opacity = burst.remaining * 1.7
      }
    }

    let count = 0
    const draw = (rocket: PilotProjectile) => {
      let mesh = this.rockets[count]
      if (!mesh) {
        mesh = new Group()
        const flame = new Mesh(exhaustShape, rocketTrail)
        flame.rotation.x = Math.PI
        flame.position.y = -0.38
        mesh.add(new Mesh(rocketShape, rocketShell), flame)
        this.scene.add(mesh)
        this.rockets.push(mesh)
      }
      mesh.visible = true
      mesh.position.copy(rocket.position)
      mesh.quaternion.setFromUnitVectors(this.up, this.direction.copy(rocket.direction))
      count++
    }
    for (const rocket of own) draw(rocket)
    for (const actor of actors) actor.rockets.forEach(draw)
    for (let index = count; index < this.rockets.length; index++) this.rockets[index].visible = false
  }
}

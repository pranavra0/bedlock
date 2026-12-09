import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  CylinderGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  RingGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
  type Scene,
} from 'three'
import { pilotWeapons } from '../../packages/content/weapons/pilot'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { ProjectileFlight } from '../../packages/shared/combat/projectiles'
import type { BotReport, Loot, SupplyDelivery, SupplyState } from '../../packages/shared/match/ffa'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { DropshipView, supplyCapsuleModel } from './dropship-view'

const ring = new RingGeometry(0.48, 0.51, 32)
ring.rotateX(-Math.PI / 2)
const healthRail = new PlaneGeometry(0.88, 0.043)
const rocketShape = new ConeGeometry(0.10, 0.38, 7)
const exhaustShape = new ConeGeometry(0.12, 0.68, 7)
const rocketShell = new MeshBasicMaterial({ color: 0xffdfb0 })
// Bolts are thin hot tracers stretched along their flight.
const boltShape = new CylinderGeometry(0.035, 0.035, 0.9, 5)
const boltShell = new MeshBasicMaterial({ color: 0xbff4ff, toneMapped: false })
const rocketTrail = new MeshBasicMaterial({ color: 0xff8149, transparent: true, opacity: 0.64, depthWrite: false })
const chip = new OctahedronGeometry(0.20)
const equipmentShape = new BoxGeometry(0.36, 0.22, 0.36)
const supplyShape = new BoxGeometry(0.24, 0.24, 0.24)
const colors: Record<Loot['kind'], MeshBasicMaterial> = {
  chip: new MeshBasicMaterial({ color: 0x77cbe6 }),
  weapon: new MeshBasicMaterial({ color: 0xddaa7e }),
  ability: new MeshBasicMaterial({ color: 0xddaa7e }),
  health: new MeshBasicMaterial({ color: 0x8be08f }),
  armor: new MeshBasicMaterial({ color: 0xb9c4cc }),
  ammo: new MeshBasicMaterial({ color: 0xe8c86a }),
  credits: new MeshBasicMaterial({ color: 0xf2b84b }),
}
const weaponTint = 0xddaa7e

/** Weapons and abilities carry a floating name tag; the rest read by color and shape. */
function lootTag(pickup: Loot) {
  if (pickup.kind === 'weapon') return pickupTag(pilotWeapons[pickup.weapon].name, weaponTint, '▮')
  if (pickup.kind === 'ability') {
    const { name, color, symbol } = pilotAbilities[pickup.ability]
    return pickupTag(name, color, symbol)
  }
  return undefined
}
const capsuleMaterial = new MeshBasicMaterial({ color: 0xd6b67c })
const rangeMaterial = new MeshBasicMaterial({ color: 0x413f38 })
const pickupLabels = new Map<string, { jewel: MeshBasicMaterial; label: SpriteMaterial }>()

function pickupTag(name: string, color: number, symbol: string) {
  const existing = pickupLabels.get(name)
  if (existing) return existing
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 88
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#202529'
  ctx.strokeStyle = '#' + color.toString(16)
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.roundRect(8, 9, 368, 70, 16)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = ctx.strokeStyle
  ctx.font = '700 41px system-ui'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(symbol + '  ' + name, 192, 44, 345)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  const item = { jewel: new MeshBasicMaterial({ color }), label: new SpriteMaterial({ map, depthWrite: false }) }
  pickupLabels.set(name, item)
  return item
}

export class FlightView {
  private readonly loot = new Map<number, { root: Group; model: Group }>()
  private readonly capsules = new Map<string, { root: Group; shell: Group; marker: Group; health: Mesh }>()
  private readonly ships = new Map<string, DropshipView>()
  private readonly projectiles: { root: Group; body: Mesh; exhaust: Mesh }[] = []
  private readonly up = new Vector3(0, 1, 0)
  private readonly direction = new Vector3()
  private readonly route = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xe5c58b }))
  private lastRoutes?: readonly BotReport[]

  constructor(private readonly scene: Scene) {
    scene.add(this.route)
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

  update(pickups: readonly Loot[], supplies: readonly SupplyState[], actors: readonly PilotViewState[],
    now: number, elapsed: number, camera: Scene['quaternion']) {
    const visiblePickups = new Set(pickups.map(pickup => pickup.id))
    for (const [id, item] of this.loot) {
      if (visiblePickups.has(id)) continue
      item.root.removeFromParent()
      this.loot.delete(id)
    }
    for (const pickup of pickups) {
      let item = this.loot.get(pickup.id)
      if (!item) {
        const root = new Group()
        const labelMaterial = lootTag(pickup)
        const material = labelMaterial?.jewel ?? colors[pickup.kind]
        const base = new Mesh(ring, material)
        const display = new Mesh(labelMaterial ? equipmentShape : pickup.kind === 'chip' ? chip : supplyShape, material)
        const pivot = new Group()
        pivot.add(display)
        root.add(base, pivot)
        if (labelMaterial) {
          const label = new Sprite(labelMaterial.label)
          label.position.y = 1.16
          label.scale.set(2.55, 0.59, 1)
          root.add(label)
        }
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

    let count = 0
    const draw = (projectile: ProjectileFlight) => {
      let item = this.projectiles[count]
      if (!item) {
        const root = new Group()
        const body = new Mesh(rocketShape, rocketShell)
        const exhaust = new Mesh(exhaustShape, rocketTrail)
        exhaust.rotation.x = Math.PI
        exhaust.position.y = -0.38
        root.add(body, exhaust)
        this.scene.add(root)
        item = { root, body, exhaust }
        this.projectiles.push(item)
      }
      const { root, body, exhaust } = item
      const bolt = projectile.model === 'bolt'
      body.geometry = bolt ? boltShape : rocketShape
      body.material = bolt ? boltShell : rocketShell
      exhaust.visible = !bolt
      root.visible = true
      root.position.copy(projectile.position)
      root.quaternion.setFromUnitVectors(this.up, this.direction.copy(projectile.direction))
      count++
    }
    for (const actor of actors) {
      for (const rocket of actor.rockets) draw(rocket)
    }
    for (let index = count; index < this.projectiles.length; index++) this.projectiles[index].root.visible = false
  }
}

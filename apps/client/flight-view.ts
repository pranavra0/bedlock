import { cutterShape, cutterMaterial } from './milestone-view'
import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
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
import { pilotAbilities, type Ability } from '../../packages/content/abilities/pilot'
import { pilotPatches, type Patch } from '../../packages/content/patches/pilot'
import { abilityBadgeTexture, allPatchBadgeTexture, patchBadgeTexture } from './patch-badges'
import { pilotRigs, type Rig } from '../../packages/content/rigs/pilot'
import type { ProjectileFlight } from '../../packages/shared/combat/projectiles'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { BotReport, Loot, SupplyDelivery, SupplyState } from '../../packages/shared/match/ffa'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { DropshipView, crateModel, supplyCapsuleModel } from './dropship-view'
import { RigPickupView } from './rig-view'
import { rigBadgeMaterial } from './rig-badges'
import { cutoutMaterial, symbolShapes, weaponShapes } from './silhouettes'
import { SmokeWake } from './rocket-wake-view'
import { palette, type Quality } from './environment/palette'

const ring = new RingGeometry(0.48, 0.51, 32)
ring.rotateX(-Math.PI / 2)
const healthRail = new PlaneGeometry(0.88, 0.043)
// A compact white-hot rocket with an ink edge, a short tapered exhaust and thin speed streaks.
const rocketShape = new CapsuleGeometry(0.12, 0.42, 3, 8)
const exhaustShape = new ConeGeometry(0.15, 0.62, 8)
const streakShape = new BoxGeometry(0.022, 1.9, 0.022)
const rocketShell = new MeshBasicMaterial({ color: palette.rocketCore, toneMapped: false })
const rocketInk = new MeshBasicMaterial({ color: palette.rocketInk, side: BackSide })
const streakMaterial = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false })
const streakOffsets = [0, 2.1, 4.2].map(angle => new Vector3(Math.cos(angle) * 0.24, -1.15, Math.sin(angle) * 0.24))
// Bolts are thin hot tracers stretched along their flight.
const lanceShape = new OctahedronGeometry().scale(0.18, 1.45, 0.18)
const lanceShell = new MeshBasicMaterial({ color: 0xffcf42, toneMapped: false })
const boltShape = new CylinderGeometry(0.035, 0.035, 0.9, 5)
const boltShell = new MeshBasicMaterial({ color: 0xbff4ff, toneMapped: false })
/**
 * Shots fly from the simulated muzzle, which is not where the gun is drawn.
 * A projectile is drawn from the drawn muzzle at first sight and merges onto
 * its simulated path over this distance, so every shot visibly leaves the gun.
 */
const muzzleMerge = 14

/** Where an actor's gun is drawn, and the scale it is drawn at. */
export type MuzzleOf = (actor: string) => { point: Vec3; scale: number } | undefined
const rocketTrail = new MeshBasicMaterial({ color: palette.rocketExhaust, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false })
const patchShape = new OctahedronGeometry(0.24)
/** A down-patch is a red arrow pointing at the floor. */
const downShape = new ConeGeometry(0.24, 0.46, 4).rotateX(Math.PI)
const downMaterial = new MeshBasicMaterial({ color: 0xe0383a })
const cutoutPlane = new PlaneGeometry(1, 1)
const relicShape = new OctahedronGeometry(0.36)
const relicHalo = new RingGeometry(0.44, 0.49, 32)
const relicLight = new MeshBasicMaterial({ color: 0xfff4ae })
const relicBeam = new CylinderGeometry(0.025, 0.13, 10, 6)
const relicBeacon = new MeshBasicMaterial({ color: 0xffcf42, transparent: true, opacity: 0.52, depthWrite: false })
const supplyShape = new BoxGeometry(0.24, 0.24, 0.24)
const colors: Record<Loot['kind'], MeshBasicMaterial> = {
  relic: new MeshBasicMaterial({ color: 0xffcb42 }),
  patch: new MeshBasicMaterial({ color: 0x77cbe6 }),
  weapon: new MeshBasicMaterial({ color: 0xddaa7e }),
  ability: new MeshBasicMaterial({ color: 0xddaa7e }),
  health: new MeshBasicMaterial({ color: 0x8be08f }),
  armor: new MeshBasicMaterial({ color: 0xb9c4cc }),
  ammo: new MeshBasicMaterial({ color: 0xe8c86a }),
  rig: new MeshBasicMaterial({ color: 0xc78cff }),
  allPatch: new MeshBasicMaterial({ color: 0xffffff }),
}
const patchMaterials = new Map<string, MeshBasicMaterial>()
/** A patch is a small jewel in its stat's color. */
const patchMaterial = (pickup: Loot) => {
  if (pickup.kind !== 'patch') return undefined
  let material = patchMaterials.get(pickup.patch)
  if (!material) patchMaterials.set(pickup.patch, material = new MeshBasicMaterial({ color: pilotPatches[pickup.patch].color }))
  return material
}
const cutouts = new Map<string, MeshBasicMaterial>()
const cutout = (key: string, make: () => MeshBasicMaterial) => {
  let material = cutouts.get(key)
  if (!material) cutouts.set(key, material = make())
  return material
}

/** Guns, health and armor stand on the ground as flat inked cutouts. */
function lootCutout(pickup: Loot): { material: MeshBasicMaterial; width: number; height: number } | undefined {
  if (pickup.kind === 'weapon') {
    return { material: cutout(pickup.weapon, () => cutoutMaterial(weaponShapes[pickup.weapon], 2.5)), width: 1.5, height: 0.6 }
  }
  if (pickup.kind === 'health') return { material: cutout('health', () => cutoutMaterial(symbolShapes.health, 1, '#ff4f8b')), width: 0.62, height: 0.62 }
  if (pickup.kind === 'armor') return { material: cutout('armor', () => cutoutMaterial(symbolShapes.armor, 0.9, '#3fe0ee')), width: 0.6, height: 0.66 }
  return undefined
}

/** Weapons and abilities carry a floating name tag; the rest read by color and shape. */
function lootTag(pickup: Loot) {
  if (pickup.kind === 'relic') return pickupTag('Seraph ' + pickup.relic, 0xffcb42, '✦')
  if (pickup.kind === 'weapon') return pickupTag(pilotWeapons[pickup.weapon].name, 0x231d3d, '')
  if (pickup.kind === 'ability') {
    const { name, color } = pilotAbilities[pickup.ability]
    return pickupTag(name + ' ' + '•'.repeat(pickup.charges), color, '')
  }
  if (pickup.kind === 'rig') {
    const { name, color, symbol } = pilotRigs[pickup.rig]
    return pickupTag(name + ' rig', color, symbol)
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
  ctx.fillStyle = '#231d3d'
  ctx.beginPath()
  ctx.roundRect(16, 17, 360, 66, 10)
  ctx.fill()
  ctx.fillStyle = '#fff4dc'
  ctx.strokeStyle = '#08080c'
  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.roundRect(8, 9, 360, 66, 10)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#231d3d'
  ctx.font = '600 41px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const label = (symbol ? symbol + '  ' : '') + name
  const labelX = 188 - ctx.measureText(label).width / 2
  if (symbol) {
    const symbolWidth = ctx.measureText(symbol).width
    ctx.lineJoin = 'round'
    ctx.lineWidth = 8
    ctx.strokeStyle = '#08080c'
    ctx.strokeText(symbol, labelX, 43)
    ctx.fillStyle = '#' + color.toString(16).padStart(6, '0')
    ctx.fillText(symbol, labelX, 43)
    ctx.fillStyle = '#231d3d'
    ctx.fillText('  ' + name, labelX + symbolWidth, 43, 330)
  } else {
    ctx.textAlign = 'center'
    ctx.fillText(label, 188, 43, 330)
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  const item = { jewel: new MeshBasicMaterial({ color }), label: new SpriteMaterial({ map, depthWrite: false }) }
  pickupLabels.set(name, item)
  return item
}

/** Badge size in world units, and the share of the view's height a nearby badge never shrinks below (about 38 px at 1080p). */
const badgeSize = 1.5
const badgeScreenFloor = 0.035
/** The screen-size floor holds through the flyby decision range and fades out beyond it. */
const badgeBoostRange = { full: 110, gone: 190 }

const badgeMaterials = new Map<string, SpriteMaterial>()
let allBadge: SpriteMaterial | undefined
function badgeMaterial(patch: Patch, down: boolean) {
  const key = patch + (down ? '-' : '+')
  let material = badgeMaterials.get(key)
  if (!material) badgeMaterials.set(key, material = new SpriteMaterial({ map: patchBadgeTexture(patch, down), alphaTest: 0.5 }))
  return material
}
const abilityBadges = new Map<Ability, SpriteMaterial>()
function abilityBadge(ability: Ability) {
  let material = abilityBadges.get(ability)
  if (!material) abilityBadges.set(ability, material = new SpriteMaterial({ map: abilityBadgeTexture(ability), alphaTest: 0.5 }))
  return material
}
export class FlightView {
  private readonly loot = new Map<number, { root: Group; model: Group; badge?: Sprite; badgeLabel?: Sprite; rig?: RigPickupView }>()
  private readonly rigTransitions: RigPickupView[] = []
  private readonly rigDropLandings: { rig: Rig; position: Vector3; age: number }[] = []
  /** The camera's world position, for keeping patch badges a readable size on screen. */
  readonly eye = new Vector3()
  /** Height of the view at one unit's distance: 2 tan(fov / 2). */
  viewHeight = 1.25
  private readonly capsules = new Map<string, { root: Group; shell: Group; marker: Group; health: Mesh }>()
  private readonly ships = new Map<string, DropshipView>()
  private readonly projectiles: { root: Group; body: Mesh; ink: Mesh; exhaust: Mesh; streaks: Mesh[] }[] = []
  private readonly wake: SmokeWake
  private time = 0
  /** Called where a rocket was just batted, with its new heading. */
  onDeflect?: (point: Vec3, direction: Vec3) => void
  private readonly launches = new Map<string, { offset: Vector3; scale: number; from: number }>()
  private readonly seen = new Set<string>()
  private readonly up = new Vector3(0, 1, 0)
  private readonly direction = new Vector3()
  private readonly toward = new Vector3()
  private readonly route = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xe5c58b }))
  private lastRoutes?: readonly BotReport[]

  constructor(private readonly scene: Scene, private readonly tier: Quality = 'high') {
    this.wake = new SmokeWake(scene, tier)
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
    now: number, elapsed: number, camera: Scene['quaternion'], muzzleOf?: MuzzleOf) {
    for (const landing of this.rigDropLandings) landing.age += elapsed
    for (let index = this.rigDropLandings.length - 1; index >= 0; index--) {
      if (this.rigDropLandings[index].age < 0.42) continue
      this.rigDropLandings.splice(index, 1)
    }
    const visiblePickups = new Set(pickups.map(pickup => pickup.id))
    for (const [id, item] of this.loot) {
      if (visiblePickups.has(id)) continue
      item.root.removeFromParent()
      item.rig?.dispose()
      this.loot.delete(id)
    }
    for (const pickup of pickups) {
      let item = this.loot.get(pickup.id)
      if (pickup.kind === 'rig' && this.rigDropLandings.some(landing => landing.rig === pickup.rig && landing.age < 0.42
        && Math.hypot(landing.position.x - pickup.position.x, landing.position.y - pickup.position.y,
          landing.position.z - pickup.position.z) < 0.08)) {
        item?.rig?.dispose()
        item?.root.removeFromParent()
        this.loot.delete(pickup.id)
        continue
      }
      if (!item && (pickup.kind === 'patch' || pickup.kind === 'allPatch' || pickup.kind === 'ability')) {
        const material = pickup.kind === 'patch' ? badgeMaterial(pickup.patch, Boolean(pickup.down))
          : pickup.kind === 'ability' ? abilityBadge(pickup.ability)
          : allBadge ??= new SpriteMaterial({ map: allPatchBadgeTexture(), alphaTest: 0.5 })
        const root = new Group()
        const badge = new Sprite(material)
        root.add(badge)
        item = { root, model: new Group(), badge }
        if (pickup.kind === 'ability') {
          const badgeLabel = new Sprite(lootTag(pickup)!.label)
          badgeLabel.scale.set(2.55, 0.59, 1)
          root.add(badgeLabel)
          item.badgeLabel = badgeLabel
        }
        this.loot.set(pickup.id, item)
        this.scene.add(root)
      }
      if (!item && pickup.kind === 'rig') {
        const visual = new RigPickupView(pickup.rig, pickup.id)
        const labelMaterial = lootTag(pickup)!
        const label = new Sprite(labelMaterial.label)
        label.scale.set(2.5, 0.58, 1)
        visual.setLabel(label)
        const badge = new Sprite(rigBadgeMaterial(pickup.rig))
        visual.root.add(badge)
        item = { root: visual.root, model: visual.display, rig: visual, badge }
        this.loot.set(pickup.id, item)
        this.scene.add(visual.root)
      }
      if (!item) {
        const root = new Group()
        const labelMaterial = lootTag(pickup)
        const material = labelMaterial?.jewel ?? patchMaterial(pickup) ?? colors[pickup.kind]
        const base = new Mesh(ring, material)
        const flat = lootCutout(pickup)
        const down = pickup.kind === 'patch' && pickup.down
        const display = new Mesh(flat ? cutoutPlane : down ? downShape : pickup.kind === 'patch' ? patchShape : supplyShape,
          flat?.material ?? (down ? downMaterial : material))
        if (flat) display.scale.set(flat.width, flat.height, 1)
        const pivot = new Group()
        if (pickup.kind === 'relic') {
          display.geometry = relicShape
          display.scale.set(0.73, 1.28, 0.73)
          const halo = new Mesh(relicHalo, relicLight)
          const beam = new Mesh(relicBeam, relicBeacon)
          beam.position.y = 5
          pivot.add(halo)
          root.add(beam)
        }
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
      item.root.position.y -= pickup.kind === 'rig' ? 0.02 : 0.088
      if (item.rig) {
        const range = this.eye.distanceTo(item.root.position)
        const forward = this.direction.set(0, 0, -1).applyQuaternion(camera)
        const toward = this.toward.subVectors(item.root.position, this.eye)
        const directlyLooking = range < 90 && range > 0 && forward.dot(toward.normalize()) > 0.992
        // The badge and landing ring remain readable beyond model range.
        item.model.visible = this.tier !== 'low' || directlyLooking || range < (item.model.visible ? 36 : 32)
        if (item.model.visible) item.rig.update(elapsed)
        item.rig.labelVisible(range <= 14 || directlyLooking)
      }
      if (item.badge) {
        const range = this.eye.distanceTo(item.root.position)
        const boost = 1 - MathUtils.smoothstep(range, badgeBoostRange.full, badgeBoostRange.gone)
        const scale = Math.max(badgeSize, range * this.viewHeight * badgeScreenFloor * boost)
        item.badge.scale.setScalar(scale)
        item.badge.position.y = (item.rig ? 1.85 : 0.25) + scale / 2
        if (item.badgeLabel) {
          item.badgeLabel.visible = range <= 14
          item.badgeLabel.position.y = item.badge.position.y + scale / 2 + 0.25
        }
        continue
      }
      item.model.position.y = 0.48 + Math.sin(now * 0.003 + pickup.id) * 0.065
      // Sway instead of spinning, so a flat cutout is never edge-on.
      item.model.rotation.y = Math.sin(now * 0.0016 + pickup.id) * 0.9
    }
    for (let index = this.rigTransitions.length - 1; index >= 0; index--) {
      const transition = this.rigTransitions[index]
      if (transition.update(elapsed)) continue
      transition.dispose()
      this.rigTransitions.splice(index, 1)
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
        modelPivot.add(supply.crate ? crateModel(supply.crate) : supplyCapsuleModel())
        const marker = new Group()
        const track = new Mesh(healthRail, rangeMaterial)
        const health = new Mesh(healthRail, capsuleMaterial)
        health.position.z = 0.01
        marker.position.y = supply.crate === 'big' ? 3.7 : 1.52
        marker.add(track, health)
        // A small crate bursts in one hit or one pass, so it needs no health bar or landing pad.
        marker.visible = supply.crate !== 'small'
        root.position.copy(supply.position)
        root.position.y -= supply.height
        modelPivot.position.y = supply.height
        if (supply.crate) modelPivot.rotation.y = (supply.position.x * 7.3 + supply.position.z * 3.1) % (Math.PI * 2)
        else {
          const pad = new Mesh(ring, capsuleMaterial)
          pad.scale.setScalar(1.6)
          root.add(pad)
        }
        root.add(modelPivot)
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

    this.time += elapsed
    let count = 0
    const draw = (projectile: ProjectileFlight, actor: string) => {
      let item = this.projectiles[count]
      if (!item) {
        const root = new Group()
        const body = new Mesh(rocketShape, rocketShell)
        const ink = new Mesh(rocketShape, rocketInk)
        ink.scale.setScalar(1.3)
        const exhaust = new Mesh(exhaustShape, rocketTrail)
        exhaust.rotation.x = Math.PI
        exhaust.position.y = -0.56
        const streaks = streakOffsets.map(offset => {
          const streak = new Mesh(streakShape, streakMaterial)
          streak.position.copy(offset)
          return streak
        })
        root.add(body, ink, exhaust, ...streaks)
        this.scene.add(root)
        item = { root, body, ink, exhaust, streaks }
        this.projectiles.push(item)
      }
      const { root, body, ink, exhaust, streaks } = item
      const lance = projectile.model === 'sunLance'
      const cutter = projectile.model === 'moonCutter'
      const bolt = cutter || lance || projectile.model === 'bolt'
      body.geometry = cutter ? cutterShape : lance ? lanceShape : bolt ? boltShape : rocketShape
      body.material = cutter ? cutterMaterial : lance ? lanceShell : bolt ? boltShell : rocketShell
      exhaust.visible = ink.visible = !bolt
      for (const streak of streaks) streak.visible = !bolt
      root.visible = true
      this.seen.add(projectile.id)
      let launch = this.launches.get(projectile.id)
      if (!launch) {
        const muzzle = lance || cutter ? undefined : muzzleOf?.(actor)
        launch = { offset: new Vector3(), scale: muzzle?.scale ?? 1, from: projectile.distance }
        // A remote shot first seen far down its path has nothing left to merge.
        if (muzzle && projectile.distance < muzzleMerge) launch.offset.copy(muzzle.point).sub(projectile.position)
        this.launches.set(projectile.id, launch)
      }
      const merged = MathUtils.smoothstep(projectile.distance - launch.from, 0, muzzleMerge)
      root.position.copy(projectile.position).addScaledVector(launch.offset, 1 - merged)
      root.scale.setScalar(MathUtils.lerp(launch.scale, 1, merged))
      root.quaternion.setFromUnitVectors(this.up, this.direction.copy(projectile.direction))
      if (!bolt) {
        // The exhaust flickers short and hot; the streaks stretch in with the merge so they never lead the rocket.
        const flicker = 0.8 + Math.sin(this.time * 61 + count) * 0.12 + Math.sin(this.time * 97) * 0.08
        exhaust.scale.set(flicker, flicker * 1.1, flicker)
        for (const [index, streak] of streaks.entries()) streak.scale.y = merged * (0.75 + 0.25 * Math.sin(this.time * 40 + index * 2))
        if (this.wake.trace(projectile.id, root.position, projectile.direction, projectile.reflections ?? 0)) {
          this.onDeflect?.(root.position.clone(), projectile.direction)
        }
      }
      count++
    }
    this.seen.clear()
    for (const actor of actors) {
      for (const rocket of actor.rockets) draw(rocket, actor.id)
    }
    this.wake.endFrame()
    this.wake.update(elapsed)
    for (const id of this.launches.keys()) if (!this.seen.has(id)) this.launches.delete(id)
    for (let index = count; index < this.projectiles.length; index++) this.projectiles[index].root.visible = false
  }

  /** Starts the view-only fold-in and, on a swap, pops the worn rig toward its replacement pickup. */
  collectRig(rig: Rig, position: Vec3, previous: Rig | undefined, target: () => Vector3) {
    const incoming = new RigPickupView(rig, this.time + position.x * 0.13 + position.z * 0.07)
    incoming.root.position.set(position.x, position.y - 0.02, position.z)
    incoming.collect(target)
    this.rigTransitions.push(incoming)
    this.scene.add(incoming.root)
    if (previous && previous !== rig) {
      const dropped = new RigPickupView(previous, this.time + position.z * 0.11)
      const from = target().clone()
      const to = new Vector3(position.x, position.y - 0.02, position.z)
      dropped.popOff(from, to)
      this.rigTransitions.push(dropped)
      this.rigDropLandings.push({ rig: previous, position: to.clone(), age: 0 })
      this.scene.add(dropped.root)
    }
  }

  /** Clears smoke wakes on a match reset or arena switch. */
  clearWake() { this.wake.clear() }
}

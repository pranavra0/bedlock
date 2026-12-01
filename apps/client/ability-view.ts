import { BoxGeometry, CircleGeometry, DoubleSide, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, RingGeometry, Vector3,
  type Scene } from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { CombatArena } from '../../packages/shared/combat/arena'
import type { AbilityProjectile, GravityField, MirrorBarrier, RailCharge } from '../../packages/shared/combat/abilities'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { minus, plus, vec, type Vec3 } from '../../packages/shared/movement/math'

const unitZ = new Vector3(0, 0, 1)
const ring = new RingGeometry(0.977, 1, 72)
const disk = new CircleGeometry(1, 32)
const gem = new IcosahedronGeometry(1)
const box = new BoxGeometry(1, 1, 1)
const paint = (color: number, opacity = 1) => new MeshBasicMaterial({ color, opacity, transparent: opacity < 1,
  depthWrite: opacity === 1, side: DoubleSide, toneMapped: false })
const mirrorFill = paint(pilotAbilities.mirror.color, 0.13)
const mirrorEdge = paint(pilotAbilities.mirror.color, 0.87)
const fieldEdge = paint(pilotAbilities.gravity.color, 0.46)
const fieldFloor = paint(pilotAbilities.gravity.color, 0.77)
const fieldGem = paint(pilotAbilities.gravity.color, 0.75)
const anchorEdge = paint(pilotAbilities.anchor.color, 0.92)
const projectileCore = paint(0xfffbe8)
const meteorCore = paint(pilotAbilities.meteor.color, 0.75)
const mirrorGlint = paint(0xeafff7, 0.95)
const railPaint = paint(pilotAbilities.rail.color, 0.63)

export class AbilityView {
  private readonly projectiles: Group[] = []
  private readonly wells: Group[] = []
  private readonly mirrors: Group[] = []
  private readonly anchors: Group[] = []
  private readonly meteors: Group[] = []
  private readonly rails: Group[] = []
  private readonly direction = new Vector3()

  constructor(private readonly scene: Scene) {}

  update(arena: CombatArena, rendered: Vec3, actors: readonly OperatorState[], now: number) {
    let projectiles = 0
    let wells = 0
    let mirrors = 0
    let anchors = 0
    let meteors = 0
    let rails = 0
    const draw = (actor: { position: Vec3; height: number; abilities?: readonly Omit<AbilityProjectile, 'struck'>[];
      gravity?: GravityField; rail?: RailCharge; mirror?: MirrorBarrier; anchored?: boolean; plunging?: boolean }) => {
      for (const projectile of actor.abilities ?? []) this.drawProjectile(projectiles++, projectile)
      if (actor.gravity) this.drawWell(wells++, actor.gravity.point, now)
      if (actor.mirror) this.drawMirror(mirrors++, actor.mirror, now)
      if (actor.anchored) this.drawAnchor(anchors++, actor.position, actor.height, now)
      if (actor.plunging) this.drawMeteor(meteors++, actor.position, now)
      if (actor.rail) this.drawRail(rails++, arena, plus(actor.position, vec(0, actor.height * 0.74)), actor.rail, now)
    }
    const mirror = arena.mirror
    draw({ position: rendered, height: arena.movement.height,
      abilities: arena.abilities.projectiles, gravity: arena.abilities.field,
      mirror: mirror && { ...mirror, point: plus(mirror.point, minus(rendered, arena.movement.position)) },
      rail: arena.player.dead ? undefined : arena.abilities.rail, anchored: arena.anchored && !arena.player.dead,
      plunging: !arena.player.dead && arena.movement.rocket.plunge > 0 })
    for (const actor of actors) draw(actor)
    for (const target of arena.targets) {
      if (!target.health.dead && target.anchoredUntil > arena.tick) this.drawAnchor(anchors++, target.position, 1.72, now)
    }
    this.hideExtra(this.projectiles, projectiles)
    this.hideExtra(this.wells, wells)
    this.hideExtra(this.mirrors, mirrors)
    this.hideExtra(this.anchors, anchors)
    this.hideExtra(this.meteors, meteors)
    this.hideExtra(this.rails, rails)
  }

  clear() {
    for (const pool of [this.projectiles, this.wells, this.mirrors, this.anchors, this.meteors, this.rails]) this.hideExtra(pool, 0)
  }

  private drawProjectile(index: number, projectile: Omit<AbilityProjectile, 'struck'>) {
    const root = this.effect(this.projectiles, index, () => {
      const group = new Group()
      const trail = new Mesh(gem, paint(0xffffff, 0.72))
      group.add(trail, new Mesh(gem, projectileCore))
      return group
    })
    root.position.copy(projectile.position)
    root.quaternion.setFromUnitVectors(unitZ, this.direction.copy(projectile.direction))
    const { ability } = projectile
    const { color, radius } = pilotAbilities[ability]
    const length = ability === 'rail' ? 4.5 : 0.83
    const [trail, core] = root.children as Mesh<IcosahedronGeometry, MeshBasicMaterial>[]
    trail.material.color.setHex(color)
    trail.scale.set(radius * 1.3, radius * 1.3, length)
    trail.position.z = -length * 0.66
    core.scale.setScalar(radius * 0.86)
    core.rotation.z = projectile.distance * 2.8
  }

  private drawWell(index: number, position: Vec3, now: number) {
    const root = this.effect(this.wells, index, () => {
      const group = new Group()
      const floor = new Mesh(ring, fieldFloor)
      floor.rotation.x = -Math.PI / 2
      group.add(floor, new Mesh(ring, fieldEdge), new Mesh(ring, fieldEdge), new Mesh(gem, fieldGem))
      for (let particle = 0; particle < 7; particle++) group.add(new Mesh(gem, fieldGem))
      return group
    })
    root.position.copy(position)
    root.scale.setScalar(pilotAbilities.gravity.radius)
    root.rotation.y = now * 0.00042
    root.children[1].rotation.set(0, 0, 0.1)
    root.children[2].rotation.set(0, 1.6, -0.12)
    root.children[3].scale.setScalar(0.07 + Math.sin(now * 0.009) * 0.016)
    for (let index = 4; index < root.children.length; index++) {
      const particle = root.children[index]
      const phase = (now * 0.00095 + index * 0.31) % 1
      const turn = now * 0.0013 + index * 1.9
      const radial = (1 - phase) * 0.9
      particle.position.set(Math.sin(turn) * radial, (0.19 + Math.sin(index) * 0.26) * radial, Math.cos(turn) * radial)
      particle.scale.set(0.02, 0.026, 0.05)
      particle.rotation.y = turn
    }
  }

  private drawMirror(index: number, mirror: MirrorBarrier, now: number) {
    const root = this.effect(this.mirrors, index, () => {
      const group = new Group()
      const glint = new Mesh(gem, mirrorGlint)
      glint.scale.set(0.20, 0.06, 0.04)
      group.add(new Mesh(disk, mirrorFill), new Mesh(ring, mirrorEdge), glint)
      return group
    })
    root.position.copy(mirror.point)
    root.quaternion.setFromUnitVectors(unitZ, this.direction.copy(mirror.direction))
    root.scale.setScalar(pilotAbilities.mirror.radius)
    const glint = root.children[2]
    glint.rotation.z = 0.65
    glint.position.set(-0.3 + Math.sin(now * 0.009) * 0.39, 0.39, 0.02)
  }

  private drawAnchor(index: number, position: Vec3, height: number, now: number) {
    const root = this.effect(this.anchors, index, () => {
      const group = new Group()
      const ringMesh = new Mesh(ring, anchorEdge)
      ringMesh.rotation.x = -Math.PI / 2
      group.add(ringMesh, new Mesh(gem, anchorEdge), new Mesh(gem, anchorEdge))
      return group
    })
    root.position.copy(position)
    root.position.y += height * 0.22
    root.scale.setScalar(height * 0.32)
    root.rotation.y = now * 0.0045
    for (const [index, jewel] of root.children.slice(1).entries()) {
      jewel.position.set(index ? 0.86 : -0.86, Math.sin(now * 0.018 + index * 3) * 0.15, 0)
      jewel.scale.set(0.13, 0.26, 0.13)
    }
  }

  private drawMeteor(index: number, position: Vec3, now: number) {
    const root = this.effect(this.meteors, index, () => {
      const group = new Group()
      for (let puff = 0; puff < 3; puff++) group.add(new Mesh(gem, meteorCore))
      return group
    })
    root.position.copy(position)
    for (const [i, puff] of root.children.entries()) {
      const phase = (now * 0.016 + i / 3) % 1
      puff.position.set(Math.sin(phase * 9) * 0.22, 1.3 + phase * 2, Math.cos(phase * 9) * 0.22)
      puff.scale.setScalar((1 - phase * 0.8) * 0.38)
    }
  }

  private drawRail(index: number, arena: CombatArena, position: Vec3, charge: RailCharge, now: number) {
    const root = this.effect(this.rails, index, () => {
      const group = new Group()
      group.add(new Mesh(box, railPaint), new Mesh(gem, railPaint))
      return group
    })
    const distance = arena.distanceToTerrain(position, charge.direction, pilotAbilities.rail.range)
    root.position.copy(position)
    root.quaternion.setFromUnitVectors(unitZ, this.direction.copy(charge.direction))
    const [beam, core] = root.children
    const width = 0.02 + 0.01 * Math.sin(now * 0.026)
    beam.scale.set(width, width, distance)
    beam.position.z = distance * 0.5
    core.position.z = 0.28
    core.scale.setScalar(0.19 + 0.045 * Math.sin(now * 0.029))
    core.rotation.z = now * 0.012
  }

  private effect(pool: Group[], index: number, make: () => Group) {
    let group = pool[index]
    if (!group) {
      group = make()
      pool.push(group)
      this.scene.add(group)
    }
    group.visible = true
    return group
  }

  private hideExtra(pool: Group[], from: number) {
    for (let index = from; index < pool.length; index++) pool[index].visible = false
  }
}

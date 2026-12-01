import { isDead } from "../../packages/shared/combat/rules"
import { projectilesFor } from '../../packages/shared/combat/world'
import { distanceToTerrain } from '../../packages/shared/combat/terrain'
import { guarding, recovering } from '../../packages/shared/combat/status'
import { mirrorBarrier, railEndpoint } from '../../packages/shared/combat/casting'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { BoxGeometry, BufferAttribute, BufferGeometry, CircleGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry,
  LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, RingGeometry, Vector3,
  type Scene } from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { parryTuning } from '../../packages/shared/combat/recovery'
import { ticks } from '../../packages/shared/combat/rules'
import type { AbilityProjectile, BouncePad, CastSolution, GravityField, KnockdownMark, MirrorBarrier, RailCharge } from '../../packages/shared/combat/abilities'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { length, minus, plus, scale, vec, type Vec3 } from '../../packages/shared/movement/math'

const unitZ = new Vector3(0, 0, 1)
const ring = new RingGeometry(0.977, 1, 72)
const disk = new CircleGeometry(1, 32)
const gem = new IcosahedronGeometry(1)
const box = new BoxGeometry(1, 1, 1)
const tube = new CylinderGeometry(1, 1, 1, 14, 1, true).rotateX(Math.PI / 2)
const guardShape = new RingGeometry(0.88, 1, 24, 1, -parryTuning.halfArc, 2 * parryTuning.halfArc).rotateZ(Math.PI / 2)
const paint = (color: number, opacity = 1) => new MeshBasicMaterial({ color, opacity, transparent: opacity < 1,
  depthWrite: opacity === 1, side: DoubleSide, toneMapped: false })
const guardPaint = paint(0x9deaff, 0.85)
const mirrorFill = paint(pilotAbilities.mirror.color, 0.13)
const mirrorEdge = paint(pilotAbilities.mirror.color, 0.87)
const fieldEdge = paint(pilotAbilities.gravity.color, 0.46)
const fieldFloor = paint(pilotAbilities.gravity.color, 0.77)
const fieldGem = paint(pilotAbilities.gravity.color, 0.75)
const anchorEdge = paint(pilotAbilities.knockdown.color, 0.92)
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
  private readonly guards: Group[] = []
  private readonly trails: Group[] = []
  private readonly landings: Group[] = []
  private readonly pads: Group[] = []
  private readonly previewRoot = new Group()
  private readonly guide = new LineSegments(new BufferGeometry(),
    new LineBasicMaterial({ color: 0xffffff, opacity: 0.75, transparent: true, depthWrite: false, toneMapped: false }))
  private readonly endpoint = new Mesh(gem, paint(0xffffff, 0.65))
  private guideCount = 0
  private readonly direction = new Vector3()

  constructor(private readonly scene: Scene) {
    this.guide.geometry.setAttribute('position', new BufferAttribute(new Float32Array(1024 * 3), 3))
    this.guide.frustumCulled = false
    this.previewRoot.add(this.guide, this.endpoint)
    this.previewRoot.visible = false
    scene.add(this.previewRoot)
  }

  update(arena: Pilot, rendered: Vec3, actors: readonly OperatorState[], now: number, viewTick: number) {
    let projectiles = 0
    let wells = 0
    let mirrors = 0
    let anchors = 0
    let meteors = 0
    let rails = 0
    let guards = 0
    let trails = 0
    let landings = 0
    let pads = 0
    const priorityRail = actors.filter(actor => actor.rail).reduce<OperatorState | undefined>((closest, actor) =>
      !closest || length(minus(actor.position, rendered)) < length(minus(closest.position, rendered)) ? actor : closest, undefined)
    const draw = (actor: { position: Vec3; height: number; abilities?: readonly Omit<AbilityProjectile, 'struck'>[];
      gravity?: GravityField; pad?: BouncePad; rail?: RailCharge; mirror?: MirrorBarrier; mark?: KnockdownMark; plunging?: boolean;
      guarding?: boolean; recovering?: boolean; landing?: Vec3; aim?: { yaw: number }; tick: number; velocity?: Vec3 }) => {
      for (const projectile of actor.abilities ?? []) this.drawProjectile(projectiles++, projectile)
      if (actor.pad) this.drawPad(pads++, actor.pad)
      if (actor.gravity) this.drawWell(wells++, actor.gravity.point, now)
      if (actor.mirror) this.drawMirror(mirrors++, actor.mirror, now)
      if (actor.mark) this.drawAnchor(anchors++, actor.position, actor.height, now, actor.mark.at - actor.tick)
      if (actor.recovering && actor.velocity && length(actor.velocity) > 5) this.drawTrail(trails++, actor.position, actor.height, actor.velocity)
      if (actor.guarding && actor.aim) this.drawGuard(guards++, actor.position, actor.height, actor.aim.yaw)
      if (actor.landing) this.drawLanding(landings++, actor.landing)
      if (actor.plunging) this.drawMeteor(meteors++, actor.position, now)
      if (actor.rail) this.drawRail(rails++, arena, actor.rail, now, actor.tick >= actor.rail.lockAt && (actor.rail === arena.abilities.rail || actor.rail === priorityRail?.rail))
    }
    const mirror = mirrorBarrier(arena)
    draw({ position: rendered, height: arena.movement.height,
      abilities: projectilesFor(arena).ability, gravity: arena.abilities.field, pad: arena.abilities.pad,
      mirror: mirror && { ...mirror, point: plus(mirror.point, minus(rendered, arena.movement.position)) },
      rail: isDead(arena.vitals) ? undefined : arena.abilities.rail, mark: arena.abilities.mark,
      guarding: guarding(arena), recovering: recovering(arena), velocity: arena.movement.velocity, aim: arena.aim.input, tick: arena.world.tick, landing: arena.abilities.landing,
      plunging: !isDead(arena.vitals) && arena.movement.rocket.plunge > 0 })
    for (const actor of actors) draw({ ...actor, tick: viewTick })
    for (const target of arena.world.dummies.values()) {
      if (!isDead(target.health) && target.mark) this.drawAnchor(anchors++, target.position, 1.72, now, target.mark.at - arena.world.tick)
    }
    this.hideExtra(this.projectiles, projectiles)
    this.hideExtra(this.wells, wells)
    this.hideExtra(this.mirrors, mirrors)
    this.hideExtra(this.anchors, anchors)
    this.hideExtra(this.meteors, meteors)
    this.hideExtra(this.rails, rails)
    this.hideExtra(this.guards, guards)
    this.hideExtra(this.trails, trails)
    this.hideExtra(this.landings, landings)
    this.hideExtra(this.pads, pads)
  }

  clear() {
    for (const pool of [this.projectiles, this.wells, this.mirrors, this.anchors, this.meteors, this.rails, this.guards, this.trails, this.landings, this.pads]) this.hideExtra(pool, 0)
    this.previewRoot.visible = false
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
    const length = ability === 'rail' ? 2.4 : 0.66
    const [trail, core] = root.children as Mesh<IcosahedronGeometry, MeshBasicMaterial>[]
    trail.material.color.setHex(color)
    trail.scale.set(radius * 1.3, radius * 1.3, length)
    trail.position.z = -length * 0.66
    core.scale.setScalar(radius)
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

  private drawAnchor(index: number, position: Vec3, height: number, now: number, remaining: number) {
    const root = this.effect(this.anchors, index, () => {
      const group = new Group()
      const ringMesh = new Mesh(ring, anchorEdge)
      ringMesh.rotation.x = -Math.PI / 2
      group.add(ringMesh, new Mesh(gem, anchorEdge), new Mesh(gem, anchorEdge))
      return group
    })
    root.position.copy(position)
    root.position.y += height * 0.22
    const progress = Math.max(0, remaining) / ticks(pilotAbilities.knockdown.delay)
    root.scale.setScalar(height * (0.27 + progress * 0.28))
    root.rotation.y = now * (0.007 - progress * 0.004)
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

  private drawRail(index: number, arena: Pilot, charge: RailCharge, now: number, locked: boolean) {
    const position = charge.from
    const root = this.effect(this.rails, index, () => {
      const group = new Group()
      group.add(new Mesh(tube, paint(pilotAbilities.rail.color, 0.15)), new Mesh(box, railPaint), new Mesh(gem, railPaint))
      return group
    })
    const distance = length(minus(railEndpoint(arena, position, charge.direction).to, position))
    root.position.copy(position)
    root.quaternion.setFromUnitVectors(unitZ, this.direction.copy(charge.direction))
    const [corridor, beam, core] = root.children
    const radius = pilotAbilities.rail.radius
    corridor.scale.set(radius, radius, distance)
    corridor.position.z = distance * 0.5
    corridor.visible = locked
    const width = 0.02 + 0.01 * Math.sin(now * 0.026)
    beam.scale.set(width, width, distance)
    beam.position.z = distance * 0.5
    core.position.z = 0.28
    core.scale.setScalar(0.19 + 0.045 * Math.sin(now * 0.029))
    core.rotation.z = now * 0.012
  }

  private drawGuard(index: number, position: Vec3, height: number, yaw: number) {
    const root = this.effect(this.guards, index, () => {
      const group = new Group()
      const arc = new Mesh(guardShape, guardPaint)
      arc.rotation.x = -Math.PI / 2
      group.add(arc)
      return group
    })
    root.position.copy(position)
    root.position.y += height * 0.84
    root.scale.setScalar(0.95)
    root.rotation.y = yaw
  }

  private drawTrail(index: number, position: Vec3, height: number, velocity: Vec3) {
    const root = this.effect(this.trails, index, () => {
      const group = new Group()
      group.add(new Mesh(gem, paint(0xffc387, 0.32)))
      return group
    })
    const distance = Math.min(2.1, length(velocity) * 0.12)
    const heading = this.direction.copy(velocity).normalize()
    root.quaternion.setFromUnitVectors(unitZ, heading)
    root.position.copy(plus(plus(position, vec(0, height * 0.65)), scale(heading, -distance * 0.68)))
    root.children[0].scale.set(0.23, 0.23, distance)
  }

  private drawLanding(index: number, point: Vec3) {
    const root = this.effect(this.landings, index, () => {
      const group = new Group()
      const marker = new Mesh(ring, meteorCore)
      marker.rotation.x = -Math.PI / 2
      group.add(marker)
      return group
    })
    root.position.copy(point)
    root.scale.setScalar(pilotAbilities.meteor.radius)
  }

  private drawPad(index: number, pad: BouncePad) {
    const root = this.effect(this.pads, index, () => {
      const group = new Group()
      const { color, radius } = pilotAbilities.bouncePad
      const face = new Group()
      const outer = new Mesh(ring, paint(color, 0.84))
      const fill = new Mesh(disk, paint(color, 0.15))
      outer.scale.setScalar(radius)
      fill.scale.setScalar(radius)
      face.add(outer, fill)
      const arrow = new Group()
      const stem = new Mesh(box, paint(color, 0.74))
      stem.scale.set(0.09, 0.09, 0.85)
      stem.position.z = 0.46
      const head = new Mesh(gem, paint(color, 0.91))
      head.scale.set(0.17, 0.17, 0.26)
      head.position.z = 0.94
      arrow.add(stem, head)
      group.add(face, arrow)
      return group
    })
    root.position.copy(pad.point)
    root.children[0].quaternion.setFromUnitVectors(unitZ, this.direction.copy(pad.normal))
    root.children[1].quaternion.setFromUnitVectors(unitZ, this.direction.copy(pad.direction))
  }

  preview(arena: Pilot, solution?: CastSolution) {
    this.previewRoot.visible = Boolean(solution)
    if (!solution) return
    const { from, to, direction, ability, radius, blocked, reason } = solution
    const color = reason ? 0xffa197 : pilotAbilities[ability].color
    this.guide.material.color.setHex(color)
    this.endpoint.material.color.setHex(color)
    this.endpoint.position.copy(to)
    this.endpoint.scale.setScalar(blocked || reason ? 0.2 : 0.13)
    this.endpoint.rotation.z = blocked || reason ? Math.PI / 4 : 0
    this.endpoint.visible = ability !== 'knockdown'
    this.guideCount = 0

    const axis = new Vector3().copy(direction)
    const side = new Vector3(-axis.z, 0, axis.x).normalize()
    const up = new Vector3().crossVectors(axis, side)
    if (ability === 'kickback') {
      const { halfAngle, radius: reach, recoil } = pilotAbilities.kickback
      const tip = (angle: number, arc: number) => {
        const ray = axis.clone().multiplyScalar(Math.cos(arc))
          .addScaledVector(side, Math.sin(arc) * Math.cos(angle))
          .addScaledVector(up, Math.sin(arc) * Math.sin(angle))
        return plus(from, scale(ray, distanceToTerrain(arena, from, ray, reach)))
      }
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12
        const edge = tip(angle, halfAngle)
        this.segment(edge, tip(angle + Math.PI / 12, halfAngle))
        if (i % 4 === 0) {
          this.arrow(from, edge, 0.22)
          this.segment(edge, tip(angle, halfAngle * 0.65))
        }
      }
      this.arrow(from, plus(from, scale(direction, -recoil * 0.18)), 0.35)
    } else if (ability === 'rail') {
      this.circle(from, side, up, radius!)
      this.circle(to, side, up, radius!)
      this.dotted(from, to)
      for (const offset of [scale(side, radius!), scale(up, radius!), scale(side, -radius!), scale(up, -radius!)]) {
        this.segment(plus(from, offset), plus(to, offset))
      }
    } else if (ability === 'bankShot') {
      const path = solution.path ?? []
      for (let index = 1; index < path.length; index++) {
        const start = path[index - 1]
        const end = path[index]
        this.segment(start, plus(start, scale(minus(end, start), 0.7)))
      }
      if (solution.bouncePoint) {
        const point = solution.bouncePoint
        this.circle(point, vec(1), vec(0, 0, 1), radius!)
        this.circle(point, vec(1), vec(0, 1), radius!)
      }
    } else if (ability === 'bouncePad') {
      this.dotted(from, to)
      if (solution.normal && solution.exit) {
        const normal = new Vector3().copy(solution.normal)
        const tangent = Math.abs(normal.y) > 0.8 ? new Vector3(1, 0, 0) : new Vector3(-normal.z, 0, normal.x).normalize()
        this.circle(to, tangent, new Vector3().crossVectors(normal, tangent), radius!)
        this.arrow(to, plus(to, scale(solution.exit, 1.5)), 0.3)
      }
    } else if (ability === 'gravity') {
      this.circle(to, vec(1), vec(0, 0, 1), radius!)
      this.circle(to, vec(1), vec(0, 1), radius!)
      this.circle(to, vec(0, 0, 1), vec(0, 1), radius!)
      this.dotted(from, to)
    } else if (ability === 'mirror') {
      this.circle(to, side, up, radius!)
      this.arrow(to, plus(to, direction), 0.23)
    } else if (ability === 'meteor') {
      this.circle(to, vec(1), vec(0, 0, 1), radius!)
      this.dotted(from, to)
      this.arrow(to, plus(to, vec(0, 1.25)), 0.29)
    } else if (ability === 'rift') {
      this.dotted(from, to)
      this.arrow(to, plus(to, scale(direction, 0.85)), 0.28)
    }
    if (blocked || reason && ability !== 'knockdown') {
      this.segment(plus(to, vec(-0.24, -0.24, 0)), plus(to, vec(0.24, 0.24, 0)))
      this.segment(plus(to, vec(-0.24, 0.24, 0)), plus(to, vec(0.24, -0.24, 0)))
    }
    this.guide.geometry.setDrawRange(0, this.guideCount)
    this.guide.geometry.attributes.position.needsUpdate = true
  }

  private segment(from: Vec3, to: Vec3) {
    this.guide.geometry.attributes.position.setXYZ(this.guideCount++, from.x, from.y, from.z)
    this.guide.geometry.attributes.position.setXYZ(this.guideCount++, to.x, to.y, to.z)
  }

  private circle(center: Vec3, a: Vec3, b: Vec3, radius: number) {
    const point = (angle: number) => plus(center, plus(scale(a, radius * Math.cos(angle)), scale(b, radius * Math.sin(angle))))
    for (let i = 0; i < 32; i++) this.segment(point(i * Math.PI / 16), point((i + 1) * Math.PI / 16))
  }

  private dotted(from: Vec3, to: Vec3) {
    const offset = minus(to, from)
    const count = Math.min(48, Math.max(1, Math.ceil(length(offset) * 2.5)))
    for (let i = 0; i < count; i++) this.segment(plus(from, scale(offset, i / count)), plus(from, scale(offset, (i + 0.58) / count)))
  }

  private arrow(from: Vec3, to: Vec3, size: number) {
    const axis = new Vector3().copy(minus(to, from)).normalize()
    const side = new Vector3(-axis.z, 0, axis.x).normalize()
    if (side.lengthSq() === 0) side.set(1, 0, 0)
    const base = plus(to, scale(axis, -size))
    this.segment(from, to)
    this.segment(to, plus(base, scale(side, size * 0.5)))
    this.segment(to, plus(base, scale(side, -size * 0.5)))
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

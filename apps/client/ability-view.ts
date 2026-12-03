import type { AbilityProjectile } from '../../packages/shared/combat/projectiles'
import { isDead, ticks } from '../../packages/shared/combat/rules'
import { distanceToTerrain, stageSurface } from '../../packages/shared/physics/stage'
import { meteorOrigin } from '../../packages/shared/combat/meteor'
import { railEndpoint } from '../../packages/shared/combat/casting'
import type { Pilot } from '../../packages/shared/combat/combatant'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Object3D,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Scene,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { BouncePad, CastSolution, MeteorLanding, MirrorBarrier, RailCharge } from '../../packages/shared/combat/abilities'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { length, minus, plus, scale, vec, type Vec3 } from '../../packages/shared/movement/math'

const unitZ = new Vector3(0, 0, 1)
const ballSpinAxis = new Vector3(0.92, 0.3, -0.25).normalize()
const ring = new RingGeometry(0.977, 1, 72)
const disk = new CircleGeometry(1, 32)
const gem = new IcosahedronGeometry(1)
const box = new BoxGeometry(1, 1, 1)
const tube = new CylinderGeometry(1, 1, 1, 14, 1, true).rotateX(Math.PI / 2)
const guardShell = new SphereGeometry(1, 32, 20)
const guardBand = new RingGeometry(0.93, 1, 48).rotateX(-Math.PI / 2)
const paint = (color: number, opacity = 1) => new MeshBasicMaterial({ color, opacity, transparent: opacity < 1,
  depthWrite: opacity === 1, side: DoubleSide, toneMapped: false })
const guardPaint = paint(0x9deaff, 0.85)
const guardRim = new ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: `
    varying vec3 normalAt;
    varying vec3 viewAt;
    void main() {
      vec4 point = modelViewMatrix * vec4(position, 1.0);
      normalAt = normalMatrix * normal;
      viewAt = -point.xyz;
      gl_Position = projectionMatrix * point;
    }
  `,
  fragmentShader: `
    varying vec3 normalAt;
    varying vec3 viewAt;
    void main() {
      float facing = clamp(dot(normalize(normalAt), normalize(viewAt)), 0.0, 1.0);
      gl_FragColor = vec4(0.49, 0.87, 1.0, 0.045 + 0.54 * pow(1.0 - facing, 3.0));
    }
  `,
})
const mirrorFill = paint(pilotAbilities.mirror.color, 0.13)
const mirrorEdge = paint(pilotAbilities.mirror.color, 0.87)
const fieldEdge = paint(pilotAbilities.gravity.color, 0.46)
const fieldSweep = new ShaderMaterial({
  transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  uniforms: { clock: { value: 0 }, tint: { value: new Color(pilotAbilities.gravity.color) } },
  vertexShader: /* glsl */ `
    varying vec2 spoke;
    void main() {
      spoke = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float clock;
    uniform vec3 tint;
    varying vec2 spoke;
    void main() {
      float azimuth = atan(spoke.y, spoke.x);
      float crest = smoothstep(.32, .93, sin(azimuth * 5. + clock * 6.));
      gl_FragColor = vec4(mix(tint, vec3(.92, .88, 1.), crest * .68), .32 + .47 * crest);
      #include <colorspace_fragment>
    }
  `,
})
const fieldGem = paint(pilotAbilities.gravity.color, 0.75)
const anchorEdge = paint(pilotAbilities.knockdown.color, 0.92)
const projectileCore = paint(0xfffbe8)
const meteorCore = paint(pilotAbilities.meteor.color, 0.75)
const mirrorGlint = paint(0xeafff7, 0.95)
const railPaint = paint(pilotAbilities.rail.color, 0.63)

export class AbilityView {
  private readonly pools = new Map<string, { groups: Group[]; used: number }>()
  private readonly previewRoot = new Group()
  private readonly guide = new LineSegments(new BufferGeometry(),
    new LineBasicMaterial({ color: 0xffffff, opacity: 0.75, transparent: true, depthWrite: false, toneMapped: false }))
  private readonly endpoint = new Mesh(gem, paint(0xffffff, 0.65))
  private guideCount = 0
  private readonly direction = new Vector3()
  private readonly wellTransform = new Object3D()

  constructor(private readonly scene: Scene, private readonly dodgeball: Mesh) {
    this.guide.geometry.setAttribute('position', new BufferAttribute(new Float32Array(1024 * 3), 3))
    this.guide.frustumCulled = false
    this.previewRoot.add(this.guide, this.endpoint)
    this.previewRoot.visible = false
    scene.add(this.previewRoot)
  }

  update(arena: Pilot, local: PilotViewState, peers: readonly PilotViewState[], now: number, viewTick: number) {
    fieldSweep.uniforms.clock.value = now * 0.001
    const priorityRail = peers.filter(actor => actor.rail).reduce<PilotViewState | undefined>((closest, actor) =>
      !closest || length(minus(actor.position, local.position)) < length(minus(closest.position, local.position)) ? actor : closest, undefined)
    const draw = (actor: PilotViewState, tick: number) => {
      for (const projectile of actor.abilities ?? []) this.drawProjectile(projectile)
      if (actor.pad) this.drawPad(actor.pad)
      if (actor.gravity) this.drawWell(actor.gravity.point, now)
      if (actor.mirror) this.drawMirror(actor.mirror, now)
      if (actor.mark) this.drawAnchor(actor.position, actor.height, now, actor.mark.at - tick)
      if (actor.recovering && length(actor.velocity) > 5) this.drawTrail(actor.position, actor.height, actor.velocity)
      if (actor.guarding) this.drawGuard(actor.position, actor.height)
      if (actor.landing?.point) this.drawLanding(arena, actor.landing)
      if (actor.plunging) this.drawMeteor(actor.position, now)
      if (actor.rail) this.drawRail(arena, actor.rail, now, tick >= actor.rail.lockAt && (actor.rail === arena.abilities.rail || actor.rail === priorityRail?.rail))
    }
    draw({ ...local, plunging: local.health > 0 && local.plunging }, arena.world.tick)
    for (const actor of peers) draw(actor, viewTick)
    for (const target of arena.world.dummies.values()) {
      if (!isDead(target.vitals) && target.mark) this.drawAnchor(target.position, 1.72, now, target.mark.at - arena.world.tick)
    }
    this.finishFrame()
  }

  clear() {
    this.finishFrame()
    this.previewRoot.visible = false
  }

  private drawProjectile(projectile: Omit<AbilityProjectile, 'struck'>) {
    if (projectile.ability === 'dodgeball') {
      const root = this.effect('dodgeballs', () => {
        const group = new Group()
        group.add(this.dodgeball.clone())
        return group
      })
      root.position.copy(projectile.position)
      root.quaternion.setFromAxisAngle(ballSpinAxis, projectile.distance / pilotAbilities.dodgeball.radius)
      return
    }
    const root = this.effect('projectiles', () => {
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

  private drawWell(position: Vec3, now: number) {
    const root = this.effect('wells', () => {
      const group = new Group()
      const rings = new InstancedMesh(ring, fieldSweep, 4)
      rings.frustumCulled = false
      group.add(rings, new Mesh(gem, fieldGem))
      return group
    })
    root.position.copy(position)
    root.scale.setScalar(pilotAbilities.gravity.radius)
    root.rotation.y = now * 0.00042
    root.children[1].scale.setScalar(0.07 + Math.sin(now * 0.009) * 0.016)
    const rings = root.children[0] as InstancedMesh
    const pose = this.wellTransform
    for (let index = 0; index < 4; index++) {
      const y = index === 3 ? -0.84 + (now * 0.0014 % 1) * 1.65 : 0
      pose.position.y = y
      pose.rotation.set(index === 0 || index === 3 ? -Math.PI / 2 : 0, index === 2 ? 1.6 : 0, index === 1 ? 0.1 : 0)
      pose.scale.setScalar(Math.sqrt(Math.max(0.05, 1 - y * y)))
      pose.updateMatrix()
      rings.setMatrixAt(index, pose.matrix)
    }
    rings.instanceMatrix.needsUpdate = true
  }

  private drawMirror(mirror: MirrorBarrier, now: number) {
    const root = this.effect('mirrors', () => {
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

  private drawAnchor(position: Vec3, height: number, now: number, remaining: number) {
    const root = this.effect('anchors', () => {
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

  private drawMeteor(position: Vec3, now: number) {
    const root = this.effect('meteors', () => {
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

  private drawRail(arena: Pilot, charge: RailCharge, now: number, locked: boolean) {
    const position = charge.from
    const root = this.effect('rails', () => {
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

  private drawGuard(position: Vec3, height: number) {
    const root = this.effect('guards', () => {
      const group = new Group()
      const shell = new Mesh(guardShell, guardRim)
      const band = new Mesh(guardBand, guardPaint)
      band.position.y = 0.20
      band.scale.setScalar(0.97)
      group.add(shell, band)
      return group
    })
    root.position.copy(position)
    root.position.y += height * 0.53
    root.scale.set(0.76, height * 0.56, 0.76)
  }

  private drawTrail(position: Vec3, height: number, velocity: Vec3) {
    const root = this.effect('trails', () => {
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

  private drawLanding(arena: Pilot, landing: MeteorLanding) {
    const root = this.effect('landings', () => {
      const group = new Group()
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(192 * 3), 3))
      const outline = new LineSegments(geometry, new LineBasicMaterial({
        color: pilotAbilities.meteor.color, opacity: 0.9, transparent: true, depthWrite: false, toneMapped: false,
      }))
      outline.frustumCulled = false
      group.add(outline)
      return group
    })
    const outline = root.children[0] as LineSegments
    const positions = outline.geometry.attributes.position
    let count = 0
    this.landingOutline(arena, landing, (a, b) => {
      positions.setXYZ(count++, a.x, a.y, a.z)
      positions.setXYZ(count++, b.x, b.y, b.z)
    })
    outline.geometry.setDrawRange(0, count)
    positions.needsUpdate = true
  }

  private landingOutline(arena: Pilot, { point, direction }: MeteorLanding, segment: (a: Vec3, b: Vec3) => void) {
    const { radius, hitHeight, waveRange, waveHalfAngle } = pilotAbilities.meteor
    const { terrain } = arena.world
    const origin = meteorOrigin(point)
    const across = vec(-direction.z, 0, direction.x)
    const down = vec(0, -1)
    const onGround = (at: Vec3) => {
      const from = vec(at.x, point.y + hitHeight, at.z)
      const hit = stageSurface(terrain, from, down, hitHeight * 2, false)
      if (hit && hit.normal.y >= arena.movement.physics.walkableNormal) return plus(from, vec(0, 0.075 - hit.timeOfImpact))
    }
    const edge = (angle: number, reach: number) => {
      const offset = plus(scale(direction, Math.cos(angle)), scale(across, Math.sin(angle)))
      const ground = onGround(plus(point, scale(offset, reach)))
      if (!ground) return
      const torso = plus(ground, vec(0, 0.7))
      if (Math.abs(torso.y - point.y) > hitHeight) return
      const delta = minus(torso, origin)
      const distance = length(delta)
      if (distance < 1e-6) return ground
      const clear = distanceToTerrain(terrain, origin, scale(delta, 1 / distance), distance)
      return clear >= distance - 0.04 ? ground : onGround(plus(point, scale(offset, reach * Math.max(0, clear - 0.08) / distance)))
    }
    const trace = (steps: number, sample: (progress: number) => Vec3 | undefined) => {
      let a = sample(0)
      for (let step = 1; step <= steps; step++) {
        const b = sample(step / steps)
        if (a && b && Math.abs(a.y - b.y) < 1.2) segment(a, b)
        a = b
      }
    }
    trace(48, progress => edge(progress * 2 * Math.PI, radius))
    trace(24, progress => edge((progress * 2 - 1) * waveHalfAngle, waveRange))
    for (const angle of [-waveHalfAngle, waveHalfAngle]) {
      trace(8, progress => edge(angle, radius + (waveRange - radius) * progress))
    }
  }

  private drawPad(pad: BouncePad) {
    const root = this.effect('pads', () => {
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
    this.endpoint.visible = ability !== 'knockdown' && (ability !== 'meteor' || Boolean(solution.landing))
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
        return plus(from, scale(ray, distanceToTerrain(arena.world.terrain, from, ray, reach)))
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
    } else if (ability === 'dodgeball') {
      if (to !== from) {
        this.circle(to, vec(1), vec(0, 0, 1), radius!)
        this.circle(to, vec(1), vec(0, 1), radius!)
        this.circle(to, vec(0, 0, 1), vec(0, 1), radius!)
        this.arrow(to, plus(to, scale(direction, radius! + 2.2)), 0.65)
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
      if (solution.landing) {
        this.landingOutline(arena, solution.landing, (a, b) => this.segment(a, b))
        this.dotted(from, to)
        this.arrow(to, plus(to, vec(0, 1.25)), 0.29)
      }
    } else if (ability === 'rift') {
      this.dotted(from, to)
      this.arrow(to, plus(to, scale(direction, 0.85)), 0.28)
    }
    if (this.endpoint.visible && (blocked || reason)) {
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

  private effect(key: string, make: () => Group) {
    let pool = this.pools.get(key)
    if (!pool) this.pools.set(key, pool = { groups: [], used: 0 })
    let group = pool.groups[pool.used++]
    if (!group) {
      group = make()
      pool.groups.push(group)
      this.scene.add(group)
    }
    group.visible = true
    return group
  }

  private finishFrame() {
    for (const pool of this.pools.values()) {
      for (let index = pool.used; index < pool.groups.length; index++) pool.groups[index].visible = false
      pool.used = 0
    }
  }
}

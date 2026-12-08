import { practiceMotor } from '../../packages/shared/combat/components'
import { dummyBehavior, type Dummy } from '../../packages/shared/combat/practice-targets'
import { isDead, seconds } from '../../packages/shared/combat/rules'
import { swordTuning } from '../../packages/content/weapons/pilot'
import type { Pilot } from '../../packages/shared/combat/combatant'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import {
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Quaternion,
  RingGeometry,
  Scene,
  Vector3,
  type Camera,
  type WebGLRenderer,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { EventPhase } from './connection'
import { plus, unit, minus, scale, vec, type Vec3 } from '../../packages/shared/movement/math'
import { Runner } from './rendering'
import type { RagdollWorld } from './character/ragdoll-world'

const box = new BoxGeometry(1, 1, 1)
const spark = new OctahedronGeometry(1)
const ring = new RingGeometry(0.92, 1, 32)
const meteorArc = new RingGeometry(0.86, 1, 32, 1,
  Math.PI / 2 - pilotAbilities.meteor.waveHalfAngle, 2 * pilotAbilities.meteor.waveHalfAngle).rotateX(-Math.PI / 2)
const forward = new Vector3(0, 0, -1)

const burst = new BufferGeometry()
const spokes = [1, 0.34, 0.79, 0.27, 0.63, 0.3, 0.91, 0.34, 0.76, 0.28, 0.57, 0.29]
const burstVertices: number[] = []
for (let index = 0; index < spokes.length; index++) {
  burstVertices.push(0, 0, 0)
  for (const point of [index, (index + 1) % spokes.length]) {
    const angle = point * Math.PI * 2 / spokes.length
    burstVertices.push(Math.cos(angle) * spokes[point], Math.sin(angle) * spokes[point], 0)
  }
}
burst.setAttribute('position', new Float32BufferAttribute(burstVertices, 3))

const crescent = new RingGeometry(0.73, 1, 17, 1, -Math.PI * 0.5 - 0.92, 1.84)
const arc = crescent.attributes.position
for (let i = 0; i < arc.count; i++) {
  const angle = Math.atan2(arc.getX(i), -arc.getY(i))
  const radius = Math.hypot(arc.getX(i), arc.getY(i))
  const taper = 1 - Math.pow(Math.abs(angle) / 0.93, 1.5)
  const r = 1 - (1 - radius) * taper
  arc.setXYZ(i, Math.sin(angle) * r, 0, -Math.cos(angle) * r)
}
crescent.computeBoundingSphere()

const up = new Vector3(0, 1, 0)
const barMaterial = new MeshBasicMaterial({ color: 0x18182b })
class Pulse {
  private life = 0
  private duration = 1
  private opacity = 1
  private growth = 0
  private billboard = false
  private justShown = false
  readonly mesh = new Mesh<BufferGeometry, MeshBasicMaterial>(box, new MeshBasicMaterial({
    transparent: true, depthWrite: false, fog: false, side: DoubleSide,
  }))
  private readonly direction = new Vector3()

  constructor(scene: Scene) {
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  line(from: Vec3, to: Vec3, color: number, width: number, duration: number, opacity = 1) {
    const delta = this.direction.copy(to).sub(from)
    if (delta.lengthSq() < 1e-8) return
    this.mesh.geometry = box
    this.mesh.scale.set(width, delta.length(), width)
    this.mesh.position.copy(from).addScaledVector(delta, 0.5)
    this.mesh.quaternion.setFromUnitVectors(up, delta.normalize())
    this.show(color, duration, opacity)
  }

  flash(point: Vec3, color: number, size: number, duration: number) {
    this.mesh.geometry = spark
    this.mesh.position.copy(point)
    this.mesh.scale.setScalar(size)
    this.mesh.quaternion.identity()
    this.show(color, duration)
  }

  wave(point: Vec3, radius: number, color: number, duration: number) {
    this.mesh.geometry = ring
    this.mesh.position.copy(point)
    this.mesh.position.y += 0.07
    this.mesh.scale.setScalar(radius / 3)
    this.mesh.rotation.set(-Math.PI / 2, 0, 0)
    this.show(color, duration, 0.85, radius)
  }

  shockwave(point: Vec3, to: Vec3, color: number, duration: number) {
    const direction = this.direction.copy(to).sub(point)
    const reach = direction.length()
    if (reach < 1e-6) return
    this.mesh.geometry = meteorArc
    this.mesh.position.copy(point)
    this.mesh.position.y += 0.13
    this.mesh.scale.setScalar(reach / 3)
    this.mesh.quaternion.setFromUnitVectors(forward, direction.normalize())
    this.show(color, duration, 0.87, reach)
  }

  slash(from: Vec3, to: Vec3) {
    const axis = this.direction.copy(to).sub(from)
    const reach = axis.length()
    if (reach < 0.52) return
    this.mesh.geometry = crescent
    this.mesh.position.copy(from)
    this.mesh.scale.setScalar(reach * 0.83)
    this.mesh.quaternion.setFromUnitVectors(forward, axis.normalize())
    this.mesh.rotateZ(0.23)
    this.show(0xffeccb, 0.145, 0.84)
  }

  hitStar(point: Vec3, color: number, size: number, duration: number) {
    this.mesh.geometry = burst
    this.mesh.position.copy(point)
    this.mesh.scale.setScalar(size * 0.57)
    this.show(color, duration, 1, size)
    this.billboard = true
  }

  hide() { this.mesh.visible = false }

  private show(color: number, duration: number, opacity = 1, growth = 0) {
    this.mesh.material.color.setHex(color)
    this.mesh.material.opacity = this.opacity = opacity
    this.mesh.visible = true
    this.life = this.duration = duration
    this.growth = growth
    this.billboard = false
    this.justShown = true
  }

  update(elapsed: number, camera: Quaternion) {
    if (!this.mesh.visible) return
    if (this.billboard) {
      this.mesh.quaternion.copy(camera)
      this.mesh.rotateZ(Math.PI * 0.13)
    }
    // Combat events are delivered before this update. Render newly shown pulses once at full strength.
    if (this.justShown) {
      this.justShown = false
      return
    }
    this.life -= elapsed
    this.mesh.visible = this.life > 0
    const fraction = Math.max(0, this.life / this.duration)
    this.mesh.material.opacity = this.opacity * fraction
    if (this.growth) this.mesh.scale.setScalar(this.growth * (1 - 0.67 * fraction))
  }
}

class DummyView {
  private readonly runner: Runner
  private readonly label = new Group()
  private readonly fill: Mesh
  private readonly threat: Pulse
  private readonly position = new Vector3()
  private readonly material = new MeshBasicMaterial()

  constructor(scene: Scene, private readonly target: Dummy, ragdollWorld: RagdollWorld) {
    this.runner = new Runner(scene, ragdollWorld, dummyBehavior(target) === 'drone')
    const rail = new Mesh(box, barMaterial)
    rail.scale.set(0.64, 0.065, 0.02)
    this.fill = new Mesh(box, this.material)
    this.fill.scale.set(0.60, 0.039, 0.022)
    this.label.add(rail, this.fill)
    scene.add(this.label)
    this.threat = new Pulse(scene)
  }

  event(event: CombatEvent) {
    if (event.type === 'shot' && event.source === this.target.id) this.runner.fire()
    if (event.type === 'melee' && event.source === this.target.id) this.runner.melee(event.heavy)
    if (event.type === 'parry' && event.attacker === this.target.id) this.runner.parried()
    if (event.type === 'hit' && event.target === this.target.id) this.runner.hurt()
  }

  update(rotation: Quaternion, blend: number, tick: number, elapsed: number, player: Vec3) {
    const target = this.target
    const windup = target.strikeAt > tick
    const behavior = dummyBehavior(target)
    const swordWindup = windup && behavior === 'sparring'
      ? { age: swordTuning.heavyWindup - seconds(target.strikeAt - tick), heavy: true }
      : undefined
    this.position.copy(target.previous).lerp(target.position, blend)
    const point = plus(this.position, vec(0, 1.05))
    const direction = target.lunge ?? unit(minus(target.aimPoint ?? player, point))
    const yaw = Math.atan2(-direction.x, -direction.z)
    this.runner.update(this.position, { height: 1.74, grounded: true, velocity: target.velocity, boost: vec(), plunging: false },
      yaw, direction, elapsed, !isDead(target.vitals), false, swordWindup, this.position)
    this.label.visible = !isDead(target.vitals)
    this.label.position.copy(this.position)
    this.label.position.y += 1.96
    this.label.quaternion.copy(rotation)
    this.material.color.setHex(windup ? 0xffd6ab : behavior === 'drone' ? 0xff9a78 : 0xb8ebe2)
    this.fill.scale.x = 0.60 * target.vitals.value / target.vitals.max
    this.fill.position.x = -0.30 + this.fill.scale.x / 2
    if (target.aimPoint && windup && !isDead(target.vitals)) {
      const intensity = Math.max(0, 1 - (target.strikeAt - tick) / 39)
      this.threat.line(point, target.aimPoint, 0xff834f, 0.014, 1, 0.23 + 0.5 * intensity)
    } else this.threat.hide()
  }

  hide() {
    this.runner.resetCombatPose()
    this.runner.visible(false)
    this.label.visible = false
    this.threat.hide()
  }

  show() { this.runner.visible(true) }
}

export class CombatView {
  private readonly targets: DummyView[]
  private readonly pulses: Pulse[]
  private next = 0

  private training = true

  constructor(scene: Scene, private arena: Pilot, ragdollWorld: RagdollWorld) {
    this.targets = [...arena.world.entities.values(practiceMotor)].map(target => new DummyView(scene, target, ragdollWorld))
    this.pulses = Array.from({ length: 36 }, () => new Pulse(scene))
  }

  prepareEffects(renderer: WebGLRenderer, camera: Camera, scene: Scene) {
    const star = this.pulses[0].mesh.clone()
    star.geometry = burst
    return renderer.compileAsync(star, camera, scene)
  }

  setArena(arena: Pilot, training: boolean) {
    this.arena = arena
    this.training = training
    for (const target of this.targets) training ? target.show() : target.hide()
    for (const pulse of this.pulses) pulse.hide()
  }

  event(event: CombatEvent, phase?: EventPhase, shotOrigin?: Vec3) {
    if (this.training) for (const target of this.targets) target.event(event)
    switch (event.type) {
      case 'shot': {
        const own = event.source === 'player'
        const from = shotOrigin ?? event.from
        if (phase !== 'predicted') {
          this.pulse().line(from, event.to, own ? 0xffe5ad : 0xff9f66, own ? 0.023 : 0.045, own ? 0.082 : 0.19)
        }
        if (phase !== 'confirmed') this.pulse().flash(from, 0xffc373, own ? 0.115 : 0.15, 0.074)
        break
      }
      case 'melee':
        if (!event.heavy) this.pulse().slash(event.from, event.to)
        else {
          this.pulse().line(event.from, event.to, 0xffad62, 0.15, 0.21, 0.85)
          this.pulse().hitStar(plus(event.to, vec(0, 0.24)), 0xf2b878, 1.55, 0.24)
        }
        break
      case 'hit':
        if (event.melee) {
          this.pulse().hitStar(event.point, 0xe69c4f, event.heavy ? 1.35 : 0.68, event.heavy ? 0.31 : 0.18)
          if (event.heavy) this.pulse().wave(event.point, 1.15, 0xffe5b1, 0.24)
        } else if (!event.flightId) this.pulse().flash(event.point, event.headshot ? 0xffbf64 : 0xc7fff6, event.killed ? 0.28 : 0.14, 0.16)
        break
      case 'parry':
        this.pulse().line(event.point, plus(event.point, scale(event.direction, 2.3)), 0xe8ffff, 0.08, 0.19)
        this.pulse().wave(event.point, 2.6, 0xb9faff, 0.24)
        break
      case 'rebound':
        this.pulse().hitStar(event.point, 0xbbf5ff, 1.25, 0.22)
        this.pulse().wave(event.point, 1.65, 0xbbf5ff, 0.22)
        this.pulse().line(event.point, plus(event.point, scale(event.direction, 2)), 0xbbf5ff, 0.11, 0.21)
        break
      case 'dash': {
        const origin = plus(event.point, vec(0, -0.68))
        const end = plus(origin, scale(event.direction, event.empowered ? -2.5 : -1.25))
        this.pulse().line(origin, end, event.empowered ? 0xffcc81 : 0xb9ecff, event.empowered ? 0.13 : 0.075,
          event.empowered ? 0.18 : 0.11)
        break
      }
      case 'launch':
        this.pulse().line(event.point, plus(event.point, scale(event.direction, 1.75)), 0xf0ba83, 0.11, 0.19)
        break
      case 'firmware':
        if (event.perk === 'aftershock') this.pulse().wave(event.point, event.radius, 0xc59aff, 0.48)
        if (event.perk === 'ricochet') this.pulse().hitStar(event.point, 0xc59aff, 0.9, 0.24)
        break
      case 'area':
        if (!event.authoritative) this.pulse().wave(event.point, event.radius, 0xe5cfa9, 1.14)
        break
      case 'action':
        if (event.action === 'leap') this.pulse().wave(event.point, 2.4, 0xffc584, 0.28)
        if (event.action === 'charge' && event.direction) {
          const origin = plus(event.point, vec(0, 2.4))
          this.pulse().line(origin, plus(origin, scale(event.direction, event.phase === 'windup' ? 5 : 8)),
            0xffb46e, 0.12, 0.2)
        }
        break
      case 'ability':
        this.ability(event)
        break
      case 'boost':
        this.pulse().wave(event.point, 0.95, 0xffb477, 0.2)
        break
      case 'death':
      case 'respawn':
        if (phase === 'remote') this.pulse().flash(event.point, 0xffbf94, 0.36, 0.25)
        else if (event.type === 'respawn') for (const pulse of this.pulses) pulse.hide()
        break
    }
  }

  private ability(event: Extract<CombatEvent, { type: 'ability' }>) {
    const { ability, cue, point, to, radius } = event
    const { color } = pilotAbilities[ability]
    if (ability === 'dodgeball') {
      if (cue === 'bounce' || cue === 'impact') this.pulse().hitStar(point, color, cue === 'bounce' ? 1.5 : 1.15, 0.24)
      return
    }
    if (cue === 'charge') {
      this.pulse().hitStar(point, color, 0.87, 0.25)
    } else if (cue === 'reflect' && to) {
      this.pulse().hitStar(point, 0xf4fff0, 1.38, 0.28)
      this.pulse().line(point, to, color, 0.085, 0.22)
    } else if (cue === 'bounce' && to) {
      this.pulse().hitStar(point, color, 0.95, 0.22)
      this.pulse().line(point, to, color, 0.06, 0.16)
    } else if (cue === 'marked' || cue === 'knockdown') {
      if (to) this.pulse().line(to, point, color, 0.043, 0.16, 0.64)
      this.pulse().hitStar(point, color, 1.15, 0.32)
    } else if (cue === 'impact' && radius) {
      if (ability === 'meteor' && to) this.pulse().shockwave(point, to, 0xffad69, 0.38)
    } else if (cue === 'impact') {
      if (ability !== 'rail') this.pulse().hitStar(point, color, ability === 'kickback' ? 1.05 : 0.47, 0.18)
    } else if (ability === 'rift' && to) {
      this.pulse().line(point, to, color, 0.2, 0.18, 0.56)
      this.pulse().hitStar(point, color, 1.7, 0.32)
      this.pulse().hitStar(to, 0xffdbfb, 1.4, 0.23)
    } else if (ability === 'kickback' && to) {
      this.pulse().line(point, to, color, 0.22, 0.16, 0.58)
    } else if (ability === 'meteor') {
      this.pulse().hitStar(point, color, 0.9, 0.25)
    } else {
      this.pulse().flash(point, color, ability === 'rail' ? 0.43 : 0.25, 0.18)
    }
  }

  update(elapsed: number, cameraRotation: Quaternion, blend: number) {
    const { arena } = this
    if (this.training) for (const target of this.targets) target.update(cameraRotation, blend, arena.world.tick, elapsed, plus(arena.movement.position, vec(0, 1.35)))
    for (const pulse of this.pulses) pulse.update(elapsed, cameraRotation)
  }

  private pulse() {
    const pulse = this.pulses[this.next]
    this.next = (this.next + 1) % this.pulses.length
    return pulse
  }
}

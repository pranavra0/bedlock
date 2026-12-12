import type { ContactPose } from './impact-feedback'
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

  event(event: CombatEvent, tick: number) {
    if (event.type === 'shot' && event.source === this.target.id) this.runner.fire(event.weapon, tick)
    if (event.type === 'melee' && event.source === this.target.id) this.runner.melee(event.heavy)
    if (event.type === 'parry' && event.attacker === this.target.id) this.runner.parried()
    if (event.type === 'hit' && event.target === this.target.id) {
      const duration = event.killed ? 0.14 : event.melee ? event.heavy ? 0.1 : 0.06 : 0.035
      const strength = Math.max(0.65, Math.min(1, (event.strength ?? event.amount) / (event.heavy ? 100 : 75)))
      this.runner.hurt(duration, strength, undefined, event.headshot, event.direction && { direction: event.direction })
    }
  }

  holdContact(id: string, duration: number, pose: ContactPose) {
    if (this.target.id === id) this.runner.holdContact(duration, pose)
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
      yaw, direction, elapsed, !isDead(target.vitals), undefined, swordWindup, this.position)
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

  holdContact(id: string, duration: number, pose: ContactPose) {
    if (this.training) for (const target of this.targets) target.holdContact(id, duration, pose)
  }

  /** A shot drawn from a visible gun starts at its muzzle, which draws its own flash. */
  event(event: CombatEvent, phase?: EventPhase, shotOrigin?: { point: Vec3; scale: number }, tick = 0) {
    if (this.training) for (const target of this.targets) target.event(event, tick)
    switch (event.type) {
      case 'shot': {
        const own = event.source === 'player'
        if (event.hitscan && phase !== 'predicted' && shotOrigin) {
          this.pulse().line(shotOrigin.point, event.to, own ? 0xffe5ad : 0xff9f66, 0.035, 0.12)
        }
        // Bolts carry the shot itself. Only a shot with no drawn gun gets a
        // streak and flash here; a drawn gun shows its own flash.
        if (shotOrigin) break
        if (phase !== 'predicted') this.pulse().line(event.from, event.to, own ? 0xffe5ad : 0xff9f66, own ? 0.023 : 0.045, own ? 0.082 : 0.19)
        if (phase !== 'confirmed') this.pulse().flash(event.from, 0xffc373, own ? 0.115 : 0.15, 0.074)
        break
      }
      case 'melee':
        if (!event.heavy) this.pulse().slash(event.from, event.to)
        else {
          this.pulse().line(event.from, event.to, 0xffad62, 0.075, 0.13, 0.65)
          if (event.charge && event.charge > 0.25) {
            const direction = unit(minus(event.to, event.from))
            const back = plus(event.from, scale(direction, -2.2 - event.charge * 2.4))
            this.pulse().line(back, event.from, 0xffbb73, 0.07 + event.charge * 0.07, 0.18)
            this.pulse().hitStar(event.from, 0xffedcc, 0.5 + event.charge * 0.48, 0.15)
          }
        }
        break
      case 'dash': {
        const origin = plus(event.point, vec(0, -0.68))
        const end = plus(origin, scale(event.direction, -1.25))
        this.pulse().line(origin, end, 0xb9ecff, 0.075, 0.11)
        this.pulse().shockwave(origin, plus(origin, event.direction), 0xa5eaff, 0.16)
        break
      }
      case 'launch':
        this.pulse().line(event.point, plus(event.point, scale(event.direction, 1.75)), 0xf0ba83, 0.11, 0.19)
        break
      case 'tether':
        if (event.phase === 'hook') {
          this.pulse().line(event.point, event.to, 0xcf95ff, 0.065, 0.13)
          this.pulse().hitStar(event.to, 0xf0c8ff, 0.85, 0.21)
        } else if (event.phase === 'slingshot') {
          this.pulse().hitStar(event.point, 0xf0c8ff, 0.95, 0.17)
          this.pulse().line(event.point, plus(event.point, scale(unit(minus(event.to, event.point)), 1.65)), 0xcd91ff, 0.06, 0.18)
        }
        break
      case 'maneuver': {
        if (event.kind === 'wall-kick') {
          this.pulse().hitStar(event.point, 0xffde8c, 0.9, 0.16)
          this.pulse().shockwave(event.point, plus(event.point, event.normal), 0xffc489, 0.22)
        } else {
          const skid = plus(event.point, scale(event.normal, 0.13))
          const side = unit(vec(event.direction.z, 0, -event.direction.x))
          const tail = scale(event.direction, -Math.min(2.5, 0.09 * event.speed))
          for (const width of [-0.24, 0.24]) {
            const shoe = plus(skid, scale(side, width))
            this.pulse().line(shoe, plus(shoe, tail), 0xffe2a3, 0.065, 0.21)
          }
          this.pulse().wave(skid, 0.82, 0xffdfaa, 0.20)
        }
        break
      }
      case 'telegraph': {
        // Sword reads, at chest height: commit snaps a hot star, a feint breaks into a cool scatter,
        // a guard rings a pale halo and a whiff collapses into a small gray puff.
        const chest = plus(event.from, vec(0, 1.25))
        if (event.attack === 'heavy' && event.direction) {
          this.pulse().line(event.from, plus(event.from, scale(event.direction, 1.55)), 0xffa362, 0.065, 0.14)
        } else if (event.attack === 'commit') {
          this.pulse().hitStar(event.from, 0xfff0c8, 0.9, 0.13)
          if (event.direction) this.pulse().line(event.from, plus(event.from, scale(event.direction, 1.85)), 0xffd39d, 0.07, 0.14)
        }
        else if (event.attack === 'feint') this.pulse().wave(chest, 1.4, 0x9fdcff, 0.22)
        else if (event.attack === 'guard') this.pulse().wave(event.from, 0.9, 0xeef8ff, 0.3)
        else if (event.attack === 'whiff') this.pulse().flash(chest, 0xa9a9b4, 0.22, 0.2)
        // Air melee: the tech glint is the timing both players learn; open and knockdown mark the punish.
        else if (event.attack === 'tech') this.pulse().hitStar(chest, 0xe8fbff, 0.9, 0.14)
        else if (event.attack === 'open') this.pulse().hitStar(chest, 0xff6a4d, 1.1, 0.2)
        else if (event.attack === 'hang') this.pulse().wave(chest, 1.2, 0xd9f3ff, 0.26)
        else if (event.attack === 'spike') this.pulse().line(chest, plus(chest, vec(0, -2.4)), 0xffad62, 0.12, 0.2)
        else if (event.attack === 'knockdown') this.pulse().wave(plus(event.from, vec(0, -1.1)), 1.6, 0xd7b394, 0.32)
        break
      }
      case 'lunge':
        this.pulse().line(plus(event.from, vec(0, 0.9)), plus(event.from, plus(vec(0, 0.9), scale(event.direction, -1.6))),
          0xffd6a0, 0.09, 0.16)
        break
      case 'area':
        if (!event.authoritative) this.pulse().wave(event.point, event.radius, 0xe5cfa9, 1.14)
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
    if (cue === 'bounce' && to) {
      this.pulse().hitStar(point, color, 0.95, 0.22)
      this.pulse().line(point, to, color, 0.06, 0.16)
    } else if (cue === 'impact' && radius) {
      if (ability === 'meteor' && to) this.pulse().shockwave(point, to, 0xffad69, 0.38)
    } else if (cue === 'impact') {
      this.pulse().hitStar(point, color, 0.47, 0.18)
    } else if (ability === 'meteor') {
      this.pulse().hitStar(point, color, 0.9, 0.18)
      if (to) {
        const direction = unit(minus(to, point))
        this.pulse().line(point, plus(point, scale(direction, 3.4)), color, 0.08, 0.17)
      }
    } else {
      this.pulse().flash(point, color, 0.25, 0.18)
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

import {
  BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry, type BufferGeometry,
  Quaternion, RingGeometry, Scene, SphereGeometry, Vector3,
} from 'three'
import type { CombatArena, CombatEvent } from '../../packages/shared/combat/arena'
import type { EventPhase } from './scrim'
import { targetZones, type TargetDummy } from '../../packages/shared/combat/targets'
import { plus, vec, type Vec3 } from '../../packages/shared/movement/math'

const box = new BoxGeometry(1, 1, 1)
const spark = new OctahedronGeometry(1)
const ring = new RingGeometry(0.92, 1, 32)
const shell = new SphereGeometry(1, 16, 10)
const up = new Vector3(0, 1, 0)
const barMaterial = new MeshBasicMaterial({ color: 0x18182b })
const padMaterials = {
  static: new MeshBasicMaterial({ color: 0x8ceee3, side: DoubleSide }),
  sparring: new MeshBasicMaterial({ color: 0xffa65e, side: DoubleSide }),
  drone: new MeshBasicMaterial({ color: 0xff737a, side: DoubleSide }),
}

class Pulse {
  private life = 0
  private duration = 1
  private opacity = 1
  private growth = 0
  private readonly mesh = new Mesh<BufferGeometry, MeshBasicMaterial>(box, new MeshBasicMaterial({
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

  hide() { this.mesh.visible = false }

  private show(color: number, duration: number, opacity = 1, growth = 0) {
    this.mesh.material.color.setHex(color)
    this.mesh.material.opacity = this.opacity = opacity
    this.mesh.visible = true
    this.life = this.duration = duration
    this.growth = growth
  }

  update(elapsed: number) {
    if (!this.mesh.visible) return
    this.life -= elapsed
    this.mesh.visible = this.life > 0
    const fraction = Math.max(0, this.life / this.duration)
    this.mesh.material.opacity = this.opacity * fraction
    if (this.growth) this.mesh.scale.setScalar(this.growth * (1 - 0.67 * fraction))
  }
}

class DummyView {
  private readonly body = new Group()
  private readonly label = new Group()
  private readonly armor = new MeshStandardMaterial({ roughness: 0.68, flatShading: true })
  private readonly light = new MeshBasicMaterial()
  private readonly fill: Mesh
  private readonly pad: Mesh
  private readonly threat: Pulse
  private readonly arm = new Mesh(box, this.armor)
  private readonly visor = new Mesh(box, this.light)
  private readonly outline = new Mesh(box, barMaterial)
  private readonly legs = [new Mesh(box, barMaterial), new Mesh(box, barMaterial)]

  constructor(scene: Scene, private readonly target: TargetDummy) {
    for (const zone of targetZones) {
      const piece = new Mesh(box, this.armor)
      piece.position.copy(zone.center)
      piece.scale.copy(zone.size)
      if (!zone.headshot) {
        piece.position.y += 0.19
        piece.scale.y -= 0.38
      }
      this.body.add(piece)
    }
    this.legs.forEach((leg, index) => {
      leg.position.set(index ? 0.18 : -0.18, 0.28, 0)
      leg.scale.set(0.23, 0.56, 0.31)
      this.body.add(leg)
    })
    this.outline.position.set(0, 1.54, 0)
    this.outline.scale.set(0.445, 0.39, 0.445)
    this.visor.position.set(0, 1.57, 0)
    this.visor.scale.set(0.46, 0.078, 0.46)
    this.body.add(this.outline, this.visor)
    this.arm.scale.set(0.18, 0.15, 0.62)
    this.arm.position.set(0.34, 1.06, 0.15)
    this.body.add(this.arm)

    this.label.position.set(0, 1.94, 0)
    const rail = new Mesh(box, barMaterial)
    rail.scale.set(0.84, 0.08, 0.02)
    this.fill = new Mesh(box, this.light)
    this.fill.scale.set(0.78, 0.04, 0.022)
    this.label.add(rail, this.fill)
    this.body.add(this.label)
    this.pad = new Mesh(ring, padMaterials[target.behavior])
    this.pad.rotation.x = -Math.PI / 2
    this.pad.scale.setScalar(0.67)
    scene.add(this.body, this.pad)
    this.threat = new Pulse(scene)
  }

  update(rotation: Quaternion, blend: number, tick: number) {
    const target = this.target
    const windup = target.strikeAt > 0
    const hostile = target.behavior !== 'static'
    const stunned = target.health.hasStatus('stun')
    this.body.visible = !target.health.dead
    this.body.position.copy(target.previous).lerp(target.position, blend)
    this.pad.position.copy(this.body.position)
    this.pad.position.y += 0.027
    this.pad.visible = !target.health.dead
    this.armor.color.setHex(windup ? 0xe97342 : hostile ? 0x9a465f : 0x367980)
    this.light.color.setHex(stunned ? 0xa2c6ff : windup ? 0xffec9a : hostile ? 0xff8974 : 0xa5ffee)
    this.fill.scale.x = 0.78 * target.health.value / target.health.max
    this.fill.position.x = -0.39 + this.fill.scale.x / 2
    this.label.quaternion.copy(rotation)
    this.arm.visible = target.behavior === 'drone'
    this.arm.rotation.y = target.velocity.x < 0 ? -0.24 : 0.24
    const stride = Math.min(1, Math.hypot(target.velocity.x, target.velocity.z) / 3) * Math.sin(tick * 0.21)
    this.legs[0].rotation.z = stride * 0.53
    this.legs[1].rotation.z = -stride * 0.53
    if (target.aimPoint && windup && !target.health.dead) {
      const pulse = Math.max(0, 1 - (target.strikeAt - tick) / 39)
      this.threat.line(plus(this.body.position, vec(0, 1.05)), target.aimPoint, 0xff834f, 0.014, 1, 0.23 + 0.5 * pulse)
    } else this.threat.hide()
  }

  hide() {
    this.body.visible = this.pad.visible = false
    this.threat.hide()
  }
}

export class CombatView {
  private readonly targets: DummyView[]
  private readonly pulses: Pulse[]
  private readonly tether: Pulse
  private readonly dive: Pulse
  private readonly defense = new Mesh(shell, new MeshBasicMaterial({
    color: 0xa4deff, depthWrite: false, transparent: true, wireframe: true, opacity: 0.16,
  }))
  private next = 0

  private training = true

  constructor(scene: Scene, private arena: CombatArena) {
    this.targets = arena.targets.map(target => new DummyView(scene, target))
    this.pulses = Array.from({ length: 36 }, () => new Pulse(scene))
    this.tether = new Pulse(scene)
    this.dive = new Pulse(scene)
    scene.add(this.defense)
  }

  setArena(arena: CombatArena, training: boolean) {
    this.arena = arena
    this.training = training
    if (!training) for (const target of this.targets) target.hide()
    for (const pulse of this.pulses) pulse.hide()
  }

  event(event: CombatEvent, phase?: EventPhase) {
    switch (event.type) {
      case 'shot': {
        const own = event.source === 'player'
        if (phase !== 'predicted') {
          this.pulse().line(event.from, event.to, own ? 0xffe5ad : 0xff8a61, own ? 0.018 : 0.028, own ? 0.066 : 0.13)
          if (event.surface) this.pulse().flash(event.to, 0xffcd9a, 0.082, 0.14)
        }
        if (phase !== 'confirmed') this.pulse().flash(event.from, 0xffc373, own ? 0.115 : 0.15, 0.074)
        break
      }
      case 'melee':
        this.pulse().line(event.from, event.to, event.source === 'player' ? 0xd1f7ff : 0xff8556,
          event.heavy ? 0.105 : 0.058, 0.15)
        break
      case 'hit':
        this.pulse().flash(event.point, event.headshot ? 0xffbf64 : 0xc7fff6, event.killed ? 0.28 : 0.14, 0.16)
        break
      case 'parried':
        this.pulse().flash(event.point, 0xb9e6ff, 0.38, 0.18)
        break
      case 'ability':
        if (event.presentation === 'blink') {
          this.pulse().line(event.from, event.to, 0xda9cff, 0.095, 0.24, 0.63)
          this.pulse().flash(event.from, 0xc690ff, 0.35, 0.25)
          this.pulse().flash(event.to, 0xffb4ef, 0.42, 0.3)
        } else if (event.presentation === 'tether') {
          this.pulse().flash(event.to, 0x9bfaff, 0.2, 0.24)
        } else this.pulse().flash(event.from, 0xf5a2ff, 0.31, 0.16)
        break
      case 'area':
        this.pulse().wave(event.point, event.radius, 0xf08aff, 0.48)
        this.pulse().wave(event.point, event.radius * 0.91, 0xffc19a, 0.28)
        this.pulse().flash(plus(event.point, vec(0, 0.23)), 0xff89d2, 0.57, 0.28)
        break
      case 'dash':
        this.pulse().wave(event.point, 0.95, 0xffb477, 0.2)
        break
      case 'death':
      case 'respawn':
        if (phase === 'remote') this.pulse().flash(event.point, 0xffbf94, 0.36, 0.25)
        else if (event.type === 'respawn') for (const pulse of this.pulses) pulse.hide()
        break
    }
  }

  update(elapsed: number, cameraRotation: Quaternion, blend: number, position: Vec3) {
    const { arena } = this
    if (this.training) for (const target of this.targets) target.update(cameraRotation, blend, arena.tick)
    for (const pulse of this.pulses) pulse.update(elapsed)
    const center = plus(position, vec(0, arena.movement.height * 0.66))
    const anchor = arena.effects.tether
    if (anchor) this.tether.line(center, anchor, 0x81eeff, 0.028, 1, 0.83)
    else this.tether.hide()
    if (arena.effects.diving) this.dive.line(plus(center, vec(0, -1)), plus(center, vec(0, 1.8)), 0xe97cff, 0.11, 1, 0.65)
    else this.dive.hide()
    this.defense.visible = !arena.player.dead && (arena.parrying || arena.player.shield > 0)
    this.defense.position.copy(center)
    this.defense.scale.set(0.69, arena.movement.height * 0.65, 0.69)
    this.defense.material.opacity = arena.parrying ? 0.24 : 0.12
  }

  private pulse() {
    const pulse = this.pulses[this.next]
    this.next = (this.next + 1) % this.pulses.length
    return pulse
  }
}

import {
  BoxGeometry, ConeGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, type BufferGeometry,
  Quaternion, RingGeometry, Scene, Vector3,
} from 'three'
import type { CombatArena, CombatEvent } from '../../packages/shared/combat/arena'
import type { EventPhase } from './connection'
import type { TargetDummy } from '../../packages/shared/combat/targets'
import { plus, unit, minus, vec, type Vec3 } from '../../packages/shared/movement/math'

import { Runner } from './rendering'

const box = new BoxGeometry(1, 1, 1)
const spark = new OctahedronGeometry(1)
const ring = new RingGeometry(0.92, 1, 32)
const mechRocketBody = new ConeGeometry(0.16, 0.62, 7)
const mechRocketMaterial = new MeshBasicMaterial({ color: 0xffd49b })
const mechRocketFlame = new MeshBasicMaterial({ color: 0xff7947 })
const up = new Vector3(0, 1, 0)
const barMaterial = new MeshBasicMaterial({ color: 0x18182b })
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
  private readonly runner: Runner
  private readonly label = new Group()
  private readonly fill: Mesh
  private readonly threat: Pulse
  private readonly position = new Vector3()
  private readonly material = new MeshBasicMaterial()

  constructor(scene: Scene, private readonly target: TargetDummy) {
    this.runner = new Runner(scene, target.behavior === 'drone')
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
    if (event.type === 'hit' && event.target === this.target.id) this.runner.hurt()
  }

  update(rotation: Quaternion, blend: number, tick: number, elapsed: number, player: Vec3) {
    const target = this.target
    const windup = target.strikeAt > 0
    this.position.copy(target.previous).lerp(target.position, blend)
    const point = plus(this.position, vec(0, 1.05))
    const direction = unit(minus(target.aimPoint ?? player, point))
    const yaw = Math.atan2(-direction.x, -direction.z)
    this.runner.update(this.position, { height: 1.74, grounded: true, velocity: target.velocity, boost: vec(), plunging: false },
      yaw, direction, elapsed, !target.health.dead, false, false, this.position)
    this.label.visible = !target.health.dead
    this.label.position.copy(this.position)
    this.label.position.y += 1.96
    this.label.quaternion.copy(rotation)
    this.material.color.setHex(windup ? 0xffd6ab : target.behavior === 'drone' ? 0xff9a78 : 0xb8ebe2)
    this.fill.scale.x = 0.60 * target.health.value / target.health.max
    this.fill.position.x = -0.30 + this.fill.scale.x / 2
    if (target.aimPoint && windup && !target.health.dead) {
      const intensity = Math.max(0, 1 - (target.strikeAt - tick) / 39)
      this.threat.line(point, target.aimPoint, 0xff834f, 0.014, 1, 0.23 + 0.5 * intensity)
    } else this.threat.hide()
  }

  hide() {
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
  private readonly mechRockets: { mesh: Group; from: Vector3; to: Vector3; elapsed: number; duration: number }[] = []
  private readonly rocketDirection = new Vector3()

  private training = true

  constructor(private readonly scene: Scene, private arena: CombatArena) {
    this.targets = arena.targets.map(target => new DummyView(scene, target))
    this.pulses = Array.from({ length: 36 }, () => new Pulse(scene))
  }

  setArena(arena: CombatArena, training: boolean) {
    this.arena = arena
    this.training = training
    for (const target of this.targets) training ? target.show() : target.hide()
    for (const pulse of this.pulses) pulse.hide()
    for (const rocket of this.mechRockets) rocket.mesh.removeFromParent()
    this.mechRockets.length = 0
  }

  event(event: CombatEvent, phase?: EventPhase) {
    if (this.training) for (const target of this.targets) target.event(event)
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
      case 'hit':
        this.pulse().flash(event.point, event.headshot ? 0xffbf64 : 0xc7fff6, event.killed ? 0.28 : 0.14, 0.16)
        break
      case 'area':
        this.pulse().wave(event.point, event.radius, 0xe5cfa9, event.authoritative ? 0.48 : 1.14)
        if (event.authoritative) {
          this.pulse().wave(event.point, event.radius * 0.91, 0xffc19a, 0.28)
          this.pulse().flash(plus(event.point, vec(0, 0.23)), 0xfaad6c, 0.57, 0.28)
        }
        break
      case 'mechRocket': {
        const mesh = new Group()
        const body = new Mesh(mechRocketBody, mechRocketMaterial)
        const flame = new Mesh(mechRocketBody, mechRocketFlame)
        flame.scale.setScalar(0.48)
        flame.position.y = -0.43
        mesh.add(body, flame)
        mesh.position.copy(event.from)
        this.mechRockets.push({ mesh, from: new Vector3(event.from.x, event.from.y, event.from.z),
          to: new Vector3(event.to.x, event.to.y, event.to.z), elapsed: 0, duration: event.duration })
        this.scene.add(mesh)
        break
      }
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

  update(elapsed: number, cameraRotation: Quaternion, blend: number) {
    const { arena } = this
    if (this.training) for (const target of this.targets) target.update(cameraRotation, blend, arena.tick, elapsed, plus(arena.movement.position, vec(0, 1.35)))
    for (const pulse of this.pulses) pulse.update(elapsed)
    for (let index = this.mechRockets.length - 1; index >= 0; index--) {
      const rocket = this.mechRockets[index]
      rocket.elapsed += elapsed
      const fraction = Math.min(1, rocket.elapsed / rocket.duration)
      rocket.mesh.position.lerpVectors(rocket.from, rocket.to, fraction)
      rocket.mesh.position.y += Math.sin(fraction * Math.PI) * 2.8
      this.rocketDirection.subVectors(rocket.to, rocket.from)
      this.rocketDirection.y += 2.8 * Math.PI * Math.cos(fraction * Math.PI)
      if (this.rocketDirection.lengthSq() > 1e-8) rocket.mesh.quaternion.setFromUnitVectors(up, this.rocketDirection.normalize())
      if (fraction < 1) continue
      rocket.mesh.removeFromParent()
      this.mechRockets.splice(index, 1)
    }
  }

  private pulse() {
    const pulse = this.pulses[this.next]
    this.next = (this.next + 1) % this.pulses.length
    return pulse
  }
}

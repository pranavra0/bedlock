import { cameraDistance, type MovementMotor } from '../../packages/shared/movement/motor'
import { aimPose, facingOf } from '../../packages/shared/combat/aim'
import { combatTargets, traceShot } from '../../packages/shared/combat/hitboxes'
import { currentWeapon } from '../../packages/shared/combat/weapons'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import { length, type Vec3, plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/match/protocol'
import type { Input } from './input'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'
import { ContactHold, impactFeedback } from './impact-feedback'
import { glanceYaw } from './look-back'

const up = new Vector3(0, 1, 0)
const gooseImpactHold = .64

/** Presentation tuning for the follow camera's motion. Distances are metres, rates are per second. */
export const cameraFeel = {
  /**
   * Chase lag: the rig follows the pilot through a spring in the world, so a burst pulls the pilot away from the
   * lens and the camera catches up. Steady lag is speed / `rate`, capped at `most`.
   */
  lag: { rate: 13, most: 2.1, along: 1, across: 0.5, vertical: 0.55, snap: 8 },
  /** A dash whips the frame: the lens rolls into it and slides the pilot toward the side it left. */
  dash: { roll: 0.13, side: 0.55, decay: 7 },
  /** Wall run: the lens swings off the wall and rolls away from it, Titanfall-style. */
  wall: { side: 1.25, roll: 0.2, rise: -0.15, fov: 5 },
  /** An opponent close ahead: pull back and up so both fighters fit the frame. */
  duel: { reach: 9, cone: 0.35, boom: 0.75, rise: 0.22, fov: 3 },
}

export class FollowCamera {
  readonly view = new PerspectiveCamera(70, 1, 0.09, 300)
  fov = 70
  private readonly lookAt = new Vector3()
  private readonly cameraForward = new Vector3()
  private readonly chaseAnchor = new Vector3(1e6, 0, 0)
  private gooseHold = 0
  private gooseBurst = false
  private readonly gooseImpactEye = new Vector3()
  private readonly contactHold = new ContactHold()
  private baseFov = this.fov
  private impactKick = 0
  private pendingKick = 0
  private readonly impactDirection = new Vector3()
  private readonly pendingImpactDirection = new Vector3()
  private dashKick = 0
  /** How fast the pilot reads on screen, 0–1: drives the FOV, the boom and the speed lines. */
  speedFeel = 0
  private bank = 0
  private surge = 0
  private readonly chasePoint = new Vector3()
  private chasing = false
  private readonly lag = new Vector3()
  private readonly dashDirection = new Vector3()
  private dashPending = false
  private dashTwist = 0
  private duel = 0
  private boom = 0
  private readonly framing = new Vector3()
  private readonly offset = new Vector3()
  private readonly side = new Vector3()
  private readonly swing = new Vector3()
  private motion?: { grounded: boolean; sliding: boolean; vertical: number; wallKick: boolean; tether: boolean }
  private takeoff = 0
  private landing = 0
  private roomFraction = 1
  private shotKick = 0
  private shakeFor = 0
  private shakeDuration = 1
  private shakeStrength = 0

  confirmImpact(strength: number, duration: number, direction?: Vec3) {
    if (this.contactHold.request(duration, 'current', strength)) {
      this.pendingKick = strength
      this.pendingImpactDirection.copy(direction ?? vec())
    }
  }

  clearImpact() {
    this.contactHold.clear()
    this.pendingKick = this.impactKick = 0
    this.impactDirection.set(0, 0, 0)
    this.pendingImpactDirection.set(0, 0, 0)
  }

  dash(direction?: Vec3) {
    this.dashKick = 7
    if (direction) {
      this.dashDirection.set(direction.x, direction.y, direction.z)
      this.dashPending = true
    }
  }

  weaponKick(weapon: PilotWeapon) {
    if (weapon === 'shotgun' || weapon === 'launcher') this.shotKick = weapon === 'launcher' ? 1 : 0.65
  }

  clearMotion() {
    this.motion = undefined
    this.takeoff = this.landing = this.dashKick = this.bank = this.surge = this.boom = this.speedFeel = 0
    this.dashTwist = this.duel = 0
    this.dashPending = this.chasing = false
    this.lag.set(0, 0, 0)
    this.framing.set(0, 0, 0)
    this.shotKick = 0
    this.roomFraction = 1
  }

  /** A huge blast nearby: the view punches wide. */
  blast(strength: number) { this.dashKick = Math.max(this.dashKick, 10 * strength) }

  /** A short shake, scaled by the strength of the impact. */
  shake(strength: number, duration = 0.28) {
    if (strength * duration < this.shakeStrength * this.shakeFor) return
    this.shakeStrength = strength
    this.shakeFor = this.shakeDuration = duration
  }

  /** Frame the goose below the steering point and retain the mouse's full response. */
  chase(point: Vec3, aim: Vec3, arena: Pilot, elapsed: number, boost: number, reduced: boolean) {
    if (this.gooseHold <= 0 || this.gooseBurst || this.chaseAnchor.distanceToSquared(point) > 36) this.chaseAnchor.copy(point)
    else this.chaseAnchor.lerp(point, 1 - Math.exp(-elapsed * 30))
    this.dashKick = this.shakeFor = 0
    this.gooseHold = .47
    this.gooseBurst = false
    const back = unit(vec(-aim.x, Math.max(-.34, -aim.y * .75 + .25), -aim.z))
    const anchor = this.chaseAnchor
    const available = cameraDistance(arena.movement, anchor, back, 4.2 + boost * .9)
    this.view.position.copy(plus(anchor, scale(back, available)))
    this.view.lookAt(this.lookAt.copy(anchor).addScaledVector(aim, 15).addScaledVector(up, .28))
    this.fovToward(this.fov + (reduced ? 0 : boost * 9), elapsed)
  }

  gooseImpact(point: Vec3) {
    if (this.gooseHold <= 0) return
    this.chaseAnchor.copy(point)
    this.gooseImpactEye.copy(this.view.position)
    this.gooseHold = gooseImpactHold
    this.gooseBurst = true
  }

  gooseAftermath(arena: Pilot, elapsed: number, recalling: boolean, reduced: boolean) {
    if ((!recalling && !this.gooseBurst) || this.gooseHold <= 0) {
      this.clearChase()
      return false
    }
    this.gooseHold = Math.max(0, this.gooseHold - elapsed)
    if (this.gooseBurst) {
      const age = gooseImpactHold - this.gooseHold
      const backwards = this.cameraForward.copy(this.gooseImpactEye).sub(this.chaseAnchor).normalize()
      const pullback = reduced ? 0 : 4.7 * (1 - Math.exp(-age * 18))
      const room = cameraDistance(arena.movement, this.gooseImpactEye, backwards, pullback)
      this.view.position.copy(this.gooseImpactEye).addScaledVector(backwards, room)
      this.view.lookAt(this.chaseAnchor)
      this.fovToward(this.fov + (reduced ? 0 : 11 * this.gooseHold / gooseImpactHold), elapsed)
    }
    return true
  }

  clearChase() {
    this.gooseHold = 0
    this.gooseBurst = false
  }

  shoulderView(motor: MovementMotor, eye: Vec3, aim: Pick<Input, 'yaw' | 'pitch'>, firstPerson: boolean, elapsed: number, zoom = false) {
    const view = this.view
    view.rotation.set(aim.pitch, aim.yaw, 0, 'YXZ')
    view.position.copy(eye)
    const back = view.getWorldDirection(this.cameraForward).negate()
    if (!firstPerson) {
      // Clip the whole diagonal boom, including the over-shoulder offset.
      this.side.set(1, 0, 0).applyQuaternion(view.quaternion)
      back.addScaledVector(this.side, .24).normalize()
      const room = Math.max(0, cameraDistance(motor, eye, back, 2.22) - .08)
      this.boom = Math.min(room, MathUtils.damp(this.boom, room, 15, elapsed))
      view.position.addScaledVector(back, this.boom)
      view.lookAt(this.lookAt.copy(eye).addScaledVector(view.getWorldDirection(this.offset), 12))
    } else this.boom = 0
    this.shakeFor = Math.max(0, this.shakeFor - elapsed)
    this.applyShake(1)
    this.fovToward(zoom ? this.fov * .74 : this.fov, elapsed)
    return this.boom
  }

  spectate(operator: Pick<OperatorState, 'position' | 'height' | 'aim'>, arena: Pilot, elapsed: number, ragdoll?: Vec3) {
    const { position, height, aim } = operator
    const facing = facingOf(aim.yaw)
    const anchor = ragdoll ? plus(ragdoll, vec(0, 0.2)) : plus(position, vec(0, height * 0.86))
    const direction = unit(vec(-facing.x + Math.cos(aim.yaw) * 0.13, 0.32, -facing.z - Math.sin(aim.yaw) * 0.13))
    const available = cameraDistance(arena.movement, anchor, direction, 5.2)
    this.view.position.copy(plus(anchor, scale(direction, available)))
    this.lookAt.copy(anchor)
    if (!ragdoll) this.lookAt.addScaledVector(new Vector3(facing.x, aim.pitch * 0.62, facing.z), 4)
    this.view.lookAt(this.lookAt)
    this.fovToward(this.fov, elapsed)
  }

  private applyShake(scale: number) {
    if (this.shakeFor <= 0) return
    const amount = scale * this.shakeStrength * this.shakeFor / this.shakeDuration
    this.view.position.x += (Math.random() - 0.5) * amount
    this.view.position.y += (Math.random() - 0.5) * amount
    this.view.position.z += (Math.random() - 0.5) * amount
  }

  private fovToward(target: number, elapsed: number, impact = 0) {
    this.baseFov = MathUtils.damp(this.baseFov, target, 10, elapsed)
    const next = this.baseFov - impact
    if (Math.abs(this.view.fov - next) <= 0.001) return
    this.view.fov = next
    this.view.updateProjectionMatrix()
  }

  /** `rival` is the nearest live opponent, for framing a close fight. */
  update(position: Vec3, arena: Pilot, input: Input, elapsed: number, weapon?: PilotWeapon, glance?: { point: Vec3; weight: number },
    rival?: Vec3, reduced = false) {
    const m = arena.movement
    const aiming = input.aiming
    if (aiming || reduced) this.clearImpact()
    const contact = this.contactHold.advance(elapsed)
    if (contact.sample) {
      this.impactKick = this.pendingKick
      this.impactDirection.copy(this.pendingImpactDirection)
      this.pendingKick = 0
      this.pendingImpactDirection.set(0, 0, 0)
    } else {
      this.impactKick = MathUtils.damp(this.impactKick, 0, impactFeedback.recoveryRate, elapsed)
      this.impactDirection.multiplyScalar(Math.exp(-elapsed * impactFeedback.recoveryRate))
    }
    this.dashKick = MathUtils.damp(this.dashKick, 0, 14, elapsed)
    this.shotKick *= Math.exp(-elapsed * 17)
    this.shakeFor = Math.max(0, this.shakeFor - elapsed)
    const aim = aimPose(arena.look.aimRig, m, position, input.sampleAim(), arena.look.recoil)
    this.cameraForward.set(aim.direction.x, aim.direction.y, aim.direction.z)
    const ads = arena.look.aimRig.ads
    const speed = length(m.velocity)
    const planar = Math.hypot(m.velocity.x, m.velocity.z)
    const show = reduced ? 0 : (1 - ads) ** 3
    // A quick lens change on acceleration, followed by a slower boom catch-up.
    const forward = this.cameraForward.dot(m.velocity)
    const drive = MathUtils.smoothstep(planar, 4, 18)
    const rush = drive * 0.36 + MathUtils.smoothstep(speed, 12, 50) * 0.64
    const running = m.traversal.wallRun?.normal
    const dive = MathUtils.smoothstep(-m.velocity.y, 5, 32)
    const acceleration = m.grounded ? 0 : this.cameraForward.dot(m.acceleration)
    this.surge = MathUtils.damp(this.surge, MathUtils.smoothstep(acceleration, 12, 90), 11, elapsed)
    const overdrive = MathUtils.smoothstep(speed, 50, 95)
    const slide = m.grounded && m.sliding ? MathUtils.smoothstep(planar, 4, 18) : 0
    const wallKick = m.wallKick > 0
    const line = arena.rig.tether
    const last = this.motion
    if (last && !last.grounded && m.grounded) this.landing = MathUtils.smoothstep(-last.vertical, 3, 19)
    if (last && (!last.wallKick && wallKick || last.sliding && !m.grounded || last.tether && !line && !m.grounded)) this.takeoff = 1
    this.motion = { grounded: m.grounded, sliding: m.grounded && m.sliding, vertical: m.velocity.y, wallKick, tether: Boolean(line) }
    this.landing *= Math.exp(-elapsed * 12)
    this.takeoff *= Math.exp(-elapsed * 6)

    this.side.set(Math.cos(input.yaw), 0, -Math.sin(input.yaw))
    if (this.dashPending) {
      this.dashTwist = MathUtils.clamp(this.side.dot(this.dashDirection), -1, 1)
      this.dashPending = false
    }
    this.dashTwist *= Math.exp(-elapsed * cameraFeel.dash.decay)
    const lateral = this.side.dot(m.velocity)
    const sideForce = this.side.dot(m.acceleration)
    const bankNormal = m.grounded && m.sliding ? this.side.dot(m.surfaceNormal) : 0
    const awayFromWall = wallKick && m.lastWallNormal ? this.side.dot(m.lastWallNormal) : 0
    this.swing.set(0, 0, 0)
    if (line) this.swing.copy(line.anchor).sub(position).normalize()
    const swingSide = this.side.dot(this.swing)
    const dash = this.dashKick / 7

    const wallSide = running ? this.side.dot(running) : 0
    const wall = running ? 1 : 0
    // Close fight ahead: frame both pilots.
    let duelTarget = 0
    if (rival) {
      const dx = rival.x - position.x, dy = rival.y - position.y, dz = rival.z - position.z
      const reach = Math.hypot(dx, dy, dz)
      const ahead = reach > 0.01 ? (this.cameraForward.x * dx + this.cameraForward.y * dy + this.cameraForward.z * dz) / reach : 0
      duelTarget = (1 - MathUtils.smoothstep(reach, cameraFeel.duel.reach * 0.55, cameraFeel.duel.reach))
        * MathUtils.smoothstep(ahead, cameraFeel.duel.cone, cameraFeel.duel.cone + 0.3)
    }
    this.duel = MathUtils.damp(this.duel, duelTarget, 4, elapsed)
    this.speedFeel = MathUtils.damp(this.speedFeel, Math.min(1, (rush * 0.72 + overdrive * 0.28
      + dash * 0.55 + slide * 0.14 + wall * 0.27 + this.surge * 0.22 + dive * 0.2) * show), 16, elapsed)
    this.boom = MathUtils.damp(this.boom,
      rush * 0.5 + overdrive * 0.3 + slide * 0.42 + dash * 1.45 + this.takeoff * 1.1
      + (line ? 0.9 : 0) + dive * 0.85 + this.surge * 0.7 - this.landing * 0.6 + this.duel * cameraFeel.duel.boom, 6, elapsed)
    const sideOffset = MathUtils.clamp(Math.tanh(lateral / 17) * 1.15 + bankNormal * 0.7
      + awayFromWall * 0.7 + swingSide * 0.86 + wallSide * cameraFeel.wall.side - this.dashTwist * cameraFeel.dash.side, -1.7, 1.7)
    const heightOffset = -slide * 0.54 - this.landing * 0.45 + this.swing.y * 0.4
      + Math.tanh(m.velocity.y / 18) * 0.58 - drive * 0.18 + wall * cameraFeel.wall.rise + this.duel * cameraFeel.duel.rise
    this.framing.lerp(this.offset.copy(this.side).multiplyScalar(sideOffset).addScaledVector(up, heightOffset),
      1 - Math.exp(-elapsed * 9))
    // Chase lag, split so bursts along the view read most and sideways or vertical lag doesn't fight the framing.
    const lag = cameraFeel.lag
    if (!this.chasing || this.chasePoint.distanceToSquared(aim.origin) > lag.snap * lag.snap) this.chasePoint.copy(aim.origin)
    else this.chasePoint.lerp(aim.origin, 1 - Math.exp(-elapsed * lag.rate))
    this.chasing = true
    this.lag.copy(this.chasePoint).sub(aim.origin)
    if (this.lag.length() > lag.most) {
      this.lag.setLength(lag.most)
      this.chasePoint.copy(aim.origin).add(this.lag)
    }
    const lagVertical = this.lag.y, lagAcross = this.side.dot(this.lag)
    this.lag.addScaledVector(up, -lagVertical).addScaledVector(this.side, -lagAcross)
      .multiplyScalar(lag.along).addScaledVector(this.side, lagAcross * lag.across).addScaledVector(up, lagVertical * lag.vertical)
    this.offset.copy(this.framing).multiplyScalar(show)
      .addScaledVector(this.cameraForward, (0.78 - this.boom - this.shotKick * 0.42) * show)
      .addScaledVector(this.lag, show)
    const distance = this.offset.length()
    this.view.position.copy(aim.origin)
    this.lookAt.copy(aim.origin).add(this.cameraForward)
    if (distance > 0.001) {
      const target = traceShot(arena, aim.origin, aim.direction, currentWeapon(arena).range, combatTargets(arena))
      const clearance = this.swing.copy(target.point).sub(aim.origin).length()
      this.offset.multiplyScalar(1 / distance)
      const forward = this.offset.dot(this.cameraForward)
      const room = forward > 0 ? Math.min(distance, Math.max(0, clearance - 0.25) / forward) : distance
      if (clearance > 0.25) {
        const fraction = room > 0 ? cameraDistance(m, aim.origin, this.offset, room) / distance : 0
        this.roomFraction = Math.min(fraction, MathUtils.damp(this.roomFraction, fraction, 13, elapsed))
        this.view.position.addScaledVector(this.offset, this.roomFraction * distance)
        // Converge on the gunbot's intended point after moving off the aim ray.
        this.lookAt.copy(target.point)
      }
    }
    if (this.impactDirection.lengthSq() > 0) this.view.position.addScaledVector(this.impactDirection,
      contact.held ? -0.018 * this.impactKick : -0.008 * this.impactKick)
    this.applyShake(0.3 * show)
    this.view.lookAt(this.lookAt)
    // Look-back: a short glance toward the pilot just passed. The aim stays where it was.
    if (glance && ads < 0.05 && !reduced) {
      const from = { x: this.view.position.x, y: this.view.position.y, z: this.view.position.z }
      const yaw = glanceYaw(from, unit(vec(aim.direction.x, 0, aim.direction.z)), glance.point, glance.weight)
      if (yaw) this.view.rotateOnWorldAxis(up, yaw)
    }
    const roll = MathUtils.clamp(Math.tanh(lateral / 24) * 0.085 + MathUtils.clamp(sideForce * 0.00055, -0.06, 0.06) - bankNormal * 0.2
      - awayFromWall * 0.12 + swingSide * 0.095 - wallSide * cameraFeel.wall.roll + this.dashTwist * cameraFeel.dash.roll, -0.26, 0.26)
    this.bank = MathUtils.damp(this.bank, roll, 8, elapsed)
    this.view.rotateZ(this.bank * show)
    const boost = Math.min(23, rush * 11 + overdrive * 6 + slide * 3 + this.takeoff * 4 + (line ? 3.5 : 0)
      + wall * cameraFeel.wall.fov + this.duel * cameraFeel.duel.fov + this.surge * 5 + dive * 3 + MathUtils.smoothstep(forward, 10, 48) * 3) - this.landing * 5
    const aimedFov = weapon === 'sniper' ? 22 : 52
    this.fovToward(this.fov + (boost + this.dashKick + this.shotKick * 2) * show
      + (aimedFov - this.fov) * ads, elapsed, this.impactKick * (1 - ads))
    return aim.direction
  }
}

/** The closest live opponent within duel reach, for the camera's close-fight framing. */
export function nearestRival(position: Vec3, opponents: readonly { position: Vec3; health: number }[]) {
  let best: Vec3 | undefined
  let closest = cameraFeel.duel.reach * cameraFeel.duel.reach
  for (const { position: at, health } of opponents) {
    if (health <= 0) continue
    const distance = (at.x - position.x) ** 2 + (at.y - position.y) ** 2 + (at.z - position.z) ** 2
    if (distance < closest) {
      closest = distance
      best = at
    }
  }
  return best
}

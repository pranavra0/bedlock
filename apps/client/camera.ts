import { cameraDistance } from '../../packages/shared/movement/motor'
import { aimPose, facingOf, titanView } from '../../packages/shared/combat/aim'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import { length, type Vec3, plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/match/protocol'
import type { Input } from './input'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'
import { ContactAnchor, ContactHold, impactFeedback } from './impact-feedback'
import { glanceYaw } from './look-back'

const up = new Vector3(0, 1, 0)
const gooseImpactHold = .64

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
  private readonly contactAnchor = new ContactAnchor()
  private baseFov = this.fov
  private impactKick = 0
  private pendingKick = 0
  private readonly impactDirection = new Vector3()
  private readonly pendingImpactDirection = new Vector3()
  private dashKick = 0
  private bank = 0
  private boom = 0
  private shakeFor = 0
  private shakeDuration = 1
  private shakeStrength = 0

  confirmImpact(strength: number, duration: number, direction?: Vec3) {
    if (this.contactHold.request(duration, 'current')) {
      this.pendingKick = Math.max(this.pendingKick, strength)
      if (direction) this.pendingImpactDirection.set(direction.x, direction.y, direction.z)
    }
  }

  clearImpact() {
    this.contactHold.clear()
    this.contactAnchor.clear()
    this.pendingKick = this.impactKick = 0
    this.impactDirection.set(0, 0, 0)
    this.pendingImpactDirection.set(0, 0, 0)
  }

  dash() { this.dashKick = 4 }

  /** The Titan's Pounce: a wider FOV as it leaves the ground. */
  pounce() { this.dashKick = 7 }

  /** A huge blast nearby: the view punches wide. */
  blast(strength: number) { this.dashKick = Math.max(this.dashKick, 10 * strength) }

  /** A short shake, scaled by how hard the Titan landed. */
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

  spectate(operator: Pick<OperatorState, 'position' | 'height' | 'aim' | 'role'>, arena: Pilot, elapsed: number, ragdoll?: Vec3) {
    const { position, height, aim } = operator
    const facing = facingOf(aim.yaw)
    const anchor = ragdoll ? plus(ragdoll, vec(0, 0.2)) : plus(position, vec(0, height * (operator.role === 'mech' ? 0.78 : 0.86)))
    const direction = unit(vec(-facing.x + Math.cos(aim.yaw) * 0.13, 0.32, -facing.z - Math.sin(aim.yaw) * 0.13))
    const available = cameraDistance(arena.movement, anchor, direction, operator.role === 'mech' ? 11.5 : 5.2)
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

  update(position: Vec3, arena: Pilot, input: Input, elapsed: number, weapon?: PilotWeapon, glance?: { point: Vec3; weight: number }) {
    const m = arena.movement
    const aiming = input.aiming && arena.role !== 'mech'
    if (aiming) this.clearImpact()
    const contact = this.contactHold.advance(elapsed)
    if (contact.sample) {
      this.impactKick = this.pendingKick
      this.impactDirection.copy(this.pendingImpactDirection)
      this.pendingKick = 0
      this.pendingImpactDirection.set(0, 0, 0)
    } else if (!contact.held) {
      this.impactKick = MathUtils.damp(this.impactKick, 0, impactFeedback.recoveryRate, contact.elapsed)
      this.impactDirection.multiplyScalar(Math.exp(-contact.elapsed * impactFeedback.recoveryRate))
    }
    // Hold only the follow origin. Pitch, yaw and collision checks still run every frame.
    const holdingLimit = contact.held ? Math.min(impactFeedback.maxCameraDistance, 0.28 + Math.max(0, this.impactKick - 3) * 0.018) : impactFeedback.maxCameraDistance
    const follow = this.contactAnchor.update(position, contact.held, contact.elapsed, holdingLimit)
    this.dashKick = MathUtils.damp(this.dashKick, 0, 14, elapsed)
    this.shakeFor = Math.max(0, this.shakeFor - elapsed)
    if (arena.role === 'mech') {
      // The same view the simulation casts the Pounce aim from, so the crosshair and the landing agree.
      const { origin, direction: aim } = titanView(m, follow, input)
      this.view.position.set(origin.x, origin.y, origin.z)
      this.applyShake(1)
      this.view.lookAt(this.lookAt.copy(this.view.position).add(this.cameraForward.set(aim.x, aim.y, aim.z)))
      this.fovToward(this.fov + Math.min(9, length(m.velocity) * 0.18) + this.dashKick, elapsed, this.impactKick)
      return aim
    }
    const aim = aimPose(arena.look.aimRig, m, follow, input.sampleAim(), arena.look.recoil)
    this.cameraForward.set(aim.direction.x, aim.direction.y, aim.direction.z)
    const closer = cameraDistance(arena.movement, aim.origin, this.cameraForward, 0.55 * (1 - arena.look.aimRig.ads))
    const ads = arena.look.aimRig.ads
    const speed = length(m.velocity)
    const rush = MathUtils.smoothstep(speed, 9, 44) * (1 - ads)
    this.boom = MathUtils.damp(this.boom, rush * 1.55, 6, elapsed)
    const behind = unit(scale(aim.direction, -1))
    const setback = this.boom > 0.01 ? cameraDistance(m, aim.origin, behind, this.boom) : 0
    this.view.position.copy(aim.origin).addScaledVector(this.cameraForward, closer - setback)
    if (this.impactDirection.lengthSq() > 0) this.view.position.addScaledVector(this.impactDirection,
      contact.held ? -0.018 * this.impactKick : -0.008 * this.impactKick)
    this.applyShake(0.3 * (1 - ads))
    this.view.lookAt(this.lookAt.copy(aim.origin).add(this.cameraForward))
    // Look-back: a short glance toward the pilot just passed. The aim stays where it was.
    if (glance && ads < 0.05) {
      const from = { x: this.view.position.x, y: this.view.position.y, z: this.view.position.z }
      const yaw = glanceYaw(from, unit(vec(aim.direction.x, 0, aim.direction.z)), glance.point, glance.weight)
      if (yaw) this.view.rotateOnWorldAxis(up, yaw)
    }
    const lateral = m.velocity.x * Math.cos(input.yaw) - m.velocity.z * Math.sin(input.yaw)
    this.bank = MathUtils.damp(this.bank, MathUtils.clamp(lateral * 0.004, -0.07, 0.07) * rush, 6, elapsed)
    this.view.rotateZ(this.bank)
    const boost = rush * 13
    const aimedFov = weapon === 'sniper' ? 22 : 52
    this.fovToward(this.fov + boost * (1 - ads) + this.dashKick * (1 - ads * 0.75)
      + (aimedFov - this.fov) * ads, elapsed, this.impactKick * (1 - ads))
    return aim.direction
  }
}

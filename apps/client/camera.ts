import { cameraDistance } from '../../packages/shared/movement/motor'
import { aimPose, directionOf, facingOf } from '../../packages/shared/combat/aim'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import { flat, length, type Vec3, plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/match/protocol'
import type { Input } from './input'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'

export class FollowCamera {
  readonly view = new PerspectiveCamera(70, 1, 0.09, 300)
  fov = 70
  private readonly lookAt = new Vector3()
  private readonly cameraForward = new Vector3()
  private meleeKick = 0
  private dashKick = 0
  private bank = 0
  private boom = 0

  confirmMelee(strength = 4) { this.meleeKick = Math.max(this.meleeKick, strength) }
  dash(empowered: boolean) { this.dashKick = empowered ? 8 : 4 }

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

  private fovToward(target: number, elapsed: number) {
    const next = MathUtils.damp(this.view.fov, target, 10, elapsed)
    if (Math.abs(this.view.fov - next) <= 0.001) return
    this.view.fov = next
    this.view.updateProjectionMatrix()
  }

  update(position: Vec3, arena: Pilot, input: Input, elapsed: number, weapon?: PilotWeapon) {
    const m = arena.movement
    this.meleeKick = MathUtils.damp(this.meleeKick, 0, 17, elapsed)
    this.dashKick = MathUtils.damp(this.dashKick, 0, 14, elapsed)
    if (arena.role === 'mech') {
      const facing = facingOf(input.yaw)
      const anchor = plus(position, vec(0, m.height * 0.78, 0))
      const direction = unit(vec(-facing.x + Math.cos(input.yaw) * 0.12, 0.18, -facing.z - Math.sin(input.yaw) * 0.12))
      const available = cameraDistance(arena.movement, anchor, direction, 11.5)
      this.view.position.copy(plus(anchor, scale(direction, available)))
      const aim = directionOf(input.yaw, input.pitch)
      this.view.lookAt(this.lookAt.copy(this.view.position).add(this.cameraForward.copy(aim)))
      this.fovToward(this.fov + Math.min(9, length(m.velocity) * 0.18) + this.meleeKick, elapsed)
      return aim
    }
    const aim = aimPose(arena.look.aimRig, m, position, input.sampleAim(), arena.look.recoil)
    this.cameraForward.set(aim.direction.x, aim.direction.y, aim.direction.z)
    const closer = cameraDistance(arena.movement, aim.origin, this.cameraForward, 0.55 * (1 - arena.look.aimRig.ads))
    const ads = arena.look.aimRig.ads
    const speed = length(m.velocity)
    const rush = MathUtils.smoothstep(speed, 9, 44) * (1 - ads)
    this.boom = MathUtils.damp(this.boom, rush * 1.55, 6, elapsed)
    const behind = unit(scale(aim.direction, -1))
    const setback = this.boom > 0.01 ? cameraDistance(m, aim.origin, behind, this.boom) : 0
    this.view.position.copy(aim.origin).addScaledVector(this.cameraForward, closer - setback)
    this.view.lookAt(this.lookAt.copy(aim.origin).add(this.cameraForward))
    const lateral = m.velocity.x * Math.cos(input.yaw) - m.velocity.z * Math.sin(input.yaw)
    this.bank = MathUtils.damp(this.bank, MathUtils.clamp(lateral * 0.004, -0.07, 0.07) * rush, 6, elapsed)
    this.view.rotateZ(this.bank)
    const boost = rush * 13
    const aimedFov = weapon === 'precision' ? 22 : 52
    this.fovToward(this.fov + (boost + this.meleeKick) * (1 - ads) + this.dashKick * (1 - ads * 0.75)
      + (aimedFov - this.fov) * ads, elapsed)
    return aim.direction
  }
}

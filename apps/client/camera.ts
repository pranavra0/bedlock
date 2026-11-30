import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import type { CombatArena } from '../../packages/shared/combat/arena'
import { flat, length, type Vec3 } from '../../packages/shared/movement/math'
import { facingOf } from '../../packages/shared/combat/aim'
import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/scrim/protocol'
import type { Input } from './input'

export class FollowCamera {
  readonly view = new PerspectiveCamera(70, 1, 0.09, 190)
  fov = 70
  recoil = true
  private readonly lookAt = new Vector3()

  spectate(operator: OperatorState, arena: CombatArena, elapsed: number) {
    const { position, height, aim } = operator
    const facing = facingOf(aim.yaw)
    const anchor = plus(position, vec(0, height * 0.86))
    const direction = unit(vec(-facing.x + Math.cos(aim.yaw) * 0.13, 0.32, -facing.z - Math.sin(aim.yaw) * 0.13))
    const available = arena.movement.cameraDistance(anchor, direction, 5.2)
    this.view.position.copy(plus(anchor, scale(direction, available)))
    this.view.lookAt(this.lookAt.copy(anchor).addScaledVector(new Vector3(facing.x, aim.pitch * 0.62, facing.z), 4))
    this.fovToward(this.fov, elapsed)
  }

  private fovToward(target: number, elapsed: number) {
    const next = MathUtils.damp(this.view.fov, target, 10, elapsed)
    if (Math.abs(this.view.fov - next) <= 0.001) return
    this.view.fov = next
    this.view.updateProjectionMatrix()
  }

  update(position: Vec3, arena: CombatArena, input: Input, elapsed: number) {
    const m = arena.movement
    const aim = arena.aimRig.pose(m, position, input.sampleAim(), arena.recoil)
    this.view.position.copy(aim.origin)
    this.view.lookAt(this.lookAt.copy(aim.origin).add(aim.direction))
    if (this.recoil && !arena.arsenal) this.view.rotateZ(-arena.recoil * 0.28)

    const ads = arena.aimRig.ads
    const boost = MathUtils.clamp((length(flat(m.velocity)) - 7) * 0.58, 0, 7)
    this.fovToward(this.fov + boost * (1 - ads) - 12 * ads, elapsed)
    return aim.direction
  }
}

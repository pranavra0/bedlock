import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import type { CombatArena } from '../../packages/shared/combat/arena'
import { flat, length, type Vec3 } from '../../packages/shared/movement/math'
import type { Input } from './input'

export class FollowCamera {
  readonly view = new PerspectiveCamera(70, 1, 0.09, 190)
  fov = 70
  recoil = true
  private readonly lookAt = new Vector3()

  update(position: Vec3, arena: CombatArena, input: Input, elapsed: number) {
    const m = arena.movement
    const aim = arena.aimRig.pose(m, position, input.sampleAim(), arena.recoil)
    this.view.position.copy(aim.origin)
    this.view.lookAt(this.lookAt.copy(aim.origin).add(aim.direction))
    if (this.recoil) this.view.rotateZ(-arena.recoil * 0.28)

    const ads = arena.aimRig.ads
    const boost = MathUtils.clamp((length(flat(m.velocity)) - 7) * 0.58, 0, 7)
    const targetFov = this.fov + boost * (1 - ads) - 12 * ads
    const nextFov = MathUtils.damp(this.view.fov, targetFov, 10, elapsed)
    if (Math.abs(this.view.fov - nextFov) > 0.001) {
      this.view.fov = nextFov
      this.view.updateProjectionMatrix()
    }
    return aim.direction
  }
}

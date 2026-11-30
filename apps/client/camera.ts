import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import type { MovementController } from '../../packages/shared/movement/controller'
import { flat, length } from '../../packages/shared/movement/math'
import type { Input } from './input'

export class FollowCamera {
  readonly view = new PerspectiveCamera(70, 1, 0.09, 190)
  fov = 70
  shoulder = 1
  private offset = 0.72
  private distance = 4.8
  private height = 1.5
  private readonly look = new Vector3()
  private readonly anchor = new Vector3()
  private readonly boom = new Vector3()

  reset() {
    this.height = 1.5
    this.distance = 4.8
  }

  update(position: Vector3, player: MovementController, input: Input, elapsed: number) {
    const { yaw, pitch } = input
    const cos = Math.cos(pitch)
    this.look.set(-Math.sin(yaw) * cos, Math.sin(pitch), -Math.cos(yaw) * cos)
    this.offset = MathUtils.damp(this.offset, this.shoulder * 0.72, 12, elapsed)
    this.height = MathUtils.damp(this.height, player.height * 0.83, 14, elapsed)
    this.anchor.copy(position)
    this.anchor.y += this.height
    this.boom.set(Math.cos(yaw) * this.offset, 0.24, -Math.sin(yaw) * this.offset)
    this.boom.addScaledVector(this.look, -4.65)
    const desired = this.boom.length()
    this.boom.divideScalar(desired)
    const available = player.cameraDistance(this.anchor, this.boom, desired)
    this.distance = Math.min(available, MathUtils.damp(this.distance, desired, 9, elapsed))
    this.view.position.copy(this.anchor).addScaledVector(this.boom, this.distance)
    this.view.lookAt(this.view.position.clone().add(this.look))

    const boost = MathUtils.clamp((length(flat(player.velocity)) - 7) * 0.65, 0, 8)
    const nextFov = MathUtils.damp(this.view.fov, this.fov + boost, 7, elapsed)
    if (Math.abs(this.view.fov - nextFov) > 0.001) {
      this.view.fov = nextFov
      this.view.updateProjectionMatrix()
    }
  }
}

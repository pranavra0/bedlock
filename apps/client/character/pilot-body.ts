import { Group, Matrix4, type Object3D } from 'three'

export class PilotBody extends Group {
  private posed = false
  private poseParent: Object3D | null = null
  private readonly parentMatrix = new Matrix4()

  invalidatePose() { this.posed = false }

  updatePose() {
    super.updateMatrixWorld(true)
    this.posed = true
    this.poseParent = this.parent
    if (this.parent) this.parentMatrix.copy(this.parent.matrixWorld)
  }

  override updateMatrixWorld(force?: boolean) {
    // Attachment sampling already propagated the whole pose. A scene update
    // needs to revisit it only if the pose or its parent moved in the meantime.
    if (this.posed && this.parent === this.poseParent
      && (!this.parent || this.parentMatrix.equals(this.parent.matrixWorld))) return
    this.posed = false
    super.updateMatrixWorld(force)
  }
}

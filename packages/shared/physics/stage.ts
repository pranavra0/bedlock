import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3 } from '../movement/math'

export interface StageBox {
  center: Vec3
  size: Vec3
  rotation?: { x: number; y: number; z: number; w: number }
  tone: 'floor' | 'steel' | 'ramp' | 'ledge' | 'wall' | 'facade'
}

export function createStage(boxes: StageBox[]) {
  const world = new RAPIER.World(vec())
  for (const { center, size, rotation } of boxes) {
    const collider = RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
      .setTranslation(center.x, center.y, center.z)
    if (rotation) collider.setRotation(rotation)
    world.createCollider(collider)
  }
  world.step()
  return world
}

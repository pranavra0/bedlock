import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3 } from '../movement/math'

export type StageTone = 'floor' | 'bank' | 'steel' | 'ramp' | 'ledge' | 'wall' | 'facade' | 'oxide'

export interface StageBox {
  center: Vec3
  size: Vec3
  rotation?: { x: number; y: number; z: number; w: number }
  tone: StageTone
}

export interface StageHull {
  vertices: readonly Vec3[]
  faces: readonly number[]
  tone: StageTone
}

export type StageSolid = StageBox | StageHull

export function createStage(solids: readonly StageSolid[]) {
  const world = new RAPIER.World(vec())
  for (const solid of solids) {
    if ('vertices' in solid) {
      const points = new Float32Array(solid.vertices.flatMap(({ x, y, z }) => [x, y, z]))
      const collider = RAPIER.ColliderDesc.convexHull(points)
      if (!collider) throw new Error('Invalid convex terrain panel')
      world.createCollider(collider)
      continue
    }
    const { center, size, rotation } = solid
    const collider = RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
      .setTranslation(center.x, center.y, center.z)
    if (rotation) collider.setRotation(rotation)
    world.createCollider(collider)
  }
  world.step()
  return world
}

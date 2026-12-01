import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3 } from '../movement/math'
import { roadMesh } from './road'

// Pilots use Rapier for terrain queries. Combat hitboxes are swept separately.
export const terrainQueries = 0x0001_0001
export const characterGroups = 0x0002_0000

export type StageTone = 'floor' | 'bank' | 'steel' | 'deck' | 'ramp' | 'ledge' | 'wall' | 'facade' | 'oxide'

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

export interface StageRoad extends StageBox {
  edgeRise: number
  openEnd?: 'start' | 'end'
}

export type StageSolid = StageBox | StageHull | StageRoad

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
    const collider = 'edgeRise' in solid ? roadCollider(solid)
      : RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
    collider.setTranslation(center.x, center.y, center.z)
    if (rotation) collider.setRotation(rotation)
    world.createCollider(collider)
  }
  world.step()
  return world
}

function roadCollider(road: StageRoad) {
  const { vertices, asphalt, stripes, shoulders, shell } = roadMesh(road)
  return RAPIER.ColliderDesc.trimesh(new Float32Array(vertices.flatMap(({ x, y, z }) => [x, y, z])),
    new Uint32Array([...asphalt, ...stripes, ...shoulders, ...shell]), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
}

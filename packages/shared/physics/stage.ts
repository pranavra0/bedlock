import RAPIER from '@dimforge/rapier3d-compat'
import { vec, plus, minus, length, unit, type Vec3 } from '../movement/math'
import { roadMesh } from './road'

// Pilots use Rapier for terrain queries. Combat hitboxes are swept separately.
export const terrainQueries = 0x0001_0001
export const characterGroups = 0x0002_0000
export const upright = { x: 0, y: 0, z: 0, w: 1 }
export const cut = 0.002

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

const stageColliders = new WeakMap<RAPIER.World, Map<StageSolid, RAPIER.Collider>>()

export function createStage(solids: readonly StageSolid[]) {
  const world = new RAPIER.World(vec())
  stageColliders.set(world, new Map())
  for (const solid of solids) addStageCollider(world, solid)
  world.step()
  return world
}

export function addStageCollider(world: RAPIER.World, solid: StageSolid) {
  let collider: RAPIER.ColliderDesc | null
  if ('vertices' in solid) {
    const points = new Float32Array(solid.vertices.flatMap(({ x, y, z }) => [x, y, z]))
    collider = RAPIER.ColliderDesc.convexHull(points)
    if (!collider) throw new Error('Invalid convex terrain panel')
  } else {
    const { center, size, rotation } = solid
    collider = 'edgeRise' in solid ? roadCollider(solid)
      : RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
    collider.setTranslation(center.x, center.y, center.z)
    if (rotation) collider.setRotation(rotation)
  }
  const created = world.createCollider(collider)
  stageColliders.get(world)!.set(solid, created)
  return created
}

export function removeStageCollider(world: RAPIER.World, solid: StageSolid) {
  const colliders = stageColliders.get(world)!
  const collider = colliders.get(solid)
  if (!collider) return
  world.removeCollider(collider, false)
  colliders.delete(solid)
}

function roadCollider(road: StageRoad) {
  const { vertices, asphalt, stripes, shoulders, shell } = roadMesh(road)
  return RAPIER.ColliderDesc.trimesh(new Float32Array(vertices.flatMap(({ x, y, z }) => [x, y, z])),
    new Uint32Array([...asphalt, ...stripes, ...shoulders, ...shell]), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
}

export function sweepStage(world: RAPIER.World, origin: Vec3, direction: Vec3, shape: RAPIER.Shape, distance: number) {
  return world.castShape(origin, upright, direction, shape, 0, distance, true, undefined, terrainQueries)
}

export function stageRay(world: RAPIER.World, ray: RAPIER.Ray, distance: number) {
  return world.castRay(ray, distance, true, undefined, terrainQueries)
}

export function stageSurface(world: RAPIER.World, origin: Vec3, direction: Vec3, distance: number, solid = true) {
  return world.castRayAndGetNormal(new RAPIER.Ray(origin, direction), distance, solid, undefined, terrainQueries)
}

export function canPlace(world: RAPIER.World, position: Vec3, radius: number) {
  return !world.intersectionWithShape(position, upright, new RAPIER.Ball(radius), undefined, terrainQueries)
}

export function groundPosition(world: RAPIER.World, position: Vec3, depth: number) {
  const from = plus(position, vec(0, 0.3))
  const hit = stageSurface(world, from, vec(0, -1), depth, false)
  if (hit && hit.normal.y >= 0.65) return plus(from, vec(0, 0.12 - hit.timeOfImpact))
}

export function distanceToTerrain(world: RAPIER.World, origin: Vec3, direction: Vec3, distance: number) {
  return stageRay(world, new RAPIER.Ray(origin, direction), distance)?.timeOfImpact ?? distance
}

export function hasClearPath(world: RAPIER.World, from: Vec3, to: Vec3) {
  const delta = minus(to, from)
  const distance = length(delta)
  return distance < cut || distanceToTerrain(world, from, unit(delta), distance) >= distance - 0.04
}

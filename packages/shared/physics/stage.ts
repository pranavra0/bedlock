import RAPIER from '@dimforge/rapier3d-compat'
import { vec, plus, minus, length, unit, type Vec3 } from '../movement/math'
import { roadMesh, sweepMesh } from './road'
import { castStageShape, markHeightfieldWorld, stageRays, terrainQueries, upright } from './stage-queries'
import { fallDeathY } from '../movement/tuning'
export { terrainQueries, upright } from './stage-queries'

// Pilots use Rapier for terrain queries. Combat hitboxes are swept separately.
export const characterGroups = 0x0002_0000
export const cut = 0.002

export type StageTone = 'floor' | 'bank' | 'steel' | 'deck' | 'ramp' | 'ledge' | 'wall' | 'facade' | 'oxide' | 'terrain' | 'cliff'

export interface StageBox {
  center: Vec3
  size: Vec3
  rotation?: { x: number; y: number; z: number; w: number }
  tone: StageTone
}

export interface StageHull {
  /** Authored concave surface; ordinary hulls keep convex collision. */
  mesh?: true
  vertices: readonly Vec3[]
  faces: readonly number[]
  tone: StageTone
}

export interface StageRoad extends StageBox {
  edgeRise: number
  openEnd?: 'start' | 'end'
}

/** Rolling ground. See `heightfield.ts` for the layout of `heights`. */
export interface StageHeightfield {
  /** World position of the grid center at height 0. */
  center: Vec3
  size: { x: number; z: number }
  /** Cell counts. `heights` has (rows + 1) × (cols + 1) entries. */
  rows: number
  cols: number
  heights: Float32Array
  tone: 'terrain'
}

/** A deck or pipe swept along a world-space centerline. See `sweepMesh` in `road.ts`. */
export interface StageSweep {
  /** Top centerline, sampled every couple of units. */
  path: readonly Vec3[]
  width: number
  profile: 'road' | 'halfpipe' | 'quarterpipe'
  /** Edge rise: the crown of a road, or the wall height of a pipe. */
  curl?: number
  /** Superelevation per path sample: rise across per unit of width, positive lifting the right edge. */
  bank?: readonly number[]
  thickness: number
  openEnd?: 'start' | 'end' | 'both'
  tone: StageTone
}

export type StageSolid = StageBox | StageHull | StageRoad | StageHeightfield | StageSweep

const stageColliders = new WeakMap<RAPIER.World, Map<StageSolid, RAPIER.Collider>>()

export type StageSource = readonly StageSolid[] | (() => RAPIER.World)

export function createStage(solids: StageSource): RAPIER.World {
  if (typeof solids === 'function') return solids()
  const world = new RAPIER.World(vec())
  stageColliders.set(world, new Map())
  for (const solid of solids) addStageCollider(world, solid)
  world.step()
  return world
}

const fallDeaths = new WeakMap<RAPIER.World, number>()

/** The height below which anything on this stage is lost. Maps with a deep underside set their own. */
export function fallDeathOf(world: RAPIER.World) {
  return fallDeaths.get(world) ?? fallDeathY
}

/** Reuse the initialized broad phase and terrain shapes for an authored map. */
export function stageTemplate(solids: readonly StageSolid[], { fallDeath }: { fallDeath?: number } = {}): () => RAPIER.World {
  let template: { bytes: Uint8Array; handles: [StageSolid, number][] } | undefined
  return () => {
    if (!template) {
      const world = createStage(solids)
      if (fallDeath !== undefined) fallDeaths.set(world, fallDeath)
      template = {
        bytes: world.takeSnapshot(),
        handles: Array.from(stageColliders.get(world)!, ([solid, collider]) => [solid, collider.handle]),
      }
      return world
    }

    // Each restored world owns its colliders, including later fractures and salvage.
    const world = RAPIER.World.restoreSnapshot(template.bytes)
    if (solids.some(solid => 'heights' in solid)) markHeightfieldWorld(world)
    if (fallDeath !== undefined) fallDeaths.set(world, fallDeath)
    stageColliders.set(world, new Map(template.handles.map(([solid, handle]) => [solid, world.getCollider(handle)])))
    return world
  }
}

export function addStageCollider(world: RAPIER.World, solid: StageSolid) {
  let collider: RAPIER.ColliderDesc | null
  if ('heights' in solid) {
    const { rows, cols, heights, size, center } = solid
    collider = RAPIER.ColliderDesc.heightfield(rows, cols, heights, vec(size.x, 1, size.z), RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
    collider.setTranslation(center.x, center.y, center.z)
    markHeightfieldWorld(world)
  } else if ('path' in solid) {
    collider = meshCollider(sweepMesh(solid))
  } else if ('vertices' in solid) {
    const points = new Float32Array(solid.vertices.flatMap(({ x, y, z }) => [x, y, z]))
    collider = solid.mesh
      ? RAPIER.ColliderDesc.trimesh(points, new Uint32Array(solid.faces), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      : RAPIER.ColliderDesc.convexHull(points)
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
  return meshCollider(roadMesh(road))
}

function meshCollider({ vertices, asphalt, stripes, shoulders, shell }: ReturnType<typeof roadMesh>) {
  return RAPIER.ColliderDesc.trimesh(new Float32Array(vertices.flatMap(({ x, y, z }) => [x, y, z])),
    new Uint32Array([...asphalt, ...stripes, ...shoulders, ...shell]), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
}

export function sweepStage(world: RAPIER.World, origin: Vec3, direction: Vec3, shape: RAPIER.Shape, distance: number) {
  return castStageShape(world, origin, direction, shape, 0, distance, true)
}

export function stageRay(world: RAPIER.World, ray: RAPIER.Ray, distance: number) {
  return stageRays.cast(world, ray.origin, ray.dir, distance)
}

export function stageSurface(world: RAPIER.World, origin: Vec3, direction: Vec3, distance: number, solid = true) {
  return stageRays.castAndGetNormal(world, origin, direction, distance, solid)
}

export function canPlace(world: RAPIER.World, position: Vec3, radius: number) {
  return !world.intersectionWithShape(position, upright, new RAPIER.Ball(radius), undefined, terrainQueries)
}

export function groundPosition(world: RAPIER.World, position: Vec3, depth: number) {
  const from = plus(position, vec(0, 0.3))
  const hit = stageSurface(world, from, vec(0, -1), depth, false)
  if (hit && hit.normal.y >= 0.65) return plus(from, vec(0, 0.12 - hit.timeOfImpact))
  return undefined
}

export function distanceToTerrain(world: RAPIER.World, origin: Vec3, direction: Vec3, distance: number) {
  return stageRays.cast(world, origin, direction, distance)?.timeOfImpact ?? distance
}

export function hasClearPath(world: RAPIER.World, from: Vec3, to: Vec3) {
  const delta = minus(to, from)
  const distance = length(delta)
  return distance < cut || distanceToTerrain(world, from, unit(delta), distance) >= distance - 0.04
}

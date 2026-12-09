import RAPIER from '@dimforge/rapier3d-compat'
import type { Vec3 } from '../movement/math'

export const terrainQueries = 0x0001_0001
export const upright = { x: 0, y: 0, z: 0, w: 1 }

type SweepShape = RAPIER.Ball | RAPIER.Capsule
type RawShape = ReturnType<SweepShape['intoRaw']>
const balls = new Map<number, RawShape>()
const capsules = new Map<number, Map<number, RawShape>>()
let cachedShapes = 0
const resultBuffer = new Float32Array(16)
const noFilter = () => undefined

function makeInputs() {
  return {
    origin: RAPIER.VectorOps.intoRaw({ x: 0, y: 0, z: 0 }),
    direction: RAPIER.VectorOps.intoRaw({ x: 0, y: 0, z: 0 }),
    rotation: RAPIER.RotationOps.intoRaw(upright),
  }
}

let inputs: ReturnType<typeof makeInputs> | undefined

// Rapier 0.21 drops a vertical ray that lies within about 1e-5 of a heightfield column line.
// Authored points such as x = 0 sit exactly on those lines, so vertical rays step just aside.
const heightfieldWorlds = new WeakSet<RAPIER.World>()
const columnClearance = 3e-5
export function markHeightfieldWorld(world: RAPIER.World) { heightfieldWorlds.add(world) }

function rayInputs(world: RAPIER.World, origin: Vec3, direction: Vec3) {
  const current = setCastInputs(origin, direction)
  if (direction.x === 0 && direction.z === 0 && heightfieldWorlds.has(world)) current.origin.x += columnClearance
  return current
}

function setCastInputs(origin: Vec3, direction: Vec3) {
  const current = inputs ??= makeInputs()
  const { origin: from, direction: along } = current
  from.x = origin.x
  from.y = origin.y
  from.z = origin.z
  along.x = direction.x
  along.y = direction.y
  along.z = direction.z
  return current
}

export const stageRays = {
  cast(world: RAPIER.World, origin: Vec3, direction: Vec3, distance: number, solid = true) {
    const { origin: from, direction: along } = rayInputs(world, origin, direction)
    const raw = world.broadPhase.raw.castRay(world.narrowPhase.raw, world.bodies.raw, world.colliders.raw,
      from, along, distance, solid, 0, terrainQueries, null, null, noFilter)
    return raw ? RAPIER.RayColliderHit.fromRaw(world.colliders, raw) : null
  },

  castAndGetNormal(world: RAPIER.World, origin: Vec3, direction: Vec3, distance: number, solid: boolean,
    exclude?: RAPIER.Collider) {
    const { origin: from, direction: along } = rayInputs(world, origin, direction)
    const raw = world.broadPhase.raw.castRayAndGetNormal(world.narrowPhase.raw, world.bodies.raw, world.colliders.raw,
      from, along, distance, solid, 0, terrainQueries, exclude?.handle ?? null, null, noFilter)
    return raw ? RAPIER.RayColliderIntersection.fromBuffer(world.colliders, raw) : null
  },
}

function rawSweepShape(shape: SweepShape) {
  const { radius } = shape
  const halfHeight = shape instanceof RAPIER.Capsule ? shape.halfHeight : undefined
  const key = halfHeight ?? radius
  let cache = halfHeight === undefined ? balls : capsules.get(radius)
  const existing = cache?.get(key)
  if (existing) return existing

  // A fixed bound also covers callers that create shapes with changing sizes.
  if (cachedShapes >= 32) {
    for (const shapes of [balls, ...capsules.values()]) {
      for (const raw of shapes.values()) raw.free()
      shapes.clear()
    }
    capsules.clear()
    cachedShapes = 0
    cache = halfHeight === undefined ? balls : undefined
  }
  if (!cache) capsules.set(radius, cache = new Map())
  const raw = shape.intoRaw()
  cache.set(key, raw)
  cachedShapes++
  return raw
}

// Rapier 0.21's public cast allocates Wasm shapes, vectors and rotations for
// each call. These sweeps use a fixed rotation and groups with no user
// callback, so the synchronous native query can borrow reusable inputs.
export const stageShapeSweeps = {
  cast(world: RAPIER.World, origin: Vec3, direction: Vec3, shape: SweepShape,
    margin: number, distance: number, stop: boolean, exclude?: RAPIER.Collider) {
    const raw = rawSweepShape(shape)
    const { origin: from, direction: along, rotation } = setCastInputs(origin, direction)

    const hit = world.broadPhase.raw.castShape(world.narrowPhase.raw, world.bodies.raw, world.colliders.raw,
      from, rotation, along, raw, margin, distance, stop, 0, terrainQueries, exclude?.handle ?? null, null, noFilter)
    if (!hit) return null
    try {
      const collider = world.getCollider(hit.colliderHandle())
      hit.getComponents(resultBuffer)
      return RAPIER.ColliderShapeCastHit.fromBuffer(collider, resultBuffer)
    } finally {
      hit.free()
    }
  },
}

export function castStageShape(world: RAPIER.World, origin: Vec3, direction: Vec3, shape: RAPIER.Shape,
  margin: number, distance: number, stop: boolean, exclude?: RAPIER.Collider) {
  if (shape instanceof RAPIER.Ball && shape.intoRaw === RAPIER.Ball.prototype.intoRaw
    && shape.radius > 0 && Number.isFinite(shape.radius)) {
    return stageShapeSweeps.cast(world, origin, direction, shape, margin, distance, stop, exclude)
  }
  if (shape instanceof RAPIER.Capsule && shape.intoRaw === RAPIER.Capsule.prototype.intoRaw
    && shape.radius > 0 && Number.isFinite(shape.radius) && shape.halfHeight > 0 && Number.isFinite(shape.halfHeight)) {
    return stageShapeSweeps.cast(world, origin, direction, shape, margin, distance, stop, exclude)
  }
  return world.castShape(origin, upright, direction, shape, margin, distance, stop, undefined, terrainQueries, exclude)
}

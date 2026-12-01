import { vec, type Vec3, plus, minus, length, unit } from '../movement/math'
import type { Pilot } from './combatant'
import { upright } from './targets'
import RAPIER from '@dimforge/rapier3d-compat'
import { terrainQueries } from '../physics/stage'

export const cut = 0.002

export const still = vec()

export function hasClearPath(entity: Pilot, from: Vec3, to: Vec3) { return visible(entity, from, to) }

export function distanceToTerrain(entity: Pilot, origin: Vec3, direction: Vec3, range: number) { return wallDistance(entity, origin, direction, range) }

export function canPlace(entity: Pilot, position: Vec3, radius: number) {
  return !entity.world.terrain.intersectionWithShape(position, upright, new RAPIER.Ball(radius),
    undefined, terrainQueries, entity.movement.physics.collider)
}

export function hasClearSweep(entity: Pilot, position: Vec3, direction: Vec3, distance: number, shape: RAPIER.Shape) {
  return !entity.world.terrain.castShape(position, upright, direction, shape, 0, distance, true,
    undefined, terrainQueries, entity.movement.physics.collider)
}

export function groundPosition(entity: Pilot, position: Vec3, depth: number) {
  const from = plus(position, vec(0, 0.3))
  const hit = entity.world.terrain.castRayAndGetNormal(new RAPIER.Ray(from, vec(0, -1)), depth, false,
    undefined, terrainQueries, entity.movement.physics.collider)
  if (!hit || hit.normal.y < 0.65) return
  return plus(from, vec(0, 0.12 - hit.timeOfImpact))
}

export function wallDistance(entity: Pilot, origin: Vec3, direction: Vec3, distance: number) {
  return entity.world.terrain.castRay(new RAPIER.Ray(origin, direction), distance, true,
    undefined, terrainQueries, entity.movement.physics.collider)?.timeOfImpact ?? distance
}

export function visible(entity: Pilot, from: Vec3, to: Vec3) {
  const delta = minus(to, from)
  const distance = length(delta)
  return distance < cut || wallDistance(entity, from, unit(delta), distance) >= distance - 0.04
}

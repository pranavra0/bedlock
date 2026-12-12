import type { Ability } from '../../content/abilities/pilot'
import { component, type Entity } from '../ecs/world'
import { dot, length, minus, plus, reject, scale, type Vec3 } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import { lifetime, ownership, transform } from './components'
import { effectSlot } from './spatial'
import type { CombatWorld } from './world'

export interface Grip {
  steering: number
  drag: number
}

export interface Chill extends Grip {
  until: number
  cue: Ability
  source: Entity
}

export const chillTarget = component<true>('susceptible to chill')
export const chilled = component<Chill>('temporary chill')

export interface SlickSurface extends Grip {
  normal: Vec3
  radius: number
  from: number
  cue?: Ability
}

export const slickSurface = component<SlickSurface>('low traction surface')

export function spawnSlickSurface(world: CombatWorld, id: Entity, source: Entity, point: Vec3, surface: SlickSurface, until: number) {
  world.entities.create(id)
  world.entities.set(id, transform, { position: point })
  world.entities.set(id, slickSurface, surface)
  world.entities.set(id, lifetime, { until })
  world.entities.set(id, ownership, { origin: source, lifecycle: source })
  world.entities.set(id, effectSlot, { key: id })
}

export function chillOf(world: CombatWorld, id: Entity) {
  const chill = world.entities.get(id, chilled)
  return chill && chill.until > world.tick ? chill : undefined
}

/** Sample at the feet, against the actual contact plane. Ice can overlap without multiplying the debuff. */
export function surfaceGrip(world: CombatWorld, point: Vec3, normal: Vec3): Grip | undefined {
  let result: Grip | undefined
  for (const [, surface, pose, life] of world.entities.query(slickSurface, transform, lifetime)) {
    if (world.tick >= life.until || dot(surface.normal, normal) < 0.82) continue
    const offset = minus(point, pose.position)
    if (Math.abs(dot(offset, surface.normal)) > 0.32 || length(reject(offset, surface.normal)) > surface.radius) continue
    if (!hasClearPath(world.terrain, plus(point, scale(normal, 0.28)), plus(pose.position, scale(surface.normal, 0.28)))) continue
    result = result
      ? { steering: Math.min(result.steering, surface.steering), drag: Math.min(result.drag, surface.drag) }
      : surface
  }
  return result
}

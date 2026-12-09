import type { Entity } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import { guidanceTarget, health, hurtbox } from './components'
import { isDead } from './rules'
import type { CombatWorld } from './world'

/** Marks an entity as something a sword lunge can lock onto. */
export function addGuidanceTarget(world: CombatWorld, id: Entity, point: () => Vec3) {
  world.entities.set(id, guidanceTarget, {
    point,
    eligible(tick) {
      const vitals = world.entities.get(id, health)
      return Boolean(vitals && !isDead(vitals) && (world.entities.get(id, hurtbox)?.protectedUntil?.() ?? 0) <= tick)
    },
  })
}

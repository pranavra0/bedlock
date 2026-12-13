import { component } from '../ecs/world'
import type { CombatWorld } from './world'

export const gravityShift = component<{ start?: number; end?: number; returnSpeed: number; scale: number; fuel: number; melee: number; limit: number }>('gravity shift')
export const heavyTrigger = component<() => void>('heavy trigger')

export function activeShift(world: CombatWorld, tick = world.tick) {
  return world.entities.values(gravityShift).find(field => field.start !== undefined && field.start <= tick && tick < field.end!)
}

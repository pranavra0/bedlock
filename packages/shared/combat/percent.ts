import { component } from '../ecs/world'
import type { CombatWorld } from './world'

/**
 * The percent damage model (docs/match-flow-plan.md §2a): an installed capability, not a mode. A pilot carrying it
 * takes damage as percent instead of health and never dies from damage; only lethal damage (a ring-out or a fall out
 * of the world) ends its life. Each point of damage adds `scale` percent, and every point of percent adds `growth` to
 * the hostile impulses it takes and to its per-tick launch cap, so a high-percent pilot really flies. A respawn
 * starts it at 0%.
 */
export interface DamagePercent { value: number; growth: number; scale: number }

export const damagePercent = component<DamagePercent>('damage percent')

export function installPercent(world: CombatWorld, id: string, { growth, scale = 1 }: { growth: number; scale?: number }) {
  return world.entities.set(id, damagePercent, { value: 0, growth, scale })
}

/** Adds a hit's damage as percent. Returns the percent added. */
export function addPercent(model: DamagePercent, damage: number) {
  const added = Math.max(0, damage) * model.scale
  model.value += added
  return added
}

export function removePercent(world: CombatWorld, id: string) {
  world.entities.remove(id, damagePercent)
}

/** How much a hostile impulse, and the launch cap, grow at the pilot's percent. 1 without the model. */
export function percentImpulseScale(world: CombatWorld, id: string) {
  const model = world.entities.get(id, damagePercent)
  return model ? 1 + Math.max(0, model.value) * model.growth : 1
}

export function resetPercent(world: CombatWorld, id: string) {
  const model = world.entities.get(id, damagePercent)
  if (model) model.value = 0
}

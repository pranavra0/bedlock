import { component } from '../ecs/world'

/** Conventional armor: it absorbs `share` of each hit until it runs out. */
export interface Armor { value: number; max: number; share: number }

export const armor = component<Armor>('armor')

/** Splits a hit between armor and health. Returns the part armor took. */
export function absorbHit(state: Armor, amount: number) {
  const absorbed = Math.min(state.value, Math.max(0, amount) * state.share)
  state.value -= absorbed
  return absorbed
}

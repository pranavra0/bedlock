import { component } from '../ecs/world'

/**
 * Carried chips bolted onto a suit. They take a share of incoming damage, and each `perChip`
 * of absorbed damage knocks one loose. `wear` is the absorbed damage toward the next chip.
 */
export interface Plating {
  chips: number
  wear: number
  readonly cap: number
  readonly share: number
  readonly perChip: number
}

export const plating = component<Plating>('chip plating')

export function createPlating(tuning: { share: number; perChip: number }, cap: number): Plating {
  return { chips: 0, wear: 0, cap, share: tuning.share, perChip: tuning.perChip }
}

/**
 * Splits a hit between plating and health. Returns the damage the plating absorbed and the
 * chips it knocked loose. When the plating runs out mid-hit, the rest goes to health.
 */
export function absorbHit(plate: Plating, amount: number) {
  const capacity = plate.chips * plate.perChip - plate.wear
  const absorbed = Math.max(0, Math.min(amount * plate.share, capacity))
  plate.wear += absorbed
  // Tolerate float residue so a hit that exactly exhausts a chip knocks it off.
  const knocked = Math.min(plate.chips, Math.floor(plate.wear / plate.perChip + 1e-9))
  plate.chips -= knocked
  plate.wear = plate.chips ? Math.max(0, plate.wear - knocked * plate.perChip) : 0
  return { absorbed, knocked }
}

/** Adds chips up to the cap and returns the overflow. */
export function addChips(plate: Plating, count: number) {
  const taken = Math.max(0, Math.min(count, plate.cap - plate.chips))
  plate.chips += taken
  return count - taken
}

/** Removes every carried chip and returns the count. */
export function stripPlating(plate: Plating) {
  const chips = plate.chips
  plate.chips = 0
  plate.wear = 0
  return chips
}

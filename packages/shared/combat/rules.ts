import { TICK } from '../movement/tuning'
import type { Vec3 } from '../movement/math'

export const combatTuning = {
  health: 100,
  headshotMultiplier: 1.35,
  recoilLimit: 0.026,
  recoilRecovery: 0.105,
  dummyCooldown: 1.2,
  droneWindup: 0.65,
  droneCooldown: 1.45,
  droneDamage: 13,
  droneRange: 24,
  respawnTime: 3,
}

export const ticks = (duration: number) => Math.max(0, Math.round(duration / TICK))
export const seconds = (tickCount: number) => Math.max(0, tickCount) * TICK
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export interface HitOrigin {
  weapon?: import('../../content/weapons/pilot').PilotWeapon
  ability?: import('../../content/abilities/pilot').Ability
  reflected?: boolean
  hazard?: 'meteor' | 'orbital'
}

export interface Damage extends HitOrigin {
  source: string
  target: string
  amount: number
  delivery: 'weapon' | 'ability' | 'melee' | 'environment'
  headshot?: boolean
  heavy?: boolean
  point?: Vec3
  direction?: Vec3
  /** Skips armor, as a fall out of the arena does. */
  unarmored?: boolean
  /** Ends the life whatever the damage model, as a ring-out or a fall out of the world does. */
  lethal?: boolean
}

export interface Vitals {
  value: number
  max: number
  respawnAt: number
}

export function createVitals(max = combatTuning.health): Vitals {
  return { value: max, max, respawnAt: 0 }
}

export function isDead(vitals: Vitals) { return vitals.value <= 0 }

export function resetVitals(vitals: Vitals) {
  vitals.value = vitals.max
  vitals.respawnAt = 0
}

export function healVitals(vitals: Vitals, amount: number) {
  if (!isDead(vitals)) vitals.value = Math.min(vitals.max, vitals.value + amount)
}

export function damageVitals(vitals: Vitals, damage: number, now: number) {
  const amount = Math.min(vitals.value, Math.max(0, damage))
  vitals.value -= amount
  if (amount && isDead(vitals)) vitals.respawnAt = now + ticks(combatTuning.respawnTime)
  return amount
}

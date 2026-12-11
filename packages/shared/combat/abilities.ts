import { fullCharges, pilotAbilities, type Ability, type AbilityOfKind } from '../../content/abilities/pilot'
import type { Vec3 } from '../movement/math'

export type ProjectileAbility = AbilityOfKind<'projectile'>
export type CastRejection = 'Attack recovery' | 'Blocked by cover' | 'Action in progress' | 'Gunbot away' | 'No ability'

export interface LandingPreview { point: Vec3; direction: Vec3; radius?: number }

export function meteorDamage(drop: number) {
  const { damage, damagePerMeter, maxDamage } = pilotAbilities.meteor
  return Math.min(maxDamage, Math.round(damage + Math.max(0, drop) * damagePerMeter))
}

export interface BouncePad { cue?: Ability; radius: number; source: string; point: Vec3; normal: Vec3; direction: Vec3; until: number }
export interface GravityField { cue: Ability; radius: number; point: Vec3; until: number }
export interface CastStats {
  attempts: number; rejected: number; hits: number; misses: number; terrain: number; expired: number
  nearMisses: number; travel: number
  casts: Partial<Record<Ability, number>>
}

export const freshCastStats = (): CastStats => ({
  attempts: 0, rejected: 0, hits: 0, misses: 0, terrain: 0, expired: 0, nearMisses: 0, travel: 0, casts: {},
})

/** The equipped gunbot ability, its uses left, and what happened to the last activation. */
export interface AbilityState {
  equipped?: Ability
  /** Uses left of the equipped ability. The last one unequips it. */
  charges: number
  /** Practice: the last charge refills the set instead of unequipping it. */
  endless?: boolean
  projectileSequence: number
  warps: number
  rejection?: { reason: CastRejection; at: number }
  stats: CastStats
}

export function freshAbilities(equipped?: Ability): AbilityState {
  return { ...(equipped && { equipped }), charges: equipped ? fullCharges(equipped) : 0, projectileSequence: 0, warps: 0,
    stats: freshCastStats() }
}

/** Equips an ability with `charges` uses (a fresh pickup's by default), or clears it. */
export function equipAbility(state: AbilityState, ability: Ability | undefined, charges = ability ? fullCharges(ability) : 0) {
  if (ability) state.equipped = ability
  else delete state.equipped
  state.charges = ability ? charges : 0
}

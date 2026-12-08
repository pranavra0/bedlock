import { pilotAbilities, type Ability, type AbilityOfKind } from '../../content/abilities/pilot'
import { plus, vec, type Vec3 } from '../movement/math'

export type ProjectileAbility = AbilityOfKind<'projectile'>
export interface EasyCastTarget { id: string; point: Vec3; availableAt: number }
export const easyCastPoint = (position: Vec3, height: number) => plus(position, vec(0, height * 0.55))
export type CastRejection = 'Cooldown' | 'Attack recovery' | 'Blocked by cover'
  | 'Out of range' | 'Target recovering' | 'No target' | 'No placement surface' | 'Action in progress' | 'No anchor in range' | 'Anchor too close'

export interface CastSolution {
  ability: Ability
  from: Vec3
  direction: Vec3
  to: Vec3
  radius?: number
  target?: EasyCastTarget
  blocked?: boolean
  normal?: Vec3
  /** A grapple that latches onto a body instead of terrain. */
  anchor?: string
  path?: Vec3[]
  assistFrom?: number
  damage?: number
  exit?: Vec3
  landing?: LandingPreview
  reason?: CastRejection
}

export interface LandingPreview { point: Vec3; direction: Vec3; radius?: number }

export function meteorDamage(drop: number) {
  const { damage, damagePerMeter, maxDamage } = pilotAbilities.meteor
  return Math.min(maxDamage, Math.round(damage + Math.max(0, drop) * damagePerMeter))
}

export interface BouncePad { cue: Ability; radius: number; source: string; point: Vec3; normal: Vec3; direction: Vec3; until: number }
export interface GravityField { cue: Ability; radius: number; point: Vec3; until: number }
export interface RailCharge { ability: ProjectileAbility; from: Vec3; direction: Vec3; at: number; lockAt: number }
export interface MirrorBarrier { point: Vec3; direction: Vec3; until: number }
export interface KnockdownMark { source: string; revision: number; at: number; hiddenSince?: number }
export interface RiftDash { direction: Vec3; until: number; distance: number }
/** A tether to terrain, or to a body such as a deployed drone when `anchor` is set. */
export interface Grapple { point: Vec3; normal: Vec3; restLength: number; startedAt: number; anchor?: string }
export interface CastStats {
  attempts: number; rejected: number; hits: number; misses: number; terrain: number; expired: number
  reflected: number; nearMisses: number; travel: number
  casts: Partial<Record<Ability, number>>
}

export const freshCastStats = (): CastStats => ({
  attempts: 0, rejected: 0, hits: 0, misses: 0, terrain: 0, expired: 0, reflected: 0, nearMisses: 0, travel: 0, casts: {},
})

export interface AbilityState {
  projectileSequence: number
  warps: number
  rejection?: { reason: CastRejection; at: number }
  stats: CastStats
}

export function freshAbilities(): AbilityState {
  return { projectileSequence: 0, warps: 0, stats: freshCastStats() }
}

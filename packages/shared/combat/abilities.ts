import { pilotAbilities, type Ability, type EquippableAbility, type AbilityOfKind } from '../../content/abilities/pilot'
import { plus, vec, type Vec3 } from '../movement/math'

export type ProjectileAbility = AbilityOfKind<'projectile'>
export interface EasyCastTarget { id: string; point: Vec3; availableAt: number }
export const easyCastPoint = (position: Vec3, height: number) => plus(position, vec(0, height * 0.55))
export type CastRejection = 'Slot changed' | 'Cooldown' | 'Attack recovery' | 'Blocked by cover' | 'Insufficient fuel'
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
export interface Grapple { point: Vec3; normal: Vec3; restLength: number; startedAt: number }
export interface CastStats {
  attempts: number; rejected: number; hits: number; misses: number; terrain: number; expired: number
  reflected: number; nearMisses: number; travel: number
  casts: Partial<Record<Ability, number>>; acquired: Partial<Record<EquippableAbility, number>>
}

export const freshCastStats = (): CastStats => ({
  attempts: 0, rejected: 0, hits: 0, misses: 0, terrain: 0, expired: 0, reflected: 0, nearMisses: 0, travel: 0, casts: {}, acquired: {},
})

export interface AbilityState {
  slots: [EquippableAbility | null, EquippableAbility | null, EquippableAbility | null, EquippableAbility | null]
  readyAt: Partial<Record<EquippableAbility, number>>
  projectileSequence: number
  warps: number
  rejection?: { slot: number; reason: CastRejection; at: number }
  stats: CastStats
}

export function freshAbilities(defensiveStarter = false): AbilityState {
  return { slots: ['kickback', defensiveStarter ? 'mirror' : 'meteor', null, null], readyAt: {},
    projectileSequence: 0, warps: 0, stats: freshCastStats() }
}

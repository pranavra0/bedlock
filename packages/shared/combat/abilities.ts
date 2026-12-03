import { pilotAbilities, type Ability, type AbilityOfKind } from '../../content/abilities/pilot'
import { plus, vec, type Vec3 } from '../movement/math'

export type ProjectileAbility = AbilityOfKind<'projectile'>
export interface EasyCastTarget { id: string; point: Vec3; availableAt: number }
export const easyCastPoint = (position: Vec3, height: number) => plus(position, vec(0, height * 0.55))
export type CastRejection = 'Slot changed' | 'Cooldown' | 'Attack recovery' | 'Blocked by cover'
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
  bouncePoint?: Vec3
  damage?: number
  landing?: MeteorLanding
  exit?: Vec3
  reason?: CastRejection
}

export interface MeteorLanding { point: Vec3; direction: Vec3 }

export function meteorDamage(drop: number) {
  const { damage, damagePerMeter, maxDamage } = pilotAbilities.meteor
  return Math.min(maxDamage, Math.round(damage + Math.max(0, drop) * damagePerMeter))
}

export interface BouncePad { source: string; point: Vec3; normal: Vec3; direction: Vec3; until: number }
export interface GravityField { point: Vec3; until: number }
export interface RailCharge { from: Vec3; direction: Vec3; at: number; lockAt: number }
export interface MirrorBarrier { point: Vec3; direction: Vec3; until: number }
export interface KnockdownMark { source: string; revision: number; at: number; hiddenSince?: number }
export interface RiftDash { direction: Vec3; until: number; distance: number }
export interface Grapple { point: Vec3; normal: Vec3; restLength: number; startedAt: number }
export interface CastStats {
  attempts: number; rejected: number; hits: number; misses: number; terrain: number; expired: number
  reflected: number; nearMisses: number; travel: number
  casts: Partial<Record<Ability, number>>; acquired: Partial<Record<Ability, number>>
}

export const freshCastStats = (): CastStats => ({
  attempts: 0, rejected: 0, hits: 0, misses: 0, terrain: 0, expired: 0, reflected: 0, nearMisses: 0, travel: 0, casts: {}, acquired: {},
})

export interface AbilityState {
  slots: [Ability | null, Ability | null, Ability | null, Ability | null]
  readyAt: Partial<Record<Ability, number>>
  projectileSequence: number
  field?: GravityField
  pad?: BouncePad
  padReadyAt: Record<string, number>
  rail?: RailCharge
  dash?: RiftDash
  grapple?: Grapple
  mark?: KnockdownMark
  landing?: MeteorLanding
  mirrorUntil: number
  knockedDownUntil: number
  warps: number
  rejection?: { slot: number; reason: CastRejection; at: number }
  stats: CastStats
}

export function freshAbilities(defensiveStarter = false): AbilityState {
  return { slots: ['kickback', defensiveStarter ? 'mirror' : 'meteor', null, 'grapple'], readyAt: {},
    projectileSequence: 0, padReadyAt: {}, mirrorUntil: 0, knockedDownUntil: 0, warps: 0, stats: freshCastStats() }
}

import { pilotAbilities, type Ability, type AbilityOfKind } from '../../content/abilities/pilot'
import { plus, vec, type Vec3 } from '../movement/math'
import type { PilotProjectile } from './pilot'

export type ProjectileAbility = AbilityOfKind<'projectile'>
export type EasyCastAbility = AbilityOfKind<'easyCast'>
export interface EasyCastTarget { id: string; point: Vec3; availableAt: number }
export const easyCastPoint = (position: Vec3, height: number) => plus(position, vec(0, height * 0.55))
export interface AbilityProjectile extends PilotProjectile {
  ability: ProjectileAbility
  owner: string
  struck: string[]
  near?: boolean
  hit?: boolean
  velocity?: Vec3
  bounced?: boolean
}

export type CastRejection = 'Slot changed' | 'Cooldown' | 'Attack recovery' | 'Airborne only' | 'Blocked by cover'
  | 'Out of range' | 'Target recovering' | 'No target' | 'No landing' | 'No placement surface' | 'Action in progress'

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
  exit?: Vec3
  reason?: CastRejection
}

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
  projectiles: AbilityProjectile[]
  projectileSequence: number
  field?: GravityField
  pad?: BouncePad
  padReadyAt: Record<string, number>
  rail?: RailCharge
  dash?: RiftDash
  mark?: KnockdownMark
  landing?: Vec3
  mirrorUntil: number
  knockedDownUntil: number
  warps: number
  rejection?: { slot: number; reason: CastRejection; at: number }
  stats: CastStats
}

export function freshAbilities(defensiveStarter = false): AbilityState {
  return { slots: ['kickback', defensiveStarter ? 'mirror' : 'meteor', null, null], readyAt: {}, projectiles: [],
    projectileSequence: 0, padReadyAt: {}, mirrorUntil: 0, knockedDownUntil: 0, warps: 0, stats: freshCastStats() }
}

export function copyAbilities(state: AbilityState): AbilityState {
  return { ...state, slots: [...state.slots], readyAt: { ...state.readyAt },
    projectiles: state.projectiles.map(projectile => ({ ...projectile, position: { ...projectile.position },
      direction: { ...projectile.direction }, velocity: projectile.velocity && { ...projectile.velocity }, struck: [...projectile.struck] })),
    padReadyAt: { ...state.padReadyAt },
    pad: state.pad && { ...state.pad, point: { ...state.pad.point }, direction: { ...state.pad.direction }, normal: { ...state.pad.normal } },
    field: state.field && { ...state.field, point: { ...state.field.point } },
    rail: state.rail && { ...state.rail, from: { ...state.rail.from }, direction: { ...state.rail.direction } },
    dash: state.dash && { ...state.dash, direction: { ...state.dash.direction } },
    mark: state.mark && { ...state.mark }, landing: state.landing && { ...state.landing },
    stats: { ...state.stats, casts: { ...state.stats.casts }, acquired: { ...state.stats.acquired } }, rejection: state.rejection && { ...state.rejection },
  }
}

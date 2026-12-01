import type { Ability, AbilityOfKind } from '../../content/abilities/pilot'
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
}

export interface GravityField { point: Vec3; until: number }
export interface RailCharge { direction: Vec3; at: number }
export interface MirrorBarrier { point: Vec3; direction: Vec3; until: number }

export interface AbilityState {
  slots: [Ability | null, Ability | null, Ability | null, Ability | null]
  readyAt: Partial<Record<Ability, number>>
  projectiles: AbilityProjectile[]
  projectileSequence: number
  field?: GravityField
  rail?: RailCharge
  mirrorUntil: number
  anchoredUntil: number
  anchorResistUntil: number
  warps: number
}

export function freshAbilities(): AbilityState {
  return { slots: ['pulse', 'mirror', null, null], readyAt: {}, projectiles: [],
    projectileSequence: 0, mirrorUntil: 0, anchoredUntil: 0, anchorResistUntil: 0, warps: 0 }
}

export function copyAbilities(state: AbilityState): AbilityState {
  return { ...state, slots: [...state.slots], readyAt: { ...state.readyAt },
    projectiles: state.projectiles.map(projectile => ({ ...projectile, position: { ...projectile.position },
      direction: { ...projectile.direction }, struck: [...projectile.struck] })),
    field: state.field && { ...state.field, point: { ...state.field.point } },
    rail: state.rail && { ...state.rail, direction: { ...state.rail.direction } },
  }
}

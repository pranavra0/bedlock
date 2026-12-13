import { clamp, ticks, type Vitals } from './rules'
import { pilotLaunchHealthBonus } from '../../content/combat/pilot'
import type { Pilot } from './combatant'
import { dashControl } from './components'
import type { Vec3 } from '../movement/math'

export interface RecoveryState {
  until: number
  dashAt?: number
  resistUntil: number
  impulseTick: number
  impulseUsed: number
}

export interface GuardState {
  until: number
  readyAt: number
  attackAt: number
  successTick: number
  bufferedUntil?: number
  /** The window returned a shot. It stays up, and closing it does not leave the pilot open. */
  caught?: boolean
}

export interface MovementCommitment {
  id: number
  kind: 'heavy' | 'parry'
  until: number
}

export interface DashControl {
  airJumpSpent?: true
  runningTicks?: number
  supersonic?: true
  readyAt: number
  bufferedUntil?: number
  bufferedWish?: Vec3
  bufferedFacing?: Vec3
  bufferedActionId?: number
  commitment?: MovementCommitment
}

export const dashState = ({ world, id }: Pilot) => world.entities.get(id, dashControl)

export function startMovementCommitment(entity: Pilot, kind: MovementCommitment['kind'], until: number) {
  const dash = dashState(entity)
  if (!dash) return
  dash.commitment = { id: entity.world.tick, kind, until }
}

export const freshRecovery = (): RecoveryState => ({ until: 0, resistUntil: 0, impulseTick: 0, impulseUsed: 0 })
export const freshGuard = (): GuardState => ({ until: 0, readyAt: 0, attackAt: 0, successTick: -1 })

export function healthImpulseMultiplier({ value, max }: Pick<Vitals, 'value' | 'max'>) {
  const ratio = Number.isFinite(max) && max > 0 ? clamp(value / max, 0, 1) : 1
  return 1 + pilotLaunchHealthBonus * (1 - ratio)
}

export function beginRecovery(state: RecoveryState, tick: number, duration: number, resistance: number, dashAfter?: number) {
  if (tick < state.resistUntil) return false
  state.until = tick + ticks(duration)
  state.resistUntil = tick + ticks(resistance)
  if (dashAfter !== undefined) state.dashAt = tick + ticks(duration * dashAfter)
  return true
}

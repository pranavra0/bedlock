import { clamp, ticks, type Vitals } from './rules'
import { pilotLaunchHealthBonus } from '../../content/combat/pilot'

export const parryTuning = {
  active: 0.75,
  whiffDuration: 1,
  cooldown: 4.5,
  repeatDelay: 0.25,
  successRecovery: 0.3,
  attackerLockout: 2.75,
  lightLaunch: 19,
  heavyShove: 6,
}

export interface RecoveryState {
  until: number
  resistUntil: number
  impulseTick: number
  impulseUsed: number
  reboundUntil?: number
}

export interface GuardState {
  until: number
  readyAt: number
  attackAt: number
  successTick: number
}

export const freshRecovery = (): RecoveryState => ({ until: 0, resistUntil: 0, impulseTick: 0, impulseUsed: 0 })
export const freshGuard = (): GuardState => ({ until: 0, readyAt: 0, attackAt: 0, successTick: -1 })

export function healthImpulseMultiplier({ value, max }: Pick<Vitals, 'value' | 'max'>) {
  const ratio = Number.isFinite(max) && max > 0 ? clamp(value / max, 0, 1) : 1
  return 1 + pilotLaunchHealthBonus * (1 - ratio)
}

export function beginRecovery(state: RecoveryState, tick: number, duration: number, resistance: number, reboundWindow = 0) {
  if (tick < state.resistUntil) return false
  state.until = tick + ticks(duration)
  state.resistUntil = tick + ticks(resistance)
  if (reboundWindow > 0) state.reboundUntil = tick + ticks(reboundWindow)
  else delete state.reboundUntil
  return true
}

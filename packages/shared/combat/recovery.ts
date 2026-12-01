import { ticks } from './rules'

export const launchTuning = {
  maximumImpulse: 24,
  resistance: 0.36,
  repeatedScale: 0.32,
  recovery: 0.14,
  steering: 0.3,
}

export const parryTuning = {
  active: 0.22,
  attackDelay: 0.26,
  cooldown: 3.5,
  successCooldown: 0.8,
  halfArc: Math.PI * 0.38,
  lightLaunch: 19,
  heavyShove: 6,
  heavyStagger: 0.30,
}

export interface RecoveryState {
  until: number
  resistUntil: number
  impulseTick: number
  impulseUsed: number
  canRebound?: boolean
}

export interface GuardState {
  until: number
  readyAt: number
  attackAt: number
  successTick: number
}

export const freshRecovery = (): RecoveryState => ({ until: 0, resistUntil: 0, impulseTick: 0, impulseUsed: 0 })
export const freshGuard = (): GuardState => ({ until: 0, readyAt: 0, attackAt: 0, successTick: -1 })

export function acceptLaunch(state: RecoveryState, tick: number, duration: number, resistance: number) {
  if (tick < state.resistUntil) return false
  state.until = tick + ticks(duration)
  state.resistUntil = tick + ticks(resistance)
  return true
}

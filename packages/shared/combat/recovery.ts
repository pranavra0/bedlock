import { clamp, ticks, type Vitals } from './rules'
import { pilotLaunchHealthBonus, pilotWallRebound } from '../../content/combat/pilot'
import type { Pilot } from './combatant'
import type { MovementInput } from '../movement/locomotion'
import { dashControl } from './components'

export interface RecoveryState {
  until: number
  resistUntil: number
  impulseTick: number
  impulseUsed: number
  reboundUntil?: number
  reboundInputUntil?: number
  reboundJumpHeld?: boolean
}

export interface GuardState {
  until: number
  readyAt: number
  attackAt: number
  successTick: number
}

export interface MovementCommitment {
  id: number
  kind: 'heavy' | 'parry'
  until: number
}

export interface DashControl {
  readyAt: number
  commitment?: MovementCommitment
}

export const dashState = ({ world, id }: Pilot) => world.entities.get(id, dashControl)

export function startMovementCommitment(entity: Pilot, kind: MovementCommitment['kind'], until: number) {
  const dash = dashState(entity)
  if (!dash) return
  dash.commitment = { id: entity.world.tick, kind, until }
}

export function prepareWallRebound(entity: Pilot, input: MovementInput) {
  if (entity.role !== 'pilot') return
  const { recovery } = entity.defense
  const { tick } = entity.world
  const eligible = tick < (recovery.reboundUntil ?? 0)
  if (!eligible) delete recovery.reboundUntil
  if (!eligible || tick >= (recovery.reboundInputUntil ?? 0)) delete recovery.reboundInputUntil
  if (!input.jumpHeld) delete recovery.reboundJumpHeld
  if (eligible && input.jump) {
    recovery.reboundInputUntil = tick + pilotWallRebound.bufferTicks
    if (input.jumpHeld) recovery.reboundJumpHeld = true
  }
  if (eligible || recovery.reboundJumpHeld) {
    input.jump = input.jumpHeld = false
    entity.movement.jumpBuffer = 0
  }
  if (recovery.reboundInputUntil !== undefined) return pilotWallRebound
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
  delete state.reboundInputUntil
  if (reboundWindow > 0) state.reboundUntil = tick + ticks(reboundWindow)
  else delete state.reboundUntil
  return true
}

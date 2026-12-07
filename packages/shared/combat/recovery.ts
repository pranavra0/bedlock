import { clamp, isDead, ticks, type Vitals } from './rules'
import { pilotLaunchHealthBonus, pilotMovementCancel, pilotWallRebound } from '../../content/combat/pilot'
import type { Pilot } from './combatant'
import type { MovementInput } from '../movement/locomotion'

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
  kind: 'sword' | 'parry'
  until: number
  jetInputUntil?: number
  cancel?: { grantedAt: number; expiresAt: number; consumed: boolean }
}

export function startMovementCommitment(entity: Pilot, kind: MovementCommitment['kind'], until: number) {
  const id = (entity.defense.movementActionSequence ?? 0) + 1
  entity.defense.movementActionSequence = id
  return entity.defense.movementCommitment = { id, kind, until }
}

export function movementCommitment(entity: Pilot) {
  const action = entity.defense.movementCommitment
  if (action && entity.world.tick < action.until && !action.cancel?.consumed) return action
}

export function grantMovementCancel(entity: Pilot, actionId: number | undefined) {
  const action = movementCommitment(entity)
  if (entity.world.prediction || !action || action.id !== actionId || action.cancel || isDead(entity.vitals)) return
  const tick = entity.world.tick
  action.cancel = { grantedAt: tick, expiresAt: tick + 1 + pilotMovementCancel.windowTicks, consumed: false }
}

export function movementCancelAvailable(entity: Pilot) {
  const tick = entity.world.tick
  const action = movementCommitment(entity)
  const cancel = action?.cancel
  return Boolean(cancel && cancel.grantedAt < tick && tick < cancel.expiresAt
    && tick >= entity.defense.recovery.until && tick >= entity.defense.attackLockUntil)
}

export function consumeMovementCancel(entity: Pilot, action: MovementCommitment) {
  action.cancel!.consumed = true
  delete action.jetInputUntil
  if (action.kind === 'sword') entity.swordControl.swordSwing = undefined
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

import type { MovementState } from '../movement/controller'
import type { AimInput, AimState } from './aim'
import type { VitalsState } from './rules'
import { type SwordSwing, type Pilot, setRole } from './combatant'
import { type PilotCombatState, type MechProjectile, copyArsenal } from './pilot'
import { type AbilityState, copyAbilities, freshAbilities } from './abilities'
import { type GuardState, type RecoveryState, freshGuard, freshRecovery } from './recovery'

export interface ArenaState {
  tick: number
  movement: MovementState
  aim: AimInput
  aimRig: AimState
  vitals: VitalsState
  kills: number
  deaths: number
  recoil: number
  revision: number
  fireAt: number
  fireBufferedUntil: number
  meleeAt: number
  meleeBufferedUntil: number
  swordSwing?: SwordSwing
  meleeSince: number
  meleeConsumed: boolean
  shots: number
  stride: number
  arsenal: PilotCombatState
  abilities?: AbilityState
  mechRockets?: MechProjectile[]
  spawnProtectedUntil: number
  killer?: string
  role: 'pilot' | 'mech'
  guard?: GuardState
  recovery?: RecoveryState
  attackLockUntil?: number
}

export function snapshotPilot(entity: Pilot): ArenaState {
  return {
    tick: entity.world.tick, movement: entity.movement.getSnapshot(), aim: { ...entity.aim.input }, aimRig: entity.aim.rig.snapshot(),
    vitals: entity.vitals.snapshot(), kills: entity.life.kills, deaths: entity.life.deaths, recoil: entity.aim.recoil, revision: entity.life.revision,
    fireAt: entity.weapon.fireAt, fireBufferedUntil: entity.weapon.bufferedUntil, meleeAt: entity.melee.readyAt,
    meleeBufferedUntil: entity.melee.bufferedUntil,
    swordSwing: entity.melee.swing && { ...entity.melee.swing, struck: [...entity.melee.swing.struck] },
    meleeSince: entity.melee.heldSince, meleeConsumed: entity.melee.consumed, shots: entity.weapon.shots, stride: entity.stride,
    guard: { ...entity.defense.guard }, recovery: { ...entity.defense.recovery }, attackLockUntil: entity.defense.attackLockUntil,
    arsenal: copyArsenal(entity.weapon.arsenal), abilities: copyAbilities(entity.abilities),
    mechRockets: entity.mechRockets.map(rocket => ({ ...rocket })),
    spawnProtectedUntil: entity.life.protectedUntil, killer: entity.life.killer, role: entity.role,
  }
}

export function restorePilot(entity: Pilot, state: ArenaState) {
  const { tick, movement, aim, aimRig, vitals, arsenal, abilities, mechRockets, killer, role, swordSwing, meleeBufferedUntil, guard, recovery, attackLockUntil, kills, deaths, recoil, revision, fireAt, fireBufferedUntil, meleeAt, meleeSince, meleeConsumed, shots, stride, spawnProtectedUntil } = state
  entity.world.tick = tick
  setRole(entity, role ?? 'pilot')
  entity.movement.restoreSnapshot(movement)
  entity.aim.input = { ...aim }
  entity.aim.rig.restore(aimRig)
  entity.vitals.restore(vitals)
  entity.weapon.arsenal = copyArsenal(arsenal)
  entity.abilities = abilities ? copyAbilities(abilities) : freshAbilities()
  entity.mechRockets = mechRockets?.map(rocket => ({ ...rocket })) ?? []
  entity.meteorImpact = undefined
  entity.life.killer = killer
  entity.melee.swing = swordSwing && { ...swordSwing, struck: [...swordSwing.struck] }
  entity.melee.bufferedUntil = meleeBufferedUntil ?? 0
  entity.defense.guard = guard ? { ...guard } : freshGuard()
  entity.defense.recovery = recovery ? { ...recovery } : freshRecovery()
  entity.defense.attackLockUntil = attackLockUntil ?? 0
  Object.assign(entity.life, { kills, deaths, revision, protectedUntil: spawnProtectedUntil })
  Object.assign(entity.weapon, { fireAt, bufferedUntil: fireBufferedUntil, shots })
  Object.assign(entity.melee, { readyAt: meleeAt, heldSince: meleeSince, consumed: meleeConsumed })
  entity.aim.recoil = recoil
  entity.stride = stride
}

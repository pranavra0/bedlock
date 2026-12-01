import { restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { projectileGroups, type AbilityProjectile, type MechProjectile, type ProjectileFlight } from './projectiles'
import type { AimInput, AimState } from './aim'
import type { Vitals } from './rules'
import { type SwordSwing, type Pilot, setRole } from './combatant'
import { type PilotCombatState, copyArsenal } from './pilot'
import { type AbilityState, copyAbilities, freshAbilities } from './abilities'
import { type GuardState, type RecoveryState, freshGuard, freshRecovery } from './recovery'

export interface ArenaState {
  tick: number
  movement: MovementState
  aim: AimInput
  aimRig: AimState
  vitals: Vitals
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
  arsenal: PilotCombatState & { projectiles: ProjectileFlight[] }
  abilities?: AbilityState & { projectiles: AbilityProjectile[] }
  mechRockets?: MechProjectile[]
  spawnProtectedUntil: number
  killer?: string
  role: 'pilot' | 'mech'
  guard?: GuardState
  recovery?: RecoveryState
  attackLockUntil?: number
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const projectiles = projectileGroups(entity)
  const { projectileSequence, ...arsenal } = copyArsenal(entity.weapon.arsenal)
  const { slots, readyAt, ...abilities } = copyAbilities(entity.abilities)
  return {
    tick: entity.world.tick, movement: snapshotMovement(entity.movement), aim: { ...entity.aim.input }, aimRig: { ...entity.aim.rig },
    vitals: { ...entity.vitals }, kills: entity.life.kills, deaths: entity.life.deaths, recoil: entity.aim.recoil, revision: entity.life.revision,
    fireAt: entity.weapon.fireAt, fireBufferedUntil: entity.weapon.bufferedUntil, meleeAt: entity.melee.readyAt,
    meleeBufferedUntil: entity.melee.bufferedUntil,
    swordSwing: entity.melee.swing && { ...entity.melee.swing, struck: [...entity.melee.swing.struck] },
    meleeSince: entity.melee.heldSince, meleeConsumed: entity.melee.consumed, shots: entity.weapon.shots, stride: entity.stride,
    guard: { ...entity.defense.guard }, recovery: { ...entity.defense.recovery }, attackLockUntil: entity.defense.attackLockUntil,
    arsenal: { ...arsenal, projectiles: projectiles.launcher.map(copyTrajectory), projectileSequence },
    abilities: { slots, readyAt, projectiles: projectiles.ability.map(copyAbilityProjectile), ...abilities },
    mechRockets: projectiles.mech.map(rocket => ({ ...rocket })),
    spawnProtectedUntil: entity.life.protectedUntil, killer: entity.life.killer, role: entity.role,
  }
}

export function restorePilot(entity: Pilot, state: ArenaState) {
  const { tick, movement, aim, aimRig, vitals, arsenal, abilities, mechRockets, killer, role, swordSwing, meleeBufferedUntil, guard, recovery, attackLockUntil, kills, deaths, recoil, revision, fireAt, fireBufferedUntil, meleeAt, meleeSince, meleeConsumed, shots, stride, spawnProtectedUntil } = state
  entity.world.tick = tick
  setRole(entity, role ?? 'pilot')
  restoreMovement(entity.movement, movement)
  entity.aim.input = { ...aim }
  entity.aim.rig = { ...aimRig }
  Object.assign(entity.vitals, vitals)
  const { projectiles: launcher, ...weaponState } = arsenal
  entity.weapon.arsenal = copyArsenal(weaponState)
  const casts = abilities?.projectiles ?? []
  const { projectiles: _casts, ...abilityState } = abilities ?? { ...freshAbilities(), projectiles: [] }
  entity.abilities = copyAbilities(abilityState)
  entity.projectiles = [
    ...casts.map(projectile => ({ kind: 'ability' as const, ...copyAbilityProjectile(projectile) })),
    ...(mechRockets ?? []).map(rocket => ({ kind: 'mech' as const, ...rocket })),
    ...launcher.map(projectile => ({ kind: 'launcher' as const, ...copyTrajectory(projectile) })),
  ]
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

function copyTrajectory<P extends ProjectileFlight>(projectile: P): P {
  return { ...projectile, position: { ...projectile.position }, direction: { ...projectile.direction } }
}

function copyAbilityProjectile(projectile: AbilityProjectile): AbilityProjectile {
  return { ...copyTrajectory(projectile), velocity: projectile.velocity && { ...projectile.velocity }, struck: [...projectile.struck] }
}

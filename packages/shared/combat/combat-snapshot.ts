import { restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { projectileGroups, type AbilityProjectile, type MechProjectile, type ProjectileFlight } from './projectiles'
import { type Pilot, type PilotState, setRole, freshDefense } from './combatant'
import { type AbilityState, freshAbilities } from './abilities'

type OptionalState = 'guard' | 'recovery' | 'attackLockUntil'
export type ArenaState = Omit<PilotState, OptionalState | 'arsenal'> & Partial<Pick<PilotState, OptionalState>> & {
  tick: number
  movement: MovementState
  vitals: Pilot['vitals']
  arsenal: PilotState['arsenal'] & { projectiles: ProjectileFlight[] }
  abilities?: AbilityState & { projectiles: AbilityProjectile[] }
  mechRockets?: MechProjectile[]
  role: Pilot['role']
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { aim, aimRig, arsenal: { projectileSequence, ...arsenal }, spawnProtectedUntil, killer, ...state } = entity.state
  const { launcher, ability, mech } = projectileGroups(entity)
  const { slots, readyAt, ...effects } = entity.abilities
  return {
    tick: entity.world.tick, movement: snapshotMovement(entity.movement),
    ...structuredClone({
      aim, aimRig, vitals: entity.vitals, ...state,
      arsenal: { ...arsenal, projectiles: launcher, projectileSequence },
      abilities: { slots, readyAt, projectiles: ability, ...effects },
      mechRockets: mech, spawnProtectedUntil, killer, role: entity.role,
    }),
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, ...combat } = snapshot
  const { vitals, role, arsenal: { projectiles: launcher, ...arsenal }, abilities, mechRockets,
    guard, recovery, attackLockUntil, meleeBufferedUntil, ...state } = structuredClone(combat)
  entity.world.tick = tick
  setRole(entity, role ?? 'pilot')
  restoreMovement(entity.movement, movement)
  Object.assign(entity.vitals, vitals)
  const defense = freshDefense()
  Object.assign(entity.state, state, {
    arsenal, meleeBufferedUntil: meleeBufferedUntil ?? 0, swordSwing: state.swordSwing, killer: state.killer,
    guard: guard ?? defense.guard, recovery: recovery ?? defense.recovery, attackLockUntil: attackLockUntil ?? 0,
  })
  const { projectiles: casts, ...abilityState } = abilities ?? { ...freshAbilities(), projectiles: [] }
  if (abilityState.landing && !abilityState.landing.point) abilityState.landing = undefined
  entity.abilities = abilityState
  entity.projectiles = [
    ...casts.map(projectile => ({ kind: 'ability' as const, ...projectile })),
    ...(mechRockets ?? []).map(rocket => ({ kind: 'mech' as const, ...rocket })),
    ...launcher.map(projectile => ({ kind: 'launcher' as const, ...projectile })),
  ]
  entity.meteorImpact = undefined
}

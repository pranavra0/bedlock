import { movementView, restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { type Pilot, applyRoleProfile, setRole } from './combatant'
import { attachedEffects, restoreEffects } from './effects'
import { actionState, restoreActions } from './operator-actions'
import { surfaceContacts } from './spatial'
import { dashControl, grappleControl } from './components'
import type { DashControl } from './recovery'
import { droneControl, restoreDrone, type DroneState } from './drone'
import type { Entity } from '../ecs/world'

export type ArenaState = Pick<Pilot, 'look' | 'life' | 'weaponControl' | 'swordControl' | 'defense' | 'abilities' | 'role' | 'vitals'> & {
  tick: number
  movement: MovementState
  effects: ReturnType<typeof attachedEffects>
  grapple?: { readyAt: number }
  dash?: DashControl
  actions?: ReturnType<typeof actionState>
  drone?: DroneState
  surfaceContacts: [Entity, number][]
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals } = entity
  const grapple = entity.world.entities.get(entity.id, grappleControl)
  const dash = entity.world.entities.get(entity.id, dashControl)
  const drone = entity.world.entities.get(entity.id, droneControl)
  return {
    tick: entity.world.tick,
    movement: snapshotMovement(entity.movement),
    ...structuredClone({
      look, life, weaponControl, swordControl, defense, abilities, role, vitals,
      ...(grapple && { grapple }),
      ...(dash && { dash }),
      ...(drone && { drone }),
      effects: attachedEffects(entity),
      actions: actionState(entity),
      surfaceContacts: [...entity.world.entities.get(entity.id, surfaceContacts) ?? []],
    }),
  }
}

/** The transport serializes this view synchronously before the world advances. */
export function pilotSnapshotView(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals } = entity
  const { tick, entities } = entity.world
  const grapple = entities.get(entity.id, grappleControl)
  const dash = entities.get(entity.id, dashControl)
  const drone = entities.get(entity.id, droneControl)
  return {
    tick, movement: movementView(entity.movement), look, life, weaponControl, swordControl, defense, abilities, role, vitals,
    ...(grapple && { grapple }),
    ...(dash && { dash }),
    ...(drone && { drone }),
    effects: attachedEffects(entity), actions: actionState(entity),
    surfaceContacts: [...entities.get(entity.id, surfaceContacts) ?? []],
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, look, life, weaponControl, swordControl, defense, abilities, role, vitals,
    effects, actions, grapple, dash, drone, surfaceContacts: contacts } = structuredClone(snapshot)
  entity.world.tick = tick
  setRole(entity, role)
  Object.assign(entity.vitals, vitals)
  applyRoleProfile(entity)
  const control = entity.world.entities.get(entity.id, grappleControl)
  const { readyAt: legacyCooldowns, slots: _legacySlots, ...abilityState } = abilities as typeof abilities & { readyAt?: { grapple?: number }; slots?: unknown }
  if (control) control.readyAt = grapple?.readyAt ?? legacyCooldowns?.grapple ?? 0
  if (!control) effects.tether = undefined
  if (role === 'pilot') entity.world.entities.set(entity.id, dashControl, dash ?? { readyAt: 0 })
  restoreMovement(entity.movement, movement)
  entity.movement.rocket.fuel = Math.min(entity.movement.tuning.rocket.capacity, entity.movement.rocket.fuel)
  Object.assign(entity.look, look)
  Object.assign(entity.life, life, { killer: life.killer })
  const { arsenal: legacyArsenal, ...weapons } = weaponControl as typeof weaponControl & { arsenal?: { projectileSequence?: number } }
  Object.assign(entity.weaponControl, { projectileSequence: legacyArsenal?.projectileSequence ?? 0 }, weapons)
  restoreDrone(entity, drone)
  Object.assign(entity.swordControl, swordControl, { swordSwing: swordControl.swordSwing })
  const { canRebound, ...recovery } = defense.recovery as typeof defense.recovery & { canRebound?: boolean }
  if (role === 'mech') {
    delete recovery.reboundUntil
    delete recovery.reboundInputUntil
    delete recovery.reboundJumpHeld
  }
  else if (canRebound && recovery.reboundUntil === undefined) recovery.reboundUntil = recovery.resistUntil
  Object.assign(entity.defense, { guard: defense.guard, recovery, attackLockUntil: defense.attackLockUntil,
    staggerUntil: defense.staggerUntil, punish: defense.punish })
  Object.assign(entity.abilities, abilityState, { rejection: abilities.rejection })
  entity.world.entities.set(entity.id, surfaceContacts, new Map(contacts))
  restoreEffects(entity, effects)
  restoreActions(entity, actions)
}

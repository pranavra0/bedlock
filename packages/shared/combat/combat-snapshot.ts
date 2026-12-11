import { movementView, restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { type Pilot, applyRoleProfile, setRole } from './combatant'
import { attachedEffects, restoreEffects } from './effects'
import { actionState, restoreActions } from './operator-actions'
import { surfaceContacts } from './spatial'
import { dashControl } from './components'
import type { DashControl } from './recovery'
import { setPatchCounts } from './patches'
import { droneControl, restoreDrone, type DroneState } from './drone'
import type { Entity } from '../ecs/world'

export type ArenaState = Pick<Pilot, 'look' | 'life' | 'weaponControl' | 'swordControl' | 'defense' | 'abilities' | 'rig' | 'patches' | 'role' | 'vitals'> & {
  tick: number
  movement: MovementState
  effects: ReturnType<typeof attachedEffects>
  dash?: DashControl
  actions?: ReturnType<typeof actionState>
  drone?: DroneState
  surfaceContacts: [Entity, number][]
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, rig, patches, role, vitals } = entity
  const dash = entity.world.entities.get(entity.id, dashControl)
  const drone = entity.world.entities.get(entity.id, droneControl)
  return {
    tick: entity.world.tick,
    movement: snapshotMovement(entity.movement),
    ...structuredClone({
      look, life, weaponControl, swordControl, defense, abilities, rig, patches, role, vitals,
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
  const { look, life, weaponControl, swordControl, defense, abilities, rig, patches, role, vitals } = entity
  const { tick, entities } = entity.world
  const dash = entities.get(entity.id, dashControl)
  const drone = entities.get(entity.id, droneControl)
  return {
    tick, movement: movementView(entity.movement), look, life, weaponControl, swordControl, defense, abilities, rig, patches, role, vitals,
    ...(dash && { dash }),
    ...(drone && { drone }),
    effects: attachedEffects(entity), actions: actionState(entity),
    surfaceContacts: [...entities.get(entity.id, surfaceContacts) ?? []],
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, look, life, weaponControl, swordControl, defense, abilities, rig, patches, role, vitals,
    effects, actions, dash, drone, surfaceContacts: contacts } = structuredClone(snapshot)
  entity.world.tick = tick
  // The rig and patches pick the motor profile, so they are restored before the role applies it.
  setPatchCounts(entity, patches)
  if (rig?.id) entity.rig.id = rig.id
  else delete entity.rig.id
  entity.rig.burstAt = rig?.burstAt ?? 0
  setRole(entity, role)
  if (role === 'pilot') entity.baseline.health = vitals.max
  Object.assign(entity.vitals, vitals)
  applyRoleProfile(entity)
  if (rig?.tether) entity.rig.tether = rig.tether
  else delete entity.rig.tether
  if (role === 'pilot') entity.world.entities.set(entity.id, dashControl, dash ?? { readyAt: 0 })
  restoreMovement(entity.movement, movement)
  entity.movement.rocket.fuel = Math.min(entity.movement.tuning.rocket.capacity, entity.movement.rocket.fuel)
  Object.assign(entity.look, look)
  Object.assign(entity.life, life, { killer: life.killer })
  Object.assign(entity.weaponControl, weaponControl)
  restoreDrone(entity, drone)
  delete entity.swordControl.fuelCharge
  delete entity.swordControl.airCharge
  Object.assign(entity.swordControl, swordControl, { swordSwing: swordControl.swordSwing })
  Object.assign(entity.defense, { guard: defense.guard, recovery: defense.recovery, attackLockUntil: defense.attackLockUntil,
    staggerUntil: defense.staggerUntil, punish: defense.punish, hang: defense.hang, spikeUntil: defense.spikeUntil,
    knockdown: defense.knockdown, stored: defense.stored, hoverBrake: defense.hoverBrake, carryUntil: defense.carryUntil, airFuelAt: defense.airFuelAt })
  Object.assign(entity.abilities, abilities, { equipped: abilities.equipped, rejection: abilities.rejection })
  entity.world.entities.set(entity.id, surfaceContacts, new Map(contacts))
  restoreEffects(entity, effects)
  restoreActions(entity, actions)
}

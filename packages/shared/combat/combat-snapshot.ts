import { movementView, restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { type Pilot, applyRoleProfile } from './combatant'
import { attachedEffects, restoreEffects } from './effects'
import { surfaceContacts } from './spatial'
import { dashControl } from './components'
import type { DashControl } from './recovery'
import { setPatchCounts } from './patches'
import { droneControl, restoreDrone, type DroneState } from './drone'
import { damagePercent, type DamagePercent } from './percent'
import type { Entity } from '../ecs/world'

export type ArenaState = Pick<Pilot, 'look' | 'life' | 'weaponControl' | 'swordControl' | 'defense' | 'abilities' | 'rig' | 'patches' | 'vitals'> & {
  tick: number
  movement: MovementState
  effects: ReturnType<typeof attachedEffects>
  dash?: DashControl
  drone?: DroneState
  /** The percent damage model, while installed (Sumo). */
  percent?: DamagePercent
  surfaceContacts: [Entity, number][]
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, rig, patches, vitals } = entity
  const dash = entity.world.entities.get(entity.id, dashControl)
  const drone = entity.world.entities.get(entity.id, droneControl)
  const percent = entity.world.entities.get(entity.id, damagePercent)
  return {
    tick: entity.world.tick,
    movement: snapshotMovement(entity.movement),
    ...structuredClone({
      look, life, weaponControl, swordControl, defense, abilities, rig, patches, vitals,
      ...(dash && { dash }),
      ...(drone && { drone }),
      ...(percent && { percent }),
      effects: attachedEffects(entity),
      surfaceContacts: [...entity.world.entities.get(entity.id, surfaceContacts) ?? []],
    }),
  }
}

/** The transport serializes this view synchronously before the world advances. */
export function pilotSnapshotView(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, rig, patches, vitals } = entity
  const { tick, entities } = entity.world
  const dash = entities.get(entity.id, dashControl)
  const drone = entities.get(entity.id, droneControl)
  const percent = entities.get(entity.id, damagePercent)
  return {
    tick, movement: movementView(entity.movement), look, life, weaponControl, swordControl, defense, abilities, rig, patches, vitals,
    ...(dash && { dash }),
    ...(drone && { drone }),
    ...(percent && { percent }),
    effects: attachedEffects(entity),
    surfaceContacts: [...entities.get(entity.id, surfaceContacts) ?? []],
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, look, life, weaponControl, swordControl, defense, abilities, rig, patches, vitals,
    effects, dash, drone, percent, surfaceContacts: contacts } = structuredClone(snapshot)
  entity.world.tick = tick
  // The rig and patches pick the motor profile, so they are restored before applying it.
  setPatchCounts(entity, patches)
  if (rig?.id) entity.rig.id = rig.id
  else delete entity.rig.id
  if (rig?.relics) entity.rig.relics = [...rig.relics]
  else delete entity.rig.relics
  entity.rig.burstAt = rig?.burstAt ?? 0
  entity.baseline.health = vitals.max
  Object.assign(entity.vitals, vitals)
  // The carried guns weigh on the profile too.
  Object.assign(entity.weaponControl, weaponControl)
  applyRoleProfile(entity)
  if (rig?.tether) entity.rig.tether = rig.tether
  else delete entity.rig.tether
  if (rig?.tetherReadyAt !== undefined) entity.rig.tetherReadyAt = rig.tetherReadyAt
  else delete entity.rig.tetherReadyAt
  entity.world.entities.set(entity.id, dashControl, dash ?? { readyAt: 0 })
  if (percent) entity.world.entities.set(entity.id, damagePercent, percent)
  else entity.world.entities.remove(entity.id, damagePercent)
  restoreMovement(entity.movement, movement)
  entity.movement.rocket.fuel = Math.min(entity.movement.tuning.rocket.capacity, entity.movement.rocket.fuel)
  Object.assign(entity.look, look)
  Object.assign(entity.life, life, { killer: life.killer, damageImmune: life.damageImmune, knockbackImmune: life.knockbackImmune })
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
}

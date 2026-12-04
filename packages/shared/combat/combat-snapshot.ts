import { movementView, restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { type Pilot, setRole } from './combatant'
import { attachedEffects, restoreEffects } from './effects'
import { mechArmament, type freshMechAttacks } from './weapons'
import { surfaceContacts } from './spatial'
import type { Entity } from '../ecs/world'

export type ArenaState = Pick<Pilot, 'look' | 'life' | 'weaponControl' | 'swordControl' | 'defense' | 'abilities' | 'role' | 'vitals'> & {
  tick: number
  movement: MovementState
  effects: ReturnType<typeof attachedEffects>
  armament?: ReturnType<typeof freshMechAttacks>
  surfaceContacts: [Entity, number][]
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals } = entity
  return {
    tick: entity.world.tick,
    movement: snapshotMovement(entity.movement),
    ...structuredClone({
      look, life, weaponControl, swordControl, defense, abilities, role, vitals,
      effects: attachedEffects(entity),
      armament: entity.world.entities.get(entity.id, mechArmament),
      surfaceContacts: [...entity.world.entities.get(entity.id, surfaceContacts) ?? []],
    }),
  }
}

/** The transport serializes this view synchronously before the world advances. */
export function pilotSnapshotView(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals } = entity
  const { tick, entities } = entity.world
  return {
    tick, movement: movementView(entity.movement), look, life, weaponControl, swordControl, defense, abilities, role, vitals,
    effects: attachedEffects(entity), armament: entities.get(entity.id, mechArmament),
    surfaceContacts: [...entities.get(entity.id, surfaceContacts) ?? []],
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, look, life, weaponControl, swordControl, defense, abilities, role, vitals,
    effects, armament, surfaceContacts: contacts } = structuredClone(snapshot)
  entity.world.tick = tick
  setRole(entity, role)
  restoreMovement(entity.movement, movement)
  Object.assign(entity.look, look)
  Object.assign(entity.life, life, { killer: life.killer })
  Object.assign(entity.weaponControl, weaponControl)
  Object.assign(entity.swordControl, swordControl, { swordSwing: swordControl.swordSwing })
  Object.assign(entity.defense, defense)
  Object.assign(entity.vitals, vitals)
  Object.assign(entity.abilities, abilities, { rejection: abilities.rejection })
  entity.world.entities.set(entity.id, surfaceContacts, new Map(contacts))
  restoreEffects(entity, effects)
  if (armament) entity.world.entities.set(entity.id, mechArmament, armament)
  else entity.world.entities.remove(entity.id, mechArmament)
}

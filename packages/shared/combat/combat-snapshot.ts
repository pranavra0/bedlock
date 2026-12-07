import { movementView, restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { type Pilot, setRole } from './combatant'
import { attachedEffects, restoreEffects } from './effects'
import { actionState, restoreActions } from './operator-actions'
import { surfaceContacts } from './spatial'
import { dashControl, grappleControl } from './components'
import type { DashControl } from './recovery'
import { isEquippableAbility } from '../../content/abilities/pilot'
import type { Entity } from '../ecs/world'

export type ArenaState = Pick<Pilot, 'look' | 'life' | 'weaponControl' | 'swordControl' | 'defense' | 'abilities' | 'role' | 'vitals'> & {
  tick: number
  movement: MovementState
  effects: ReturnType<typeof attachedEffects>
  grapple?: { readyAt: number }
  dash?: DashControl
  actions?: ReturnType<typeof actionState>
  surfaceContacts: [Entity, number][]
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals } = entity
  const grapple = entity.world.entities.get(entity.id, grappleControl)
  const dash = entity.world.entities.get(entity.id, dashControl)
  return {
    tick: entity.world.tick,
    movement: snapshotMovement(entity.movement),
    ...structuredClone({
      look, life, weaponControl, swordControl, defense, abilities, role, vitals,
      ...(grapple && { grapple }),
      ...(dash && { dash }),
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
  return {
    tick, movement: movementView(entity.movement), look, life, weaponControl, swordControl, defense, abilities, role, vitals,
    ...(grapple && { grapple }),
    ...(dash && { dash }),
    effects: attachedEffects(entity), actions: actionState(entity),
    surfaceContacts: [...entities.get(entity.id, surfaceContacts) ?? []],
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, look, life, weaponControl, swordControl, defense, abilities, role, vitals,
    effects, actions, grapple, dash, surfaceContacts: contacts } = structuredClone(snapshot)
  entity.world.tick = tick
  setRole(entity, role)
  const control = entity.world.entities.get(entity.id, grappleControl)
  const { grapple: legacyGrappleReadyAt, ...readyAt } = abilities.readyAt as typeof abilities.readyAt & { grapple?: number }
  if (control) control.readyAt = grapple?.readyAt ?? legacyGrappleReadyAt ?? 0
  if (!control) effects.tether = undefined
  if (role === 'pilot') entity.world.entities.set(entity.id, dashControl, dash ?? { readyAt: 0 })
  restoreMovement(entity.movement, movement)
  Object.assign(entity.look, look)
  Object.assign(entity.life, life, { killer: life.killer })
  Object.assign(entity.weaponControl, weaponControl)
  Object.assign(entity.swordControl, swordControl, { swordSwing: swordControl.swordSwing })
  const { canRebound, ...recovery } = defense.recovery as typeof defense.recovery & { canRebound?: boolean }
  if (role === 'mech') {
    delete recovery.reboundUntil
    delete recovery.reboundInputUntil
    delete recovery.reboundJumpHeld
  }
  else if (canRebound && recovery.reboundUntil === undefined) recovery.reboundUntil = recovery.resistUntil
  Object.assign(entity.defense, { guard: defense.guard, recovery, attackLockUntil: defense.attackLockUntil })
  Object.assign(entity.vitals, vitals)
  // Older snapshots used the fourth slot for Grapple. Clear any obsolete equipment entry.
  for (const [index, ability] of abilities.slots.entries()) {
    if (ability !== null && !isEquippableAbility(ability)) abilities.slots[index] = null
  }
  Object.assign(entity.abilities, abilities, { readyAt, rejection: abilities.rejection })
  entity.world.entities.set(entity.id, surfaceContacts, new Map(contacts))
  restoreEffects(entity, effects)
  restoreActions(entity, actions)
}

import { movementView, restoreMovement, snapshotMovement, type MovementState } from '../movement/motor'
import { type Pilot, setRole } from './combatant'
import { attachedEffects, restoreEffects } from './effects'
import { actionState, restoreActions } from './operator-actions'
import { surfaceContacts } from './spatial'
import { dashControl, grappleControl } from './components'
import type { DashControl } from './recovery'
import { enqueueCard, freshArsenal, weaponCard } from './pilot'
import { equipment, equipmentIds, isEquipment } from '../../content/combat/equipment'
import { applyPilotBuild, freshBuild } from './modifications'
import type { Entity } from '../ecs/world'

export type ArenaState = Pick<Pilot, 'look' | 'life' | 'weaponControl' | 'swordControl' | 'defense' | 'abilities' | 'role' | 'vitals' | 'build'> & {
  tick: number
  movement: MovementState
  effects: ReturnType<typeof attachedEffects>
  grapple?: { readyAt: number }
  dash?: DashControl
  actions?: ReturnType<typeof actionState>
  surfaceContacts: [Entity, number][]
}

export function snapshotPilot(entity: Pilot): ArenaState {
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals, build } = entity
  const grapple = entity.world.entities.get(entity.id, grappleControl)
  const dash = entity.world.entities.get(entity.id, dashControl)
  return {
    tick: entity.world.tick,
    movement: snapshotMovement(entity.movement),
    ...structuredClone({
      look, life, weaponControl, swordControl, defense, abilities, role, vitals, build,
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
  const { look, life, weaponControl, swordControl, defense, abilities, role, vitals, build } = entity
  const { tick, entities } = entity.world
  const grapple = entities.get(entity.id, grappleControl)
  const dash = entities.get(entity.id, dashControl)
  return {
    tick, movement: movementView(entity.movement), look, life, weaponControl, swordControl, defense, abilities, role, vitals, build,
    ...(grapple && { grapple }),
    ...(dash && { dash }),
    effects: attachedEffects(entity), actions: actionState(entity),
    surfaceContacts: [...entities.get(entity.id, surfaceContacts) ?? []],
  }
}

export function restorePilot(entity: Pilot, snapshot: ArenaState) {
  const { tick, movement, look, life, weaponControl, swordControl, defense, abilities, role, vitals, build,
    effects, actions, grapple, dash, surfaceContacts: contacts } = structuredClone(snapshot)
  entity.world.tick = tick
  setRole(entity, role)
  entity.build = build ?? freshBuild()
  Object.assign(entity.vitals, vitals)
  applyPilotBuild(entity)
  const control = entity.world.entities.get(entity.id, grappleControl)
  const { readyAt: legacyCooldowns, slots: _legacySlots, ...abilityState } = abilities as typeof abilities & { readyAt?: { grapple?: number }; slots?: unknown }
  if (control) control.readyAt = grapple?.readyAt ?? legacyCooldowns?.grapple ?? 0
  if (!control) effects.tether = undefined
  if (role === 'pilot') entity.world.entities.set(entity.id, dashControl, dash ?? { readyAt: 0 })
  restoreMovement(entity.movement, movement)
  entity.movement.rocket.fuel = Math.min(entity.movement.tuning.rocket.capacity, entity.movement.rocket.fuel)
  Object.assign(entity.look, look)
  Object.assign(entity.life, life, { killer: life.killer })
  const arsenal = weaponControl.arsenal
  if (arsenal.selected === undefined) {
    type LegacyCard = { id: number; kind: string; ammo?: number; reserve?: number; reloadAt?: number; weapon?: unknown; ability?: unknown }
    const legacy = arsenal as unknown as { primary: typeof arsenal.primary; projectileSequence: number;
      switchUntil?: number; cardSequence?: number; cards?: LegacyCard[]; cardDrawn?: boolean;
      active?: string; secondary?: { weapon: unknown; ammo: number } }
    const restored = freshArsenal()
    Object.assign(restored, { primary: legacy.primary, projectileSequence: legacy.projectileSequence,
      switchUntil: legacy.switchUntil ?? 0 })
    const oldCards: LegacyCard[] = legacy.cards ?? [
      ...(legacy.secondary ? [{ id: 1, kind: 'weapon', ...legacy.secondary }] : []),
      ...(Array.isArray(_legacySlots) ? _legacySlots.map((ability, index) => ({ id: index + 2, kind: 'ability', ability })) : []),
    ]
    for (const previous of oldCards) {
      const id = previous.kind === 'weapon' ? previous.weapon
        : equipmentIds.find(choice => equipment[choice].sacrifice === previous.ability)
      if (!isEquipment(id)) continue
      const payload = weaponCard(id)
      const ammo = previous.ammo ?? payload.ammo
      const reserve = previous.reserve ?? payload.reserve
      if (ammo + reserve <= 0) continue
      const card = enqueueCard(restored, { equipment: id, ammo, reserve }, previous.id)
      card.reloadAt = previous.reloadAt ?? 0
      if (previous === oldCards[0] && (legacy.cardDrawn || legacy.active === 'secondary')) restored.selected = card.id
    }
    restored.cardSequence = Math.max(restored.cardSequence, legacy.cardSequence ?? 0)
    weaponControl.arsenal = restored
  }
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
  Object.assign(entity.abilities, abilityState, { rejection: abilities.rejection })
  entity.world.entities.set(entity.id, surfaceContacts, new Map(contacts))
  restoreEffects(entity, effects)
  restoreActions(entity, actions)
}

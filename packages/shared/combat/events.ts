import type { Ability } from '../../content/abilities/pilot'
import type { Vec3 } from '../movement/math'
import type { CombatEvent } from './combat-input'
import type { Pilot } from './combatant'

export function emitCombat(entity: Pilot, event: CombatEvent) {
  entity.world.events.push({ owner: entity.id, tick: entity.world.tick, revision: entity.life.revision, event })
}

export function abilityCue(entity: Pilot, ability: Ability, cue: Extract<CombatEvent, { type: 'ability' }>['cue'],
  point: Vec3, details: { to?: Vec3; target?: string; radius?: number; duration?: number } = {}) {
  emitCombat(entity, { type: 'ability', ability, cue, point, source: entity.id, ...details })
}

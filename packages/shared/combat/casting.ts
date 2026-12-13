import { abilityCue } from './events'
import { stressTerrain } from './fracture'
import { hasClearPath } from '../physics/stage'
import { startPlunge } from '../movement/plunge'
import { meteorContains, meteorOrigin, meteorPlan } from './meteor'
import { isDead } from './rules'
import type { Pilot } from './combatant'
import type { CastRejection, LandingPreview } from './abilities'
import { plus, scale, unit, vec, minus, flat } from '../movement/math'
import { pilotAbilities, type AbilityOfKind } from '../../content/abilities/pilot'
import { dashTuning } from './rig'
import { chestPoint } from './aim'
import { combatTargets, areaTargetPoint, canAffect } from './hitboxes'
import { applyDamage } from './damage'
import { landingImpact, setLanding } from './effects'
import { spatialImpulse } from './spatial'
import { attacksBlocked, showingHeavyWindup } from './weapons'
import { dashState } from './recovery'

/** Abilities that move the pilot's own body to a planned point. */
export type PilotAbility = AbilityOfKind<'plunge'>

/** True while Meteor is still moving the pilot. */
export function performingAbility(entity: Pilot) {
  return entity.movement.rocket.plunge > 0
}

/** Shared restrictions for any activation, checked before the gunbot leaves. */
export function activationBlocked(entity: Pilot, pilotAction: boolean): CastRejection | undefined {
  const m = entity.movement
  const { tick } = entity.world
  if (attacksBlocked(entity)) return 'Attack recovery'
  if (m.rocket.plunge > 0 || m.rocket.recovery > 0) return 'Action in progress'
  // The pilot dash resolves in pre-motion, ahead of ability activation.
  if (pilotAction && dashState(entity)?.readyAt === tick + dashTuning(entity).rearmTicks) return 'Action in progress'
  if (pilotAction && (showingHeavyWindup(entity) || entity.swordControl.swordSwing?.heavy)) return 'Action in progress'
  return undefined
}

/** Plans Meteor against the current aim. `apply` commits it to the pilot. */
export function planPilotAbility(entity: Pilot, ability: PilotAbility) {
  const m = entity.movement
  const from = chestPoint(m)
  const definition = pilotAbilities[ability]
  const reason = activationBlocked(entity, true)
  const { target, direction, landing } = meteorPlan(entity, entity.look.aim)
  const apply = () => {
    startPlunge(m, target, direction)
    setLanding(entity, landing?.point, direction)
    abilityCue(entity, ability, 'cast', from, { to: landing?.point, radius: definition.radius })
  }
  return { reason, apply }
}

/** Resolves a Meteor landing captured by the motor this tick. */
export function resolveLanding(entity: Pilot) {
  const impact = entity.world.entities.get(entity.id, landingImpact)
  if (!impact) return
  if ('damage' in impact) meteorImpact(entity, impact)
  entity.world.entities.remove(entity.id, landingImpact)
}

function meteorImpact(entity: Pilot, landing: LandingPreview & { damage: number }) {
  const { point, direction, damage } = landing
  const { radius, waveRange, lift } = pilotAbilities.meteor
  const origin = meteorOrigin(point)
  stressTerrain(entity.world, origin, damage * 3.7, radius, entity.id)
  abilityCue(entity, 'meteor', 'impact', point, { radius, to: plus(point, scale(direction, waveRange)) })
  let hits = 0
  for (const target of combatTargets(entity)) {
    if (isDead(target.vitals) || !canAffect(entity, target)) continue
    const center = areaTargetPoint(target, origin)
    if (!meteorContains(landing, center) || !hasClearPath(entity.world.terrain, origin, center)) continue
    hits++
    applyDamage(entity.world, { source: entity.id, target: target.id, point: center, amount: damage, ability: 'meteor', delivery: 'ability' })
  }
  spatialImpulse(entity.world, entity.id, origin, center => {
    if (meteorContains(landing, center)) return plus(scale(unit(flat(minus(center, point))), 3), vec(0, lift))
    return undefined
  })
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}

import { abilityCue } from './events'
import { stressTerrain } from './fracture'
import { hasClearPath } from '../physics/stage'
import { displacementDistance } from '../movement/motor'
import { startPlunge } from '../movement/plunge'
import { meteorContains, meteorOrigin, meteorPlan } from './meteor'
import { isDead, ticks } from './rules'
import type { Pilot } from './combatant'
import type { CastRejection, LandingPreview } from './abilities'
import { plus, scale, unit, vec, minus, flat, dot, reject, length } from '../movement/math'
import { pilotAbilities, type AbilityOfKind } from '../../content/abilities/pilot'
import { pilotDash } from '../../content/combat/pilot'
import { chestPoint, directionOf, facingOf } from './aim'
import { combatTargets, areaTargetPoint, canAffect } from './hitboxes'
import { applyDamage } from './damage'
import { dashMotion, dashOf, landingImpact, setLanding } from './effects'
import { spatialImpulse } from './spatial'
import { attacksBlocked, showingHeavyWindup } from './weapons'
import { dashState } from './recovery'

/** Abilities the gunbot lends to the pilot's own body instead of taking a form in the world. */
export type PilotAbility = AbilityOfKind<'dash' | 'plunge'>

export function actsOnPilot(ability: string): ability is PilotAbility {
  const kind = pilotAbilities[ability as PilotAbility]?.kind
  return kind === 'dash' || kind === 'plunge'
}

/** True while Wrong Way or Meteor is still moving the pilot. */
export function performingAbility(entity: Pilot) {
  return Boolean(dashOf(entity)) || entity.movement.rocket.plunge > 0
}

/** Shared restrictions for any activation, checked before the gunbot leaves. */
export function activationBlocked(entity: Pilot, pilotAction: boolean): CastRejection | undefined {
  const m = entity.movement
  const { tick } = entity.world
  if (attacksBlocked(entity)) return 'Attack recovery'
  if (m.rocket.plunge > 0 || m.rocket.recovery > 0 || dashOf(entity)) return 'Action in progress'
  // The pilot dash resolves in pre-motion, ahead of ability activation.
  if (pilotAction && dashState(entity)?.readyAt === tick + pilotDash.rearmTicks) return 'Action in progress'
  if (pilotAction && (showingHeavyWindup(entity) || entity.swordControl.swordSwing?.heavy)) return 'Action in progress'
  return undefined
}

/** Plans Wrong Way or Meteor against the current aim. `apply` commits it to the pilot. */
export function planPilotAbility(entity: Pilot, ability: PilotAbility) {
  const m = entity.movement
  const { tick } = entity.world
  const aim = entity.look.aim
  const from = chestPoint(m)
  const definition = pilotAbilities[ability]
  let reason = activationBlocked(entity, true)
  let apply: () => void
  if (definition.kind === 'dash') {
    const aimed = directionOf(aim.yaw, aim.pitch)
    const direction = m.grounded && dot(aimed, m.surfaceNormal) <= 0
      ? unit(reject(facingOf(aim.yaw), m.surfaceNormal)) : aimed
    const distance = displacementDistance(m, direction, definition.range)
    if (!reason && distance < definition.minimum) reason = 'Blocked by cover'
    apply = () => {
      entity.world.entities.set(entity.id, dashMotion, { direction, distance,
        until: tick + ticks(definition.duration), speed: definition.range / definition.duration, exitSpeed: definition.exitSpeed })
      m.velocity = scale(direction, Math.min(16, length(m.velocity) * 0.65))
      abilityCue(entity, ability, 'cast', from, { to: plus(from, scale(direction, distance)), duration: definition.duration })
    }
  } else {
    const { target, direction, landing } = meteorPlan(entity, aim)
    apply = () => {
      startPlunge(m, target, direction)
      setLanding(entity, landing?.point, direction)
      abilityCue(entity, ability, 'cast', from, { to: landing?.point, radius: definition.radius })
    }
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
  stressTerrain(entity.world, origin, damage * 3.7, radius)
  abilityCue(entity, 'meteor', 'impact', point, { radius, to: plus(point, scale(direction, waveRange)) })
  let hits = 0
  for (const target of combatTargets(entity)) {
    if (isDead(target.vitals) || !canAffect(entity, target)) continue
    const center = areaTargetPoint(target, origin)
    if (!meteorContains(landing, center) || !hasClearPath(entity.world.terrain, origin, center)) continue
    hits++
    applyDamage(entity.world, { source: entity.id, target: target.id, point: center, amount: damage, delivery: 'ability' })
  }
  spatialImpulse(entity.world, entity.id, origin, center => {
    if (meteorContains(landing, center)) return plus(scale(unit(flat(minus(center, point))), 3), vec(0, lift))
    return undefined
  })
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}

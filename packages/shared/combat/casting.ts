import { abilityCue } from './events'
import { stressTerrain } from './fracture'
import { hasClearPath } from '../physics/stage'
import { meteorContains, meteorOrigin } from './meteor'
import { isDead } from './rules'
import type { Pilot } from './combatant'
import type { LandingPreview } from './abilities'
import { plus, scale, unit, vec, minus, flat } from '../movement/math'
import { pilotAbilities } from '../../content/abilities/pilot'
import { combatTargets, areaTargetPoint, canAffect } from './hitboxes'
import { applyDamage } from './damage'
import { landingImpact } from './effects'
import { spatialImpulse } from './spatial'

/** Resolves a Dive's Meteor landing captured by the motor this tick. */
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
  })
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}

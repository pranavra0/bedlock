import type { ExplosionDefinition } from '../../content/weapons/projectiles'
import type { Entity } from '../ecs/world'
import { length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import { applyDamage } from './damage'
import { body, hurtbox, operatorMotor } from './components'
import { emitCombat } from './events'
import { stressTerrain } from './fracture'
import { areaContact, strikeOrigin, targetsIn, type CombatTarget } from './hitboxes'
import { bodyContactPoint, impulseBody } from './spatial'
import type { CombatWorld } from './world'

export function detonate(world: CombatWorld, source: Entity, point: Vec3, blast: ExplosionDefinition,
  direct?: CombatTarget, normal?: Vec3) {
  const { radius, selfScale, impulse } = blast
  const { entities } = world
  stressTerrain(world, point, blast.terrainStress, radius)
  const owner = entities.get(source, operatorMotor)
  if (owner) emitCombat(owner, { type: 'area', point, radius, authoritative: true, blast: blast.cue,
    ...(normal && { normal }) })

  const targets = targetsIn(world, source)
  const selfTarget = entities.get(source, hurtbox)?.target
  if (selfScale !== undefined && selfTarget) targets.push(selfTarget)
  for (const target of targets) {
    const self = source === target.id
    if (self && selfScale === undefined || blast.operatorsOnly && !entities.get(target.id, operatorMotor)) continue
    const center = strikeOrigin(target)
    const sample = blast.operatorsOnly ? entities.get(target.id, body)?.areaCenter?.(point) ?? center : center
    const contact = areaContact(world, source, target, point, radius, sample, !blast.operatorsOnly && target === direct)
    if (!contact?.strength) continue
    const floor = blast.damageFloor ?? 0
    const damage = blast.damage * (floor + contact.strength * (1 - floor)) * (self ? selfScale ?? 1 : 1)
    applyDamage(world, { source, target: target.id, point: center, amount: damage, delivery: blast.delivery ?? 'weapon' })
  }

  // A body can receive an explosion impulse independently of its damage parts.
  for (const [id, response] of entities.query(body)) {
    if (id === source && selfScale === undefined || response.available?.(source) === false) continue
    const sample = blast.operatorsOnly ? response.areaCenter?.(point) : undefined
    const center = sample ?? response.center?.() ?? bodyContactPoint(world, id, point)
    const offset = minus(center, point)
    const wasDirect = !blast.operatorsOnly && id === direct?.id
    const fraction = wasDirect ? 1 : 1 - length(offset) / radius
    if (fraction <= 0 || !wasDirect && !hasClearPath(world.terrain, point, center)) continue
    const direction = plus(unit(offset), vec(0, blast.lift ?? 0))
    const strong = fraction > (blast.strongThreshold ?? Infinity)
    impulseBody(world, id, scale(blast.normalizeImpulse ? unit(direction) : direction,
      impulse * (blast.impulseFalloff ? fraction : 1)), strong)
  }
}

import type { ExplosionDefinition } from '../../content/weapons/projectiles'
import type { Entity } from '../ecs/world'
import { length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import { applyDamage } from './damage'
import { body, hurtbox, operatorMotor, type ImpulseCause } from './components'
import { emitCombat } from './events'
import { stressTerrain } from './fracture'
import { areaContact, strikeOrigin, targetsIn, type CombatTarget } from './hitboxes'
import { bodyContactPoint, impulseBody, queueImpulse } from './spatial'
import type { CombatWorld } from './world'

export function detonate(world: CombatWorld, source: Entity, cause: ImpulseCause, point: Vec3, blast: ExplosionDefinition,
  direct?: CombatTarget, normal?: Vec3, options?: { exclude?: readonly Entity[]; damaged?: Entity[]; closest?: boolean },
  origin?: import('./rules').HitOrigin) {
  if (options && world.prediction) return
  const { radius, selfScale, impulse } = blast
  const { entities } = world
  stressTerrain(world, point, blast.terrainStress, radius, source)
  const owner = entities.get(source, operatorMotor)
  const struck = direct && entities.get(direct.id, operatorMotor)
  // A direct hit on a pilot in the air is an airshot: same damage, its own cue.
  const airshot = Boolean(struck && !struck.movement.grounded)
  if (owner) emitCombat(owner, { type: 'area', point, radius, authoritative: true, blast: blast.cue,
    ...(normal && { normal }), ...(direct && { direct: true }), ...(airshot && { airshot }) })

  const targets = blast.damage > 0 ? targetsIn(world, source) : []
  const selfTarget = entities.get(source, hurtbox)?.target
  if (selfScale !== undefined && selfTarget) targets.push(selfTarget)
  for (const target of targets) {
    if (options?.exclude?.includes(target.id)) continue
    const self = source === target.id
    if (self && selfScale === undefined || blast.operatorsOnly && !entities.get(target.id, operatorMotor)) continue
    const center = strikeOrigin(target)
    const response = entities.get(target.id, body)
    const sample = options?.closest && response ? bodyContactPoint(world, target.id, point)
      : blast.operatorsOnly ? response?.areaCenter?.(point) ?? center : center
    const contact = areaContact(world, source, target, point, radius, sample, !blast.operatorsOnly && target === direct)
    if (!contact?.strength) continue
    const floor = blast.damageFloor ?? 0
    const damage = blast.damage * (floor + contact.strength * (1 - floor)) * (self ? selfScale ?? 1 : 1)
    const accepted = applyDamage(world, { ...origin, source, target: target.id, point: center, direction: unit(minus(center, point)),
      amount: damage, delivery: blast.delivery ?? 'weapon', ...(blast.delivery === 'environment' && { unarmored: true }) })
    if (accepted) options?.damaged?.push(target.id)
  }

  // A body can receive an explosion impulse independently of its damage parts.
  for (const [id, response] of entities.query(body)) {
    if (options?.exclude?.includes(id)) continue
    if (id === source && selfScale === undefined || response.available?.(source) === false) continue
    const sample = options?.closest ? bodyContactPoint(world, id, point)
      : blast.operatorsOnly ? response.areaCenter?.(point) : undefined
    const center = sample ?? response.center?.() ?? bodyContactPoint(world, id, point)
    const offset = minus(center, point)
    const wasDirect = !blast.operatorsOnly && id === direct?.id
    const fraction = wasDirect ? 1 : 1 - length(offset) / radius
    if (fraction <= 0 || !wasDirect && !hasClearPath(world.terrain, point, center)) continue
    const direction = plus(unit(offset), vec(0, blast.lift ?? 0))
    const strong = fraction > (blast.strongThreshold ?? Infinity)
    const scaleFor = (wasDirect ? blast.directImpulse ?? 1 : 1) * (id === source ? blast.selfImpulse ?? 1 : 1)
    const push = scale(blast.normalizeImpulse ? unit(direction) : direction, impulse * scaleFor * (blast.impulseFalloff ? fraction : 1))
    const contribution = { vector: push, strong, cause }
    if (options) queueImpulse(world, id, contribution)
    else impulseBody(world, id, contribution)
  }
}

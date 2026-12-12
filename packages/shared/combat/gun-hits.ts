import type { FlightDefinition } from '../../content/weapons/projectiles'
import type { Entity } from '../ecs/world'
import { flat, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { enterHang, hanging } from './air-melee'
import { operatorMotor } from './components'
import { isDead } from './rules'
import { impulseBody } from './spatial'
import type { CombatWorld } from './world'

/**
 * Guns in the air fight (docs/match-flow-plan.md §4b), on the server. A gun hit on a pilot already hanging refreshes
 * the hang, so shots keep a blade combo up from range. A form's `effect` can start a hang (Juggle, Pin), launch like a
 * heavy (Slug, a Rail headshot), or pluck a patch with a headshot. Launches and plucks move patches through the same
 * `knocked` policy as the blade.
 */
export function gunHit(world: CombatWorld, source: Entity, target: Entity, pierce: NonNullable<FlightDefinition['pierce']>,
  direction: Vec3, headshot: boolean) {
  if (world.prediction || pierce.delivery !== 'weapon' || source === target) return
  const victim = world.entities.get(target, operatorMotor)
  if (!victim || isDead(victim.vitals)) return
  const effect = pierce.effect
  if (effect?.launch && (!effect.headshotOnly || headshot)) {
    const along = unit(plus(flat(direction), vec(0, effect.lift ?? 0.3)))
    impulseBody(world, target, { vector: scale(along, effect.launch), strong: true, cause: { kind: 'actor', source } })
    world.policy.knocked?.(source, target, 'launch', along)
    return
  }
  if (effect?.hang || hanging(victim)) enterHang(victim)
  if (effect?.pluck && headshot) world.policy.knocked?.(source, target, 'launch', vec(0, 1, 0))
}

/** A rocket's direct hit on a pilot knocks patches out along the blast. */
export function rocketDirectHit(world: CombatWorld, source: Entity, target: Entity, direction: Vec3) {
  if (world.prediction || source === target) return
  const victim = world.entities.get(target, operatorMotor)
  if (!victim || isDead(victim.vitals)) return
  world.policy.knocked?.(source, target, 'launch', unit(plus(flat(direction), vec(0, 0.5))))
}

import type { Entity } from '../ecs/world'
import { facingOf } from './aim'
import { body, motion, operatorMotor, transform } from './components'
import { emitCombat } from './events'
import { grip, held } from './operator-actions'
import { impulseBody } from './spatial'
import { plus, scale, vec, type Vec3 } from '../movement/math'
import type { CombatWorld } from './world'

/** Lets go of the held body without throwing it. */
export function releaseGrip(world: CombatWorld, holder: Entity, pop?: Vec3) {
  const hold = world.entities.get(holder, grip)
  if (!hold) return
  world.entities.remove(holder, grip)
  if (world.entities.get(hold.target, held)?.holder !== holder) return
  world.entities.remove(hold.target, held)
  if (pop) launchBody(world, hold.target, pop)
}

/** Sets a body's velocity outright. A character takes it on its motor, anything else through its own impulse response. */
export function launchBody(world: CombatWorld, id: Entity, velocity: Vec3) {
  const victim = world.entities.get(id, operatorMotor)
  if (victim) {
    victim.movement.velocity = velocity
    victim.movement.grounded = false
    victim.movement.coyoteTime = 0
    return
  }
  const speed = world.entities.get(id, motion)
  const response = world.entities.get(id, body)
  if (!speed || !response) return
  speed.velocity = vec()
  impulseBody(world, id, { vector: scale(velocity, response.mass ?? 1), strong: true, cause: { kind: 'environment' } })
}

/** Damage to a holder counts toward the rescue of the body it holds. */
export function rescueDamage(world: CombatWorld, target: Entity, source: Entity, amount: number) {
  const hold = world.entities.get(target, grip)
  if (!hold || source === hold.target || source === target) return
  hold.rescue += amount
  if (hold.rescue < hold.profile.rescueDamage) return
  const holder = world.entities.get(target, operatorMotor)
  const point = world.entities.get(hold.target, transform)?.position ?? holder?.movement.position ?? vec()
  if (holder) emitCombat(holder, { type: 'grab', phase: 'rescue', point, source: target, target: hold.target, actionId: world.tick })
  const away = holder ? scale(facingOf(holder.look.aim.yaw), 4) : vec()
  releaseGrip(world, target, plus(away, vec(0, hold.profile.rescuePop)))
}


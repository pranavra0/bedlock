import { type Vec3, length, scale, unit } from '../movement/math'
import { impulseMovement } from '../movement/motor'
import { cancelPlunge } from '../movement/plunge'
import { cut } from '../physics/stage'
import { chestPoint } from './aim'
import type { Pilot } from './combatant'
import { dashMotion, downUntil, markOf, pendingLanding, landingImpact } from './effects'
import { emitCombat } from './events'
import { releaseGrapple } from './grapple'
import { acceptLaunch, launchTuning } from './recovery'
import { activeModifiers, cancelActionMotion, sweepingStrike } from './operator-actions'
import { isDead } from './rules'

export function guarding(entity: Pilot) { return !isDead(entity.vitals) && entity.world.tick < entity.defense.guard.until }

export function recovering(entity: Pilot) { return entity.world.tick < entity.defense.recovery.until }

export function knockedDown(entity: Pilot) { return entity.world.tick < downUntil(entity) }

export function knockdownAvailableAt(entity: Pilot) { return Math.max(entity.life.spawnProtectedUntil, entity.defense.recovery.resistUntil, (markOf(entity)?.at ?? -1) + 1) }

export function propulsionScale(entity: Pilot) { return knockedDown(entity) ? entity.movement.tuning.propulsionResistance
  : recovering(entity) ? launchTuning.steering : 1 }

export function receiveImpulse(entity: Pilot, push: Vec3, strong = false, self = false) {
  const state = entity.defense.recovery
  if (state.impulseTick !== entity.world.tick) {
    state.impulseTick = entity.world.tick
    state.impulseUsed = 0
  }
  const mass = entity.movement.tuning.mass
  const resisted = strong && entity.world.tick < state.resistUntil
  const resistance = strong && !self ? activeModifiers(entity)?.strongImpulseResistance ?? 1 : 1
  const magnitude = Math.min(launchTuning.maximumImpulse - state.impulseUsed,
    length(push) / mass * resistance * (resisted ? launchTuning.repeatedScale : 1))
  if (magnitude <= cut) return
  const accepted = strong && acceptLaunch(state, entity.world.tick, launchTuning.recovery / Math.sqrt(mass), launchTuning.resistance)
  if (accepted) state.canRebound = entity.role === 'pilot'
  state.impulseUsed += magnitude
  impulseMovement(entity.movement, scale(unit(push), magnitude))
  if (accepted && !self) {
    releaseGrapple(entity)
    entity.world.entities.remove(entity.id, dashMotion)
    cancelPlunge(entity.movement)
    cancelActionMotion(entity)
    entity.world.entities.remove(entity.id, landingImpact)
    const strike = entity.world.entities.get(entity.id, sweepingStrike)
    if (strike) strike.swing = undefined
    entity.world.entities.remove(entity.id, pendingLanding)
    entity.swordControl.meleeSince = 0
    entity.swordControl.swordSwing = undefined
    emitCombat(entity, { type: 'launch', point: chestPoint(entity.movement), target: entity.id, direction: unit(push) })
  }
}

import { launchTuning, pilotLaunch } from '../../content/combat/pilot'
import { dot, length, plus, scale, unit, vec } from '../movement/math'
import { impulseMovement } from '../movement/motor'
import { cancelPlunge } from '../movement/plunge'
import { cut } from '../physics/stage'
import { chestPoint } from './aim'
import { interruptSword, type Pilot } from './combatant'
import type { Impulse, ImpulseCause, SubmittedImpulse } from './components'
import { chargedShot, dashMotion, downUntil, markOf, pendingLanding, landingImpact } from './effects'
import { emitCombat } from './events'
import { releaseGrapple } from './grapple'
import { beginRecovery, clearPursuit, dashState, healthImpulseMultiplier } from './recovery'
import { activeModifiers, cancelActionMotion, sweepingStrike } from './operator-actions'
import { isDead } from './rules'
import { hardware } from '../../content/combat/modifications'
import { hardwareLevel } from './modifications'
import { sumImpulses } from './spatial'

export function guarding(entity: Pilot) { return !isDead(entity.vitals) && entity.world.tick < entity.defense.guard.until }

export function recovering(entity: Pilot) { return entity.world.tick < entity.defense.recovery.until }

export function knockedDown(entity: Pilot) { return entity.world.tick < downUntil(entity) }

export function knockdownAvailableAt(entity: Pilot) { return Math.max(entity.life.spawnProtectedUntil, entity.defense.recovery.resistUntil, (markOf(entity)?.at ?? -1) + 1) }

export function launchSteering(entity: Pilot) {
  return recovering(entity) ? (entity.role === 'pilot' && !knockedDown(entity) ? pilotLaunch : launchTuning).steering : 1
}

export function propulsionScale(entity: Pilot) {
  return knockedDown(entity) ? entity.movement.tuning.propulsionResistance : launchSteering(entity)
}

export function isHostileImpulse({ id, life, vitals, world: { policy, tick } }: Pilot, cause: ImpulseCause) {
  return cause.kind === 'actor' && cause.source !== id && !isDead(vitals) && life.spawnProtectedUntil <= tick
    && (policy.allowsInfluence?.(cause.source, id) ?? policy.allowsDamage(cause.source, id))
}

export function prepareCharacterImpulse(entity: Pilot, impulse: Impulse): SubmittedImpulse {
  if (!isHostileImpulse(entity, impulse.cause)) return impulse
  const multiplier = entity.role === 'pilot' ? healthImpulseMultiplier(entity.vitals)
    * (impulse.strong ? 1 - hardware.dampers.resistance * hardwareLevel(entity, 'dampers') : 1) : 1
  return { ...impulse, hostile: true, vector: multiplier === 1 ? impulse.vector : scale(impulse.vector, multiplier) }
}

export function receiveImpulses(entity: Pilot, contributions: readonly SubmittedImpulse[]) {
  const state = entity.defense.recovery
  const { tick } = entity.world
  if (state.impulseTick !== tick) {
    state.impulseTick = tick
    state.impulseUsed = 0
  }
  let strong = false
  let strongExternal = false
  let hostileLaunch = vec()
  for (const impulse of contributions) {
    if (!impulse.strong) continue
    strong = true
    strongExternal ||= impulse.cause.kind === 'environment' || impulse.cause.source !== entity.id
    if (impulse.hostile) hostileLaunch = plus(hostileLaunch, impulse.vector)
  }
  const push = sumImpulses(contributions)
  const mass = entity.movement.tuning.mass
  const resisted = strong && tick < state.resistUntil
  const resistance = strongExternal ? activeModifiers(entity)?.strongImpulseResistance ?? 1 : 1
  const magnitude = Math.min(launchTuning.maximumImpulse - state.impulseUsed,
    length(push) / mass * resistance * (resisted ? launchTuning.repeatedScale : 1))
  if (magnitude <= cut) return
  const direction = unit(push)
  // A pilot's resultant push must still carry a meaningful part of the hostile launch.
  const hostileMagnitude = entity.role === 'pilot' ? dot(hostileLaunch, direction) : length(hostileLaunch)
  const accepted = !isDead(entity.vitals) && hostileMagnitude / mass * resistance > cut
    && beginRecovery(state, tick, (entity.role === 'pilot' ? pilotLaunch : launchTuning).recovery / Math.sqrt(mass),
      launchTuning.resistance, entity.role === 'pilot' ? pilotLaunch.reboundWindow : 0)
  state.impulseUsed += magnitude
  impulseMovement(entity.movement, scale(direction, magnitude))
  if (accepted) {
    const dash = dashState(entity)
    if (dash) delete dash.commitment
    clearPursuit(entity)
    releaseGrapple(entity)
    entity.world.entities.remove(entity.id, dashMotion)
    entity.world.entities.remove(entity.id, chargedShot)
    delete entity.build.slipstreamUntil
    cancelPlunge(entity.movement)
    cancelActionMotion(entity)
    const landing = entity.world.entities.get(entity.id, landingImpact)
    if (landing && 'aftershock' in landing && landing.aftershock) {
      entity.world.entities.set(entity.id, landingImpact, { point: landing.point, aftershock: true })
    } else entity.world.entities.remove(entity.id, landingImpact)
    const strike = entity.world.entities.get(entity.id, sweepingStrike)
    if (strike) strike.swing = undefined
    entity.world.entities.remove(entity.id, pendingLanding)
    interruptSword(entity)
    emitCombat(entity, { type: 'launch', point: chestPoint(entity.movement), target: entity.id, direction })
  }
}

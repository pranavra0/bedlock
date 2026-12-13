import { launchTuning, parryTuning, pilotLaunch } from '../../content/combat/pilot'
import { dot, length, plus, scale, unit, vec } from '../movement/math'
import { impulseMovement } from '../movement/motor'
import { cancelPlunge } from '../movement/plunge'
import { cut } from '../physics/stage'
import { chestPoint } from './aim'
import { interruptSword, type Pilot } from './combatant'
import type { Impulse, ImpulseCause, SubmittedImpulse } from './components'
import { pendingLanding, landingImpact } from './effects'
import { emitCombat } from './events'
import { beginRecovery, dashState, healthImpulseMultiplier } from './recovery'
import { isDead, ticks } from './rules'
import { endHang } from './air-melee'
import { sumImpulses } from './spatial'
import { launchCapScale } from './patches'
import { percentImpulseScale } from './percent'

export function guarding(entity: Pilot) { return !isDead(entity.vitals) && entity.world.tick < entity.defense.guard.until }

/** Shots are only caught in the opening of the parry window. */
export function catchingShots(entity: Pilot) {
  return guarding(entity) && entity.world.tick < entity.defense.guard.until - ticks(parryTuning.active) + ticks(parryTuning.bullets)
}

export function recovering(entity: Pilot) { return entity.world.tick < entity.defense.recovery.until }

export function staggered(entity: Pilot) { return entity.world.tick < (entity.defense.staggerUntil ?? 0) }

export function launchSteering(entity: Pilot) {
  const launched = recovering(entity) ? pilotLaunch.steering : 1
  return staggered(entity) ? Math.min(launched, parryTuning.staggerSteering) : launched
}

export function isHostileImpulse({ id, life, vitals, world: { policy, tick } }: Pilot, cause: ImpulseCause) {
  return cause.kind === 'actor' && cause.source !== id && !isDead(vitals) && life.spawnProtectedUntil <= tick
    && (policy.allowsInfluence?.(cause.source, id) ?? policy.allowsDamage(cause.source, id))
}

export function prepareCharacterImpulse(entity: Pilot, impulse: Impulse): SubmittedImpulse {
  if (!isHostileImpulse(entity, impulse.cause)) return impulse
  const multiplier = healthImpulseMultiplier(entity.vitals) * percentImpulseScale(entity.world, entity.id)
  return { ...impulse, hostile: true, vector: multiplier === 1 ? impulse.vector : scale(impulse.vector, multiplier) }
}

export function receiveImpulses(entity: Pilot, contributions: readonly SubmittedImpulse[]) {
  if (entity.life.knockbackImmune) return
  const state = entity.defense.recovery
  const { tick } = entity.world
  if (state.impulseTick !== tick) {
    state.impulseTick = tick
    state.impulseUsed = 0
  }
  let strong = false
  let hostileLaunch = vec()
  for (const impulse of contributions) {
    if (!impulse.strong) continue
    strong = true
    if (impulse.hostile) hostileLaunch = plus(hostileLaunch, impulse.vector)
  }
  const push = sumImpulses(contributions)
  const mass = entity.movement.tuning.mass
  const resisted = strong && tick < state.resistUntil
  const limit = contributions.reduce((max, impulse) => Math.max(max, impulse.launchLimit ?? 0), launchTuning.maximumImpulse)
  const cap = limit * launchCapScale(entity, contributions) * percentImpulseScale(entity.world, entity.id)
  const magnitude = Math.min(cap - state.impulseUsed,
    length(push) / mass * (resisted ? launchTuning.repeatedScale : 1))
  if (magnitude <= cut) return
  const direction = unit(push)
  // A pilot's resultant push must still carry a meaningful part of the hostile launch.
  const hostileMagnitude = dot(hostileLaunch, direction)
  const accepted = !isDead(entity.vitals) && hostileMagnitude / mass > cut
    && beginRecovery(state, tick, pilotLaunch.recovery / Math.sqrt(mass),
      launchTuning.resistance, pilotLaunch.dashAfter)
  state.impulseUsed += magnitude
  impulseMovement(entity.movement, scale(direction, magnitude))
  if (entity.world.policy.pushed) {
    for (const impulse of contributions) {
      if (impulse.hostile && impulse.cause.kind === 'actor' && dot(impulse.vector, direction) > cut) {
        entity.world.policy.pushed(impulse.cause.source, entity.id, accepted && impulse.strong)
      }
    }
  }
  if (accepted) {
    const dash = dashState(entity)
    if (dash) delete dash.commitment
    cancelPlunge(entity.movement)
    entity.world.entities.remove(entity.id, landingImpact)
    entity.world.entities.remove(entity.id, pendingLanding)
    interruptSword(entity)
    endHang(entity)
    emitCombat(entity, { type: 'launch', point: chestPoint(entity.movement), target: entity.id, direction })
  }
}

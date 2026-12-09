import { parryTuning, pilotHang, pilotKnockdown, pilotLaunch, pilotSpike } from '../../content/combat/pilot'
import { length, scale } from '../movement/math'
import { chestPoint } from './aim'
import { interruptSword, type Pilot } from './combatant'
import { emitCombat } from './events'
import { isDead, ticks } from './rules'

/**
 * One air melee exchange. Hits refresh `until` at a shrinking duration, never past `start + cap`.
 * The record outlives the hang so the cap and rest hold across refreshes; landing clears it.
 */
export interface HangState { start: number; until: number; refreshes: number }

/** A spiked pilot that landed. A dash after `getUpAt` stands it early. */
export interface KnockdownState { until: number; getUpAt: number }

export function hanging(entity: Pilot) {
  const hang = entity.defense.hang
  return Boolean(hang && entity.world.tick < hang.until)
}

export function knockedDown(entity: Pilot) {
  const state = entity.defense.knockdown
  return Boolean(state && entity.world.tick < state.until)
}

export function canGetUp(entity: Pilot) {
  const state = entity.defense.knockdown
  return Boolean(state && entity.world.tick >= state.getUpAt)
}

export function spiked(entity: Pilot) { return entity.world.tick < (entity.defense.spikeUntil ?? 0) }

/** A parry that caught nothing leaves the pilot open once its window closes. */
export function exposed(entity: Pilot) {
  const { guard } = entity.defense
  const { tick } = entity.world
  return guard.until > 0 && guard.successTick !== guard.until && tick >= guard.until && tick < guard.until + ticks(parryTuning.open)
}

/** The launch tick from which a dash (the tech) redirects the flight. */
export function techOpensAt(entity: Pilot) {
  const { recovery } = entity.defense
  const duration = ticks(pilotLaunch.recovery)
  return recovery.until - duration + ticks(pilotLaunch.recovery * pilotLaunch.dashAfter)
}

/** A light from this attacker on this target lands as a launch: the parry punish, or any hit on an open pilot. */
export function punishes(attacker: Pilot, target: Pilot) {
  if (target.role !== 'pilot') return false
  const punish = attacker.defense.punish
  return exposed(target) || Boolean(punish && punish.target === target.id && attacker.world.tick < punish.until)
}

/** Starts or refreshes the pilot's hang. False when it is grounded or this exchange's cap is spent. */
export function enterHang(entity: Pilot) {
  if (entity.role !== 'pilot' || entity.movement.grounded || isDead(entity.vitals)) return false
  const { tick } = entity.world
  const cap = ticks(pilotHang.cap)
  let hang = entity.defense.hang
  if (hang && tick >= hang.start + cap + ticks(pilotHang.rest)) hang = undefined
  if (hang && tick >= hang.start + cap) return false
  const refreshes = hang ? hang.refreshes + 1 : 0
  const start = hang?.start ?? tick
  const duration = Math.max(1, ticks(pilotHang.duration * pilotHang.refreshScale ** refreshes))
  entity.defense.hang = { start, until: Math.min(start + cap, tick + duration), refreshes }
  const rocket = entity.movement.rocket
  rocket.fuel = Math.min(entity.movement.tuning.rocket.capacity, rocket.fuel + entity.movement.tuning.rocket.capacity * pilotHang.fuel)
  if (!hang) emitCombat(entity, { type: 'telegraph', from: entity.movement.position, source: entity.id, attack: 'hang' })
  return true
}

/** A launch or a dash ends the hang. The exchange record stays, so its cap still holds. */
export function endHang(entity: Pilot) {
  const hang = entity.defense.hang
  if (hang && entity.world.tick < hang.until) hang.until = entity.world.tick
}

export function spike(target: Pilot) {
  target.defense.spikeUntil = target.world.tick + ticks(pilotSpike.reaction)
  emitCombat(target, { type: 'telegraph', from: target.movement.position, source: target.id, attack: 'spike' })
}

/** A dash: ends the hang, techs a spike and stands a knocked-down pilot. */
export function dashOutOfReactions(entity: Pilot) {
  endHang(entity)
  delete entity.defense.spikeUntil
  if (entity.defense.knockdown) delete entity.defense.knockdown
}

/**
 * The hang's motor adapter. Damps velocity toward a slow drift and returns the gravity scale for this tick.
 * Steering, thrust and dash still apply on top.
 */
export function hangMotion(entity: Pilot) {
  if (!hanging(entity)) return 1
  const m = entity.movement
  const speed = length(m.velocity)
  if (speed > pilotHang.drift) {
    m.velocity = scale(m.velocity, (pilotHang.drift + (speed - pilotHang.drift) * (1 - pilotHang.damping)) / speed)
  }
  return pilotHang.gravity
}

/** Readable moments: the tech opening on a launched pilot and a parry that caught nothing. */
export function airMeleeCues(entity: Pilot) {
  if (entity.role !== 'pilot' || isDead(entity.vitals)) return
  const { tick } = entity.world
  const { guard, recovery } = entity.defense
  if (tick < recovery.until && tick === techOpensAt(entity)) {
    emitCombat(entity, { type: 'telegraph', from: entity.movement.position, source: entity.id, attack: 'tech' })
  }
  if (guard.until > 0 && tick === guard.until && guard.successTick !== guard.until) {
    emitCombat(entity, { type: 'telegraph', from: entity.movement.position, source: entity.id, attack: 'open' })
  }
}

/** After movement: landing ends the exchange, and a spiked pilot that lands is knocked down. */
export function settleAirReactions(entity: Pilot) {
  const { defense, movement, world } = entity
  if (defense.knockdown && world.tick >= defense.knockdown.until) delete defense.knockdown
  if (!movement.grounded) return
  if (defense.hang) delete defense.hang
  if (defense.spikeUntil === undefined) return
  const landedSpiked = world.tick < defense.spikeUntil
  delete defense.spikeUntil
  if (!landedSpiked || isDead(entity.vitals)) return
  interruptSword(entity)
  defense.knockdown = { until: world.tick + ticks(pilotKnockdown.duration), getUpAt: world.tick + ticks(pilotKnockdown.getUp) }
  emitCombat(entity, { type: 'telegraph', from: chestPoint(movement), source: entity.id, attack: 'knockdown' })
}

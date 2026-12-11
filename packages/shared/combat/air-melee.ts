import { airCombatFuel, parryTuning, pilotHang, pilotKnockdown, pilotLaunch, pilotSpike } from '../../content/combat/pilot'
import type { BladeReactionTuning } from '../../content/match/prism'
import { component, type Entity } from '../ecs/world'
import { flat, length, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { chestPoint, directionOf } from './aim'
import { motion } from './components'
import { interruptSword, type Pilot } from './combatant'
import { emitCombat } from './events'
import { isDead, ticks } from './rules'
import { impulseBody } from './spatial'

/** One air melee exchange. Hits refresh the hang up to its cap; landing clears the exchange. */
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
  return guard.until > 0 && guard.successTick !== guard.until && !guard.caught && tick >= guard.until && tick < guard.until + ticks(parryTuning.open)
}

/** The launch tick from which a dash (the tech) redirects the flight. */
export function techOpensAt(entity: Pilot) {
  const { recovery } = entity.defense
  const duration = pilotLaunch.recovery / Math.sqrt(entity.movement.tuning.mass)
  return recovery.dashAt ?? recovery.until - ticks(duration) + ticks(duration * pilotLaunch.dashAfter)
}

/** A light from this attacker on this target lands as a launch: the parry punish, or any hit on an open pilot. */
export function punishes(attacker: Pilot, target: Pilot) {
  if (target.role !== 'pilot') return false
  const punish = attacker.defense.punish
  return exposed(target) || Boolean(punish && punish.target === target.id && attacker.world.tick < punish.until)
}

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
  const m = entity.movement
  m.velocity = { ...m.velocity, y: Math.max(m.velocity.y, pilotHang.lift) }
  if (!entity.world.prediction) {
    const rocket = entity.movement.rocket
    rocket.fuel = Math.min(entity.movement.tuning.rocket.capacity,
      rocket.fuel + entity.movement.tuning.rocket.capacity * pilotHang.fuel)
  }
  if (!hang) emitCombat(entity, { type: 'telegraph', from: m.position, source: entity.id, attack: 'hang' })
  return true
}

/** Landing clears the exchange. A launch or dash ends only the current reaction. */
export function endHang(entity: Pilot) {
  if (hanging(entity)) entity.defense.hang!.until = entity.world.tick
}

export function rewardAirCombat(entity: Pilot) {
  const { world, defense, movement, baseline } = entity
  if (world.prediction || entity.role !== 'pilot' || movement.grounded || isDead(entity.vitals)
    || world.tick < (defense.airFuelAt ?? 0) || movement.rocket.fuel >= movement.tuning.rocket.capacity) return
  movement.rocket.fuel = Math.min(movement.tuning.rocket.capacity,
    movement.rocket.fuel + baseline.movement.rocket.capacity * airCombatFuel.fraction)
  defense.airFuelAt = world.tick + ticks(airCombatFuel.interval)
}

export function spike(target: Pilot) {
  target.defense.spikeUntil = target.world.tick + ticks(pilotSpike.reaction)
  emitCombat(target, { type: 'telegraph', from: target.movement.position, source: target.id, attack: 'spike' })
}

/** A dash: ends the hang, techs a spike and stands a knocked-down pilot. */
export function dashOutOfReactions(entity: Pilot) {
  endHang(entity)
  entity.defense.recovery.until = Math.min(entity.defense.recovery.until, entity.world.tick)
  delete entity.defense.spikeUntil
  if (entity.defense.knockdown) delete entity.defense.knockdown
}

/** Brake horizontal speed toward a slow drift and settle vertical speed while controls stay live. */
export function hangMotion(entity: Pilot) {
  if (!hanging(entity)) return 1
  const m = entity.movement
  const { x, z } = m.velocity
  const speed = Math.hypot(x, z)
  const keep = speed > pilotHang.drift
    ? (pilotHang.drift + (speed - pilotHang.drift) * (1 - pilotHang.damping)) / speed
    : 1
  m.velocity = vec(x * keep, m.velocity.y * (1 - pilotHang.settle), z * keep)
  return pilotHang.gravity
}

/** Readable moments: the tech opening on a launched pilot and a parry that caught nothing. */
export function airMeleeCues(entity: Pilot) {
  if (entity.role !== 'pilot' || isDead(entity.vitals)) return
  const { tick } = entity.world
  const { guard, recovery } = entity.defense
  const launchTech = tick === techOpensAt(entity) && tick < recovery.until
  const parryTech = !entity.movement.grounded && tick === entity.defense.staggerUntil
    && (tick >= recovery.until || tick >= techOpensAt(entity))
  if (launchTech && tick >= (entity.defense.staggerUntil ?? 0) || parryTech) {
    emitCombat(entity, { type: 'telegraph', from: entity.movement.position, source: entity.id, attack: 'tech' })
  }
  if (guard.until > 0 && tick === guard.until && guard.successTick !== guard.until && !guard.caught) {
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

/**
 * A body with authored blade reactions: lights hold it in the air for the combo,
 * a heavy launches it along the aim, and a heavy aimed down spikes it into the ground, where it lies pinned.
 * The body's motion controller reads the state through `bladeHold`.
 */
export interface BladeReactions {
  tuning: BladeReactionTuning
  hang?: { start: number; until: number }
  carryUntil?: number
  spikeUntil?: number
  downUntil?: number
}
export const bladeReactions = component<BladeReactions>('blade reactions')

export type BladeHold = 'free' | 'hang' | 'carry' | 'spiked' | 'down'

export function bladeHold(state: BladeReactions, tick: number): BladeHold {
  if (state.downUntil !== undefined && tick < state.downUntil) return 'down'
  if (state.spikeUntil !== undefined && tick < state.spikeUntil) return 'spiked'
  if (state.hang && tick < state.hang.until) return 'hang'
  if (state.carryUntil !== undefined && tick < state.carryUntil) return 'carry'
  return 'free'
}

/** A spiked body met the ground: it lies pinned until `down.duration` passes or a heavy pops it up. */
export function landSpiked(state: BladeReactions, tick: number) {
  delete state.spikeUntil
  delete state.hang
  state.downUntil = tick + ticks(state.tuning.down.duration)
}

/** The blade struck a reacting body. */
export function strikeReactingBody(attacker: Pilot, id: Entity, state: BladeReactions, heavy: boolean, direction: Vec3) {
  const { world } = attacker
  const { tick } = world
  const { tuning } = state
  const speed = world.entities.get(id, motion)
  const cause = { kind: 'actor' as const, source: attacker.id }
  const hold = bladeHold(state, tick)
  const aim = attacker.swordControl.swordSwing?.launch ?? directionOf(attacker.look.aim.yaw, attacker.look.aim.pitch)
  const drive = (vector: Vec3) => {
    if (speed) speed.velocity = vec()
    impulseBody(world, id, { vector, strong: true, cause })
  }
  if (hold === 'down') {
    // Pinned to the ground: a light only chips it, a heavy pops it back into the air.
    if (!heavy) return
    delete state.downUntil
    state.carryUntil = tick + ticks(tuning.launch.carry)
    drive(scale(unit(plus(flat(aim), vec(0, 2.2))), tuning.down.popup))
    endHang(attacker)
    return
  }
  if (heavy) {
    delete state.hang
    const launch = unit(aim)
    if (launch.y < -Math.sin(pilotSpike.pitch)) {
      state.spikeUntil = tick + ticks(tuning.spike.reaction)
      drive(scale(launch, tuning.spike.push))
    } else {
      state.carryUntil = tick + ticks(tuning.launch.carry)
      drive(scale(launch, tuning.launch.push))
    }
    endHang(attacker)
    return
  }
  // A light holds it for the combo, refreshed per hit up to the cap; after the cap it slips free for `rest`.
  const { hang } = tuning
  let current = state.hang
  if (current && tick >= current.start + ticks(hang.cap + hang.rest)) current = undefined
  if (current && tick >= current.start + ticks(hang.cap)) {
    impulseBody(world, id, { vector: scale(direction, tuning.lightPush * 2), strong: false, cause })
    return
  }
  const start = current?.start ?? tick
  state.hang = { start, until: Math.min(start + ticks(hang.cap), tick + ticks(hang.duration)) }
  delete state.spikeUntil
  delete state.carryUntil
  if (speed) speed.velocity = scale(speed.velocity, 0.2)
  impulseBody(world, id, { vector: scale(direction, tuning.lightPush), strong: false, cause })
  enterHang(attacker)
}

/** The hang's motion for a held body: speed above `drift` bleeds off each tick. */
export function dampHeldBody(state: BladeReactions, velocity: Vec3) {
  const { drift, damping } = state.tuning.hang
  const speed = length(velocity)
  if (speed <= drift) return velocity
  return scale(velocity, (drift + (speed - drift) * (1 - damping)) / speed)
}

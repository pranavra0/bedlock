import { heavyCharge, whiffCarry } from '../../content/combat/pilot'
import type { HoverHoldTuning } from '../../content/rigs/pilot'
import type { MovementInput } from '../movement/locomotion'
import { swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { length, plus, scale, type Vec3 } from '../movement/math'
import type { Pilot } from './combatant'
import { rigTuning } from './rig'
import { clamp, ticks } from './rules'

/**
 * Air duel fixes. All state lives in `Defense`, so snapshots and replay carry it.
 *
 * - Heavy charge: an airborne heavy stops the pilot while it charges and throws the held speed along the strike on release.
 * - Stored speed: the heavy charge, a successful parry or an Anchor's hover holds speed for a moment. The next heavy, lunge or dash spends it.
 * - Whiff carry: a heavy or lunge that misses keeps its speed and turns sharper, so the pass becomes a second approach.
 */
export interface StoredSpeed { speed: number; until: number }

export function storedSpeed(entity: Pilot) {
  const stored = entity.defense.stored
  return stored && entity.world.tick < stored.until ? stored.speed : 0
}

/** Holds `speed` for the next heavy, lunge or dash. A larger hold replaces a smaller one; with `extend`, a smaller one keeps it alive. */
export function holdSpeed(entity: Pilot, speed: number, seconds: number, extend = false) {
  const until = entity.world.tick + ticks(seconds)
  const held = storedSpeed(entity)
  if (speed > held) entity.defense.stored = { speed, until }
  else if (extend && held > 0) entity.defense.stored!.until = Math.max(entity.defense.stored!.until, until)
}

/**
 * The hover's motor adapter, before the motor runs: a rig with `hoverHold` keeps the speed the hover is about to kill.
 * Only a faster entry replaces the hold, so hovering on does not keep it alive.
 */
export function holdHoverSpeed(entity: Pilot, hold: HoverHoldTuning | undefined, movement: MovementInput) {
  const m = entity.movement
  if (!hold || !movement.boost || length(movement.wish) > 0 || m.grounded || !m.tuning.rocket.hover) return
  const speed = length(m.velocity) * hold.store
  if (length(m.velocity) < hold.minimumSpeed || speed <= storedSpeed(entity)) return
  entity.defense.stored = { speed, until: entity.world.tick + ticks(hold.seconds) }
}

/** Takes the held speed, or zero. */
export function spendStored(entity: Pilot) {
  const speed = storedSpeed(entity)
  delete entity.defense.stored
  return speed
}

/** The `swordMomentum` bonus fraction for an approach speed. */
export function momentumFraction(approach: number) {
  const { minimumSpeed, fullBonusSpeed } = swordMomentum
  return clamp((approach - minimumSpeed) / (fullBonusSpeed - minimumSpeed), 0, 1)
}

/** The heavy's preparation is showing and the strike hasn't started. */
export function chargingHeavy(entity: Pilot) {
  const { meleeSince } = entity.swordControl
  return meleeSince > 0 && entity.world.tick - meleeSince >= ticks(swordTuning.heavyCue)
}

/** Called when an airborne heavy shows its preparation: stop hard and hold the speed until the release. */
export function beginHeavyCharge(entity: Pilot) {
  const m = entity.movement
  if (m.grounded) return
  const release = entity.swordControl.meleeSince + ticks(swordTuning.heavyWindup)
  // A rig with a hover hold keeps that hold alive until the release, so a heavy out of a hover carries it.
  holdSpeed(entity, length(m.velocity) >= heavyCharge.minimumSpeed ? length(m.velocity) * heavyCharge.store : 0,
    (release - entity.world.tick) / ticks(1) + heavyCharge.slack, Boolean(entity.role === 'pilot' && rigTuning(entity)?.hoverHold))
  m.velocity = scale(m.velocity, heavyCharge.keep)
}

/** The charge's motor adapter: an airborne charging pilot hangs in place. Returns the gravity scale. */
export function chargeMotion(entity: Pilot) {
  const m = entity.movement
  if (m.grounded || !chargingHeavy(entity)) return 1
  m.velocity = scale(m.velocity, 1 - heavyCharge.damping)
  return 0
}

/** At the heavy's first active tick: the held speed throws the pilot along the strike. Returns the speed spent. */
export function releaseHeavyCharge(entity: Pilot, direction: Vec3) {
  const spent = spendStored(entity)
  if (spent > 0) entity.movement.velocity = plus(entity.movement.velocity, scale(direction, spent))
  return spent
}

export function startWhiffCarry(entity: Pilot) {
  entity.defense.carryUntil = entity.world.tick + ticks(whiffCarry.duration)
}

export function whiffCarrying(entity: Pilot) { return entity.world.tick < (entity.defense.carryUntil ?? 0) }

/** Air turn-rate scale for the motor. */
export function airTurnScale(entity: Pilot) { return whiffCarrying(entity) ? whiffCarry.turnScale : 1 }

import { heavyCharge, whiffCarry } from '../../content/combat/pilot'
import { swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { length, plus, scale, type Vec3 } from '../movement/math'
import type { Pilot } from './combatant'
import { clamp, ticks } from './rules'

/**
 * Air duel fixes. All state lives in `Defense`, so snapshots and replay carry it.
 *
 * - Heavy charge: an airborne heavy stops the pilot while it charges and throws the held speed along the strike on release.
 * - Stored speed: the heavy charge or a successful parry holds speed for a moment. The next heavy, lunge or dash spends it.
 * - Whiff carry: a heavy or lunge that misses keeps its speed and turns sharper, so the pass becomes a second approach.
 */
export interface StoredSpeed { speed: number; until: number }

export function storedSpeed(entity: Pilot) {
  const stored = entity.defense.stored
  return stored && entity.world.tick < stored.until ? stored.speed : 0
}

/** Holds `speed` for the next heavy, lunge or dash. A larger hold replaces a smaller one. */
export function holdSpeed(entity: Pilot, speed: number, seconds: number) {
  if (speed <= storedSpeed(entity)) return
  entity.defense.stored = { speed, until: entity.world.tick + ticks(seconds) }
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
  if (length(m.velocity) >= heavyCharge.minimumSpeed) holdSpeed(entity, length(m.velocity) * heavyCharge.store,
    (release - entity.world.tick) / ticks(1) + heavyCharge.slack)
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

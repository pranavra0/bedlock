import { heavyCharge, whiffCarry } from '../../content/combat/pilot'
import type { HoverHoldTuning } from '../../content/rigs/pilot'
import { swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { dot, plus, scale, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { Pilot } from './combatant'
import { rigTuning } from './rig'
import { clamp, ticks } from './rules'

export interface StoredSpeed { speed: number; until: number; hover?: true }

export function storedSpeed(entity: Pilot) {
  const stored = entity.defense.stored
  return stored && entity.world.tick < stored.until ? stored.speed : 0
}

/** Holds speed for the next heavy, lunge or dash. A larger hold replaces a smaller one. */
export function holdSpeed(entity: Pilot, speed: number, seconds: number, hover?: true) {
  const until = entity.world.tick + ticks(seconds)
  const held = storedSpeed(entity)
  if (speed > held) entity.defense.stored = { speed, until, ...(hover && { hover }) }
}

/** Track the speed the powered brake actually removed in this hover. */
export function holdHoverSpeed(entity: Pilot, hold: HoverHoldTuning, entry: number, loss: number) {
  const { defense, world: { tick } } = entity
  const previous = defense.hoverBrake
  const continuing = previous?.tick === tick - 1
  if (loss <= 0 || !continuing && entry < hold.minimumSpeed) return
  const speed = (continuing ? previous.speed : 0) + loss * hold.store
  defense.hoverBrake = { tick, speed }
  holdSpeed(entity, speed, hold.seconds, true)
}

/** Takes the held speed, or zero. */
export function spendStored(entity: Pilot) {
  const speed = storedSpeed(entity)
  delete entity.defense.stored
  delete entity.defense.hoverBrake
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

export interface AirCharge { speed: number; focus: number }

/** Trim planar speed on the tell. Its velocity loss is the first part of the release. */
export function beginHeavyCharge(entity: Pilot) {
  const m = entity.movement
  if (m.grounded) return
  if (rigTuning(entity)?.hoverHold) {
    extendHeavyHold(entity, entity.swordControl.meleeSince + ticks(swordTuning.heavyWindup))
  }
  const { x, y, z } = m.velocity
  entity.swordControl.airCharge = { speed: Math.hypot(x, z) * (1 - heavyCharge.keep), focus: 0 }
  m.velocity = { x: x * heavyCharge.keep, y, z: z * heavyCharge.keep }
}

/** Holding through the tell tightens the brake. Letting go resumes the existing flight arc. */
export function chargeMotion(entity: Pilot, holding: boolean) {
  const { movement, swordControl } = entity
  const charge = swordControl.airCharge
  if (!charge || !holding || movement.grounded) return 1
  const span = ticks(swordTuning.heavyWindup) - ticks(swordTuning.heavyCue)
  const focus = Math.min(1, charge.focus + 1 / span)
  const { x, y, z } = movement.velocity
  const speed = Math.hypot(x, z)
  const loss = Math.min(speed, (heavyCharge.brake + (heavyCharge.fullBrake - heavyCharge.brake) * focus) * TICK)
  const keep = speed > 0 ? (speed - loss) / speed : 1
  movement.velocity = { x: x * keep, y: y * (1 - focus * heavyCharge.settle), z: z * keep }
  charge.speed = Math.min(heavyCharge.maximumRelease, charge.speed + loss)
  charge.focus = focus
  return 1 - focus * (1 - heavyCharge.gravity)
}

/** A focused charge also gives a short leap from a slow entry. */
export function airChargeSpeed(charge: AirCharge | undefined) {
  return charge ? Math.min(heavyCharge.maximumRelease, Math.max(charge.speed, heavyCharge.minimumRelease * charge.focus)) : 0
}

export function extendHeavyHold(entity: Pilot, release: number) {
  const stored = entity.defense.stored
  if (stored?.hover && entity.world.tick < stored.until) stored.until = Math.max(stored.until, release + ticks(heavyCharge.slack))
}

/** Held speed can top up the strike's forward component. Existing carry counts toward it. */
export function releaseHeavyCharge(entity: Pilot, direction: Vec3, charge: AirCharge | undefined) {
  const spent = Math.max(spendStored(entity), airChargeSpeed(charge))
  const m = entity.movement
  if (spent > 0) m.velocity = plus(m.velocity, scale(direction, Math.max(0, spent - Math.max(0, dot(m.velocity, direction)))))
  return spent
}

export function startWhiffCarry(entity: Pilot) {
  entity.defense.carryUntil = entity.world.tick + ticks(whiffCarry.duration)
}

export function whiffCarrying(entity: Pilot) { return entity.world.tick < (entity.defense.carryUntil ?? 0) }

/** Air turn-rate scale for the motor. */
export function airTurnScale(entity: Pilot) { return whiffCarrying(entity) ? whiffCarry.turnScale : 1 }

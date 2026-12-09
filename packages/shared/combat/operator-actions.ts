import { titanGrip, titanPounce, titanRoar, titanSmash } from '../../content/mechs/titan'
import { component, type Component, type Entity } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import { clamp, ticks, type Damage } from './rules'
import type { Pilot } from './combatant'

export interface ActiveStrike {
  actionId: number
  start: number
  direction: Vec3
  struck: string[]
}

export interface PounceFlight {
  actionId: number
  start: number
  target: Vec3
  struck: string[]
}

/** Smash: a wide sweeping strike. */
export const sweepingStrike = component<{ readonly profile: typeof titanSmash; readyAt: number; swing?: ActiveStrike }>('sweeping strike')

/** Pounce: an aimed leap with recharging charges. `holdSince` is the tick the aim started. */
export const aimedPounce = component<{
  readonly profile: typeof titanPounce
  charges: number
  rechargeAt: number
  holdSince?: number
  flight?: PounceFlight
  /** The tick of the last landing and the horizontal speed carried into it, for the rebound. */
  landedAt: number
  landingSpeed: number
}>('aimed pounce')

/** The holder's side of a grab: what it holds and how much rescue damage it has taken. */
export const grip = component<{ readonly profile: typeof titanGrip; target: Entity; start: number; until: number; rescue: number }>('grip')
/** The held side of a grab. A held body is carried at the holder's hands and can't act. */
export const held = component<{ holder: Entity }>('held')
/** A thrown body bounces off terrain and bowls over whatever it meets. Hits are credited to the thrower. */
export const thrown = component<{ readonly profile: typeof titanGrip; thrower: Entity; until: number; struck: Entity[]; actionId: number; last: Vec3 }>('thrown')

/** Roar: a meter filled by damage taken. `roarAt` is the tick the pulse goes off, and the surge lasts until `until`. */
export const damageEnergy = component<{
  readonly profile: { damageFraction: number; windup: number; radius: number; jetLock: number; downward: number;
    duration: number; acceleration: number; outgoingImpulse: number; strongImpulseResistance: number; mobilityProgress: number }
  value: number; until: number; roarAt?: number
}>('damage energy')

/** The selected pilot grows into the Titan in place: rooted and protected until `until`. */
export const transformation = component<{ start: number; until: number }>('titan transformation')

export function transforming({ world, id }: Pilot) {
  const growth = world.entities.get(id, transformation)
  return growth && world.tick < growth.until ? growth : undefined
}

export function installTitanActions(entity: Pilot, _tick = entity.world.tick) {
  const { world: { entities }, id } = entity
  entities.set(id, sweepingStrike, { profile: titanSmash, readyAt: 0 })
  entities.set(id, aimedPounce, { profile: titanPounce, charges: titanPounce.charges, rechargeAt: 0, landedAt: -Infinity, landingSpeed: 0 })
  entities.set(id, damageEnergy, { profile: titanRoar, value: 0, until: 0 })
}

export function actionState({ world: { entities }, id }: Pilot) {
  const strike = entities.get(id, sweepingStrike)
  const pounce = entities.get(id, aimedPounce)
  const hold = entities.get(id, grip)
  const carried = entities.get(id, held)
  const flung = entities.get(id, thrown)
  const energy = entities.get(id, damageEnergy)
  const growth = entities.get(id, transformation)
  if (strike || pounce || hold || carried || flung || energy || growth) {
    return { strike, pounce, grip: hold, held: carried, thrown: flung, energy, growth }
  }
  return undefined
}

export function restoreActions({ world: { entities }, id }: Pilot, state?: ReturnType<typeof actionState>) {
  restore(sweepingStrike, state?.strike)
  restore(aimedPounce, state?.pounce)
  restore(grip, state?.grip)
  restore(held, state?.held)
  restore(thrown, state?.thrown)
  restore(damageEnergy, state?.energy)
  restore(transformation, state?.growth)

  function restore<T>(key: Component<T>, value: T | undefined) {
    if (value) entities.set(id, key, value)
    else entities.remove(id, key)
  }
}

/** An accepted launch cancels a pounce in flight. */
export function cancelActionMotion({ world: { entities }, id }: Pilot) {
  const pounce = entities.get(id, aimedPounce)
  if (pounce) pounce.flight = pounce.holdSince = undefined
}

/** The surge after a Roar. */
export function activeModifiers({ world, id }: Pilot) {
  const energy = world.entities.get(id, damageEnergy)
  return energy && world.tick < energy.until && world.tick >= (energy.roarAt ?? 0) ? energy.profile : undefined
}

export function gainDamageEnergy({ entities, tick, prediction }: Pilot['world'], damage: Damage, actual: number, maxHealth: number) {
  if (prediction || damage.delivery === 'environment' || damage.source === damage.target) return
  const meter = entities.get(damage.target, damageEnergy)
  if (meter && tick >= meter.until) meter.value = clamp(meter.value + 100 * actual / (meter.profile.damageFraction * maxHealth), 0, 100)
}

/** Ticks left on the next pounce charge. */
export function pounceRecharge(state: { charges: number; rechargeAt: number; profile: typeof titanPounce }, tick: number) {
  return state.charges >= state.profile.charges ? 0 : Math.max(0, state.rechargeAt - tick)
}

export const pounceHoldTicks = (profile: typeof titanPounce) => ticks(profile.fullHold)

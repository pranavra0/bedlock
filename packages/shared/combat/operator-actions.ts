import { titanCharge, titanLeap, titanOverdrive, titanSlam, titanStrike } from '../../content/mechs/titan'
import type { ExplosionDefinition } from '../../content/weapons/projectiles'
import { component, type Component } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import { clamp, ticks, type Damage } from './rules'
import type { Pilot } from './combatant'

interface StrikeProfile {
  damage: number
  reach: number
  halfAngle: number
  sweepRadius: number
  windup: number
  active: number
  interval: number
  lunge: number
  impulse: number
  parryLock: number
  empowered?: { interval: number; damage: number; blast: ExplosionDefinition }
}

export interface ActiveStrike {
  actionId: number
  start: number
  direction: Vec3
  struck: string[]
  splashed: string[]
  empowered: boolean
  blasted?: boolean
}

export interface ActiveCharge {
  actionId: number
  start: number
  direction?: Vec3
  until: number
  struck: string[]
}

export const sweepingStrike = component<{
  readonly profile: StrikeProfile; readyAt: number; empoweredAt: number; swing?: ActiveStrike
}>('sweeping strike')
export const directionalCharge = component<{
  readonly profile: typeof titanCharge; cooldown: number; active?: ActiveCharge
}>('directional charge')
export const landingAttack = component<{
  readonly profile: typeof titanSlam; cooldown: number; started?: number
}>('landing attack')
export const extraJump = component<{ profile: typeof titanLeap; remaining: number }>('extra jump')
export const damageEnergy = component<{
  readonly profile: { damageFraction: number; duration: number; acceleration: number; outgoingImpulse: number;
    strongImpulseResistance: number; mobilityProgress: number; blast: ExplosionDefinition }
  value: number; until: number
}>('damage energy')

export function installTitanActions(entity: Pilot, tick = entity.world.tick) {
  const { world: { entities }, id } = entity
  entities.set(id, sweepingStrike, { profile: titanStrike, readyAt: 0, empoweredAt: tick + ticks(titanStrike.empowered.interval) })
  entities.set(id, directionalCharge, { profile: titanCharge, cooldown: 0 })
  entities.set(id, landingAttack, { profile: titanSlam, cooldown: 0 })
  entities.set(id, extraJump, { profile: titanLeap, remaining: titanLeap.count })
  entities.set(id, damageEnergy, { profile: titanOverdrive, value: 0, until: 0 })
}

export function actionState({ world: { entities }, id }: Pilot) {
  const leap = entities.get(id, extraJump)
  const strike = entities.get(id, sweepingStrike)
  const charge = entities.get(id, directionalCharge)
  const slam = entities.get(id, landingAttack)
  const energy = entities.get(id, damageEnergy)
  if (leap || strike || charge || slam || energy) return { leap, strike, charge, slam, energy }
  return undefined
}

export function restoreActions({ world: { entities }, id }: Pilot, state?: ReturnType<typeof actionState>) {
  restore(extraJump, state?.leap)
  restore(sweepingStrike, state?.strike)
  restore(directionalCharge, state?.charge)
  restore(landingAttack, state?.slam)
  restore(damageEnergy, state?.energy)

  function restore<T>(key: Component<T>, value: T | undefined) {
    if (value) entities.set(id, key, value)
    else entities.remove(id, key)
  }
}

export function cancelActionMotion({ world: { entities }, id }: Pilot) {
  const charge = entities.get(id, directionalCharge)
  const slam = entities.get(id, landingAttack)
  if (charge) charge.active = undefined
  if (slam) slam.started = undefined
}

export function activeModifiers({ world, id }: Pilot) {
  const energy = world.entities.get(id, damageEnergy)
  return energy && world.tick < energy.until ? energy.profile : undefined
}

export function gainDamageEnergy({ entities, tick, prediction }: Pilot['world'], damage: Damage, actual: number, maxHealth: number) {
  if (prediction || damage.delivery === 'environment' || damage.source === damage.target) return
  const meter = entities.get(damage.target, damageEnergy)
  if (meter && tick >= meter.until) meter.value = clamp(meter.value + 100 * actual / (meter.profile.damageFraction * maxHealth), 0, 100)
}

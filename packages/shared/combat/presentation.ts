import { swordTuning, type PilotWeapon } from '../../content/weapons/pilot'
import type { Vec3 } from '../movement/math'
import type { BouncePad, Grapple, MeteorLanding, GravityField, KnockdownMark, MirrorBarrier, RailCharge } from './abilities'
import type { AimInput } from './aim'
import { mirrorBarrier } from './casting'
import type { Pilot } from './combatant'
import { activeSlot } from './pilot'
import { isDead, ticks } from './rules'
import { guarding, recovering, knockedDown, knockdownAvailableAt } from './motion'
import { chargingMelee, reloadRemaining } from './weapons'
import { projectileGroups, type AbilityProjectile, type ProjectileFlight } from './projectiles'

export interface PilotViewState {
  id: string
  position: Vec3
  velocity: Vec3
  height: number
  grounded: boolean
  sliding?: boolean
  aim: AimInput
  meleeWindup?: { from: number; heavy: boolean }
  reloading: boolean
  boost: Vec3
  plunging: boolean
  health: number
  maxHealth: number
  revision: number
  role: 'pilot' | 'mech'
  weapon: PilotWeapon
  rockets: readonly ProjectileFlight[]
  abilities?: readonly Omit<AbilityProjectile, 'struck'>[]
  mechRockets?: readonly ProjectileFlight[]
  gravity?: GravityField
  pad?: BouncePad
  rail?: RailCharge
  grapple?: Grapple
  mirror?: MirrorBarrier
  guarding?: boolean
  recovering?: boolean
  mark?: KnockdownMark
  landing?: MeteorLanding
  knockedDown?: boolean
  knockdownAvailableAt?: number
  warps?: number
}

export function pilotView(arena: Pilot): PilotViewState {
  const { launcher, ability, mech } = projectileGroups(arena)
  const swing = arena.state.swordSwing
  const meleeWindup = isDead(arena.vitals) || arena.role !== 'pilot' ? undefined
    : chargingMelee(arena) ? { from: arena.state.meleeSince, heavy: true }
      : swing && arena.world.tick < swing.start ? { from: swing.start - ticks(swordTuning.lightWindup), heavy: false }
        : undefined
  return {
    id: arena.id, position: arena.movement.position, velocity: arena.movement.velocity,
    height: arena.movement.height, grounded: arena.movement.grounded,
    ...(arena.movement.sliding && { sliding: true }),
    aim: arena.state.aim, meleeWindup, reloading: reloadRemaining(arena) > 0,
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.state.revision,
    weapon: activeSlot(arena.state.arsenal).weapon, role: arena.role,
    rockets: launcher.map(rocket => ({ ...rocket })),
    abilities: ability.map(({ struck: _struck, ...projectile }) => projectile),
    mechRockets: mech.map(({ id, position, direction, distance, owner }) => ({ id, position, direction, distance, owner })),
    pad: arena.abilities.pad, gravity: arena.abilities.field, rail: isDead(arena.vitals) ? undefined : arena.abilities.rail,
    ...(arena.abilities.grapple && !isDead(arena.vitals) && { grapple: arena.abilities.grapple }),
    mirror: mirrorBarrier(arena), guarding: guarding(arena), recovering: recovering(arena), mark: arena.abilities.mark,
    landing: arena.abilities.landing, knockedDown: knockedDown(arena) && !isDead(arena.vitals), warps: arena.abilities.warps,
    knockdownAvailableAt: knockdownAvailableAt(arena),
  }
}

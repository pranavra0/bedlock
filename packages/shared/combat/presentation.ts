import { actionState } from './operator-actions'
import { landingOf } from './effects'
import type { EntitySnapshot } from './entity-snapshot'
import { swordTuning, type PilotWeapon } from '../../content/weapons/pilot'
import { dot, flat, length, scale, unit, vec, type Vec3 } from '../movement/math'
import { probeWall } from '../movement/locomotion'
import type { BouncePad, LandingPreview, GravityField } from './abilities'
import type { AimInput } from './aim'
import type { Pilot } from './combatant'
import { isDead, ticks } from './rules'
import { guarding, recovering, staggered } from './reaction'
import { activeWeapon, chargingMelee } from './weapons'
import { droneOf, type DronePhase } from './drone'
import type { Ability } from '../../content/abilities/pilot'
import { ownedSpatial, radialForce, redirectSurface } from './spatial'
import { projectileGroups, type AbilityProjectile, type ProjectileFlight } from './projectiles'

export interface PilotViewState {
  id: string
  position: Vec3
  velocity: Vec3
  height: number
  grounded: boolean
  sliding?: boolean
  /** A wall a jump could push off while airborne: its flat normal and the gap from the capsule to its face. */
  wall?: { normal: Vec3; gap: number }
  /** Normal of the wall just pushed off, for a moment after a wall jump, so clients can play the push-off. */
  wallKick?: Vec3
  aim: AimInput
  meleeWindup?: { from: number; heavy: boolean }
  boost: Vec3
  plunging: boolean
  health: number
  maxHealth: number
  revision: number
  role: 'pilot' | 'mech'
  weapon: PilotWeapon
  rockets: readonly ProjectileFlight[]
  abilities?: readonly Omit<AbilityProjectile, 'struck'>[]
  fields: readonly GravityField[]
  pads: readonly BouncePad[]
  guarding?: boolean
  recovering?: boolean
  staggered?: boolean
  drone?: DroneView
  landing?: LandingPreview
  warps?: number
  standingHeight?: number
  titan?: {
    strike: number
    charge: number
    slam: number
    leap: number
    seismic: number
    empowered: boolean
    energy: number
    overdrive: number
    phase?: 'strike' | 'strikeWindup' | 'chargeWindup' | 'charge' | 'slam' | 'recovery'
    direction?: Vec3
  }
}

/** What remote peers need to render a gunbot. */
export interface DroneView {
  phase: DronePhase
  ability?: Ability
  position: Vec3
  facing: Vec3
  health: number
}

function wallView({ movement: m }: Pilot): Pick<PilotViewState, 'wall' | 'wallKick'> {
  const wallKick = m.wallKick > 0 ? m.lastWallNormal ?? undefined : undefined
  if (m.grounded || !m.tuning.rocket.wallJump) return wallKick ? { wallKick } : {}
  // A pilot pressed into a wall has no velocity left to aim the probe with, so test the four axes instead.
  const heading = flat(m.velocity)
  const moving = length(heading) > 0.5
  const probe = moving ? probeWall(m, heading) : probeWall(m, vec(0, 0, 1)) ?? probeWall(m, vec(0, 0, -1))
  const normal = probe && unit(flat(probe.hit.normal1))
  const wall = probe && normal && { normal, gap: Math.max(0, probe.hit.time_of_impact * dot(unit(probe.direction), scale(normal, -1))) }
  return { ...(wall && { wall }), ...(wallKick && { wallKick }) }
}

export function pilotPoseView(arena: Pilot): Omit<PilotViewState, 'rockets' | 'abilities' | 'pads' | 'fields'> {
  const { tick } = arena.world
  const actions = actionState(arena)
  const strike = actions?.strike
  const slash = strike?.swing
  const charge = actions?.charge?.active
  const titan: PilotViewState['titan'] = actions && {
    strike: Math.max(0, (strike?.readyAt ?? 0) - tick, arena.defense.attackLockUntil - tick),
    charge: (actions.charge?.cooldown ?? 0) / 2,
    slam: (actions.slam?.cooldown ?? 0) / 2,
    leap: actions.leap?.remaining ?? 0,
    seismic: Math.max(0, (strike?.empoweredAt ?? 0) - tick),
    empowered: Boolean(slash?.empowered),
    energy: actions.energy?.value ?? 0,
    overdrive: Math.max(0, (actions.energy?.until ?? 0) - tick),
    phase: charge ? charge.direction ? 'charge' : 'chargeWindup'
      : actions.slam?.started !== undefined ? 'slam' : slash ? tick < slash.start ? 'strikeWindup' : 'strike'
        : arena.movement.rocket.recovery > 0 || arena.defense.attackLockUntil > tick ? 'recovery' : undefined,
    direction: charge?.direction ?? slash?.direction,
  }
  const swing = arena.swordControl.swordSwing
  const meleeWindup = slash && strike && tick < slash.start
    ? { from: slash.start - ticks(strike.profile.windup), heavy: slash.empowered }
    : isDead(arena.vitals) || arena.role !== 'pilot' ? undefined
    : chargingMelee(arena) ? { from: arena.swordControl.meleeSince, heavy: true }
      : swing && arena.world.tick < swing.start ? { from: swing.start - ticks(swordTuning.lightWindup), heavy: false }
        : undefined
  return {
    ...(arena.role === 'mech' && { standingHeight: arena.movement.tuning.standingHeight, titan }),
    id: arena.id, position: arena.movement.position, velocity: arena.movement.velocity,
    height: arena.movement.height, grounded: arena.movement.grounded,
    ...(arena.movement.sliding && { sliding: true }),
    ...wallView(arena),
    aim: arena.look.aim, meleeWindup,
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.life.revision,
    weapon: activeWeapon(arena), role: arena.role,
    ...(droneView(arena) && { drone: droneView(arena) }),
    ...(staggered(arena) && { staggered: true }),
    guarding: guarding(arena), recovering: recovering(arena),
    landing: landingOf(arena), warps: arena.abilities.warps,
  }
}

function droneView(arena: Pilot): DroneView | undefined {
  const state = droneOf(arena)
  if (!state || arena.role !== 'pilot') return
  return { phase: state.phase, ...(state.ability && { ability: state.ability }), position: state.pose.position,
    facing: state.facing, health: state.vitals.value }
}

export function pilotView(arena: Pilot): PilotViewState {
  const { launcher, ability } = projectileGroups(arena)
  const pad = ownedSpatial(arena.world, arena.id, redirectSurface)
  const field = ownedSpatial(arena.world, arena.id, radialForce)
  return {
    ...pilotPoseView(arena), rockets: launcher, abilities: ability,
    pads: pad.map(([, surface, , pose, life]) => ({ source: arena.id, point: pose.position, until: life.until,
      radius: surface.radius, cue: surface.cue, normal: surface.normal, direction: surface.direction })),
    fields: field.map(([, force, , pose, life]) => ({ point: pose.position, until: life.until, radius: force.radius, cue: force.cue ?? 'gravity' })),
  }
}

/** Project the shared entity stream into the actor-based renderer. */
export function spatialView(id: string, rows: readonly EntitySnapshot[]) {
  const rockets: ProjectileFlight[] = []
  const abilities: AbilityProjectile[] = []
  const fields: GravityField[] = []
  const pads: BouncePad[] = []
  for (const row of rows) {
    if (row.ownership?.origin !== id || !row.transform) continue
    const point = row.transform.position
    if (row.flight) {
      const { style, ...state } = row.flight
      const view: ProjectileFlight = {
        ...state, id: row.id, position: point, owner: row.ownership.credit, velocity: row.motion?.velocity,
        until: row.lifetime?.until,
      }
      if (style.kind === 'ability') abilities.push({ ...view, ability: style.ability })
      else rockets.push(style.model ? { ...view, model: style.model } : view)
    }
    const until = row.lifetime?.until
    if (until === undefined) continue
    if (row.radialForce) fields.push({ point, until, cue: row.radialForce.cue ?? 'gravity', radius: row.radialForce.radius })
    if (row.redirectSurface) pads.push({ point, source: id, until, ...row.redirectSurface })
  }
  return { rockets, abilities, fields, pads }
}

import { actionState } from './operator-actions'
import { chargeOf, markOf, landingOf, tetherOf } from './effects'
import type { EntitySnapshot } from './entity-snapshot'
import { swordTuning, type PilotWeapon } from '../../content/weapons/pilot'
import type { Vec3 } from '../movement/math'
import type { BouncePad, Grapple, LandingPreview, GravityField, KnockdownMark, MirrorBarrier, RailCharge } from './abilities'
import type { AimInput } from './aim'
import { mirrorBarrier } from './effects'
import type { Pilot } from './combatant'
import { isDead, ticks } from './rules'
import { guarding, recovering, knockedDown, knockdownAvailableAt } from './reaction'
import { activeWeapon, chargingMelee } from './weapons'
import { droneOf, type DronePhase } from './drone'
import type { ModuleId } from '../../content/drone/modules'
import { pinnedOf } from './effects'
import { staggered } from './reaction'
import { ownedSpatial, radialForce, redirectSurface, reflectSurface } from './spatial'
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
  rail?: RailCharge
  grapple?: Grapple
  mirror?: MirrorBarrier
  guarding?: boolean
  recovering?: boolean
  pinned?: boolean
  staggered?: boolean
  drone?: DroneView
  mark?: KnockdownMark
  landing?: LandingPreview
  knockedDown?: boolean
  knockdownAvailableAt?: number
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

/** What remote peers need to render and grapple a drone. */
export interface DroneView {
  phase: DronePhase
  module: ModuleId
  position: Vec3
  facing: Vec3
  charge: number
  chips: number
  health: number
}

export function pilotPoseView(arena: Pilot): Omit<PilotViewState, 'rockets' | 'abilities' | 'pads' | 'fields' | 'mirror'> {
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
    aim: arena.look.aim, meleeWindup,
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.life.revision,
    weapon: activeWeapon(arena), role: arena.role,
    ...(droneView(arena) && { drone: droneView(arena) }),
    ...(pinnedOf(arena) && { pinned: true }),
    ...(staggered(arena) && { staggered: true }),
    rail: isDead(arena.vitals) ? undefined : chargeOf(arena),
    ...(tetherOf(arena) && !isDead(arena.vitals) && { grapple: tetherOf(arena) }),
    guarding: guarding(arena), recovering: recovering(arena), mark: markOf(arena),
    landing: landingOf(arena), knockedDown: knockedDown(arena) && !isDead(arena.vitals), warps: arena.abilities.warps,
    knockdownAvailableAt: knockdownAvailableAt(arena),
  }
}

function droneView(arena: Pilot): DroneView | undefined {
  const state = droneOf(arena)
  if (!state || arena.role !== 'pilot') return
  return { phase: state.phase, module: state.module, position: state.pose.position, facing: state.facing,
    charge: state.charge, chips: state.chips, health: state.vitals.value }
}

export function pilotView(arena: Pilot): PilotViewState {
  const { launcher, ability } = projectileGroups(arena)
  const pad = ownedSpatial(arena.world, arena.id, redirectSurface)
  const field = ownedSpatial(arena.world, arena.id, radialForce)
  const reflector = ownedSpatial(arena.world, arena.id, reflectSurface)[0]
  return {
    ...pilotPoseView(arena), rockets: launcher, abilities: ability,
    pads: pad.map(([, surface, , pose, life]) => ({ source: arena.id, point: pose.position, until: life.until,
      radius: surface.radius, cue: surface.cue, normal: surface.normal, direction: surface.direction })),
    fields: field.map(([, force, , pose, life]) => ({ point: pose.position, until: life.until, radius: force.radius, cue: force.cue ?? 'gravity' })),
    mirror: mirrorBarrier(arena) ?? (reflector && { point: reflector[3].position, until: reflector[4].until, direction: reflector[1].direction }),
  }
}

/** Project the shared entity stream into the actor-based renderer. */
export function spatialView(id: string, rows: readonly EntitySnapshot[]) {
  const rockets: ProjectileFlight[] = []
  const abilities: AbilityProjectile[] = []
  const fields: GravityField[] = []
  const pads: BouncePad[] = []
  let mirror: MirrorBarrier | undefined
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
    if (row.reflectSurface) mirror = { point, until, direction: row.reflectSurface.direction }
  }
  return { rockets, abilities, fields, pads, mirror }
}

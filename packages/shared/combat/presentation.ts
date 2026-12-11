import { actionState, pounceRecharge } from './operator-actions'
import { pounceTarget } from './action-motion'
import { landingOf } from './effects'
import type { EntitySnapshot } from './entity-snapshot'
import { swordTuning, type PilotWeapon } from '../../content/weapons/pilot'
import { dot, flat, length, minus, scale, unit, vec, type Vec3 } from '../movement/math'
import { probeWall } from '../movement/locomotion'
import type { BouncePad, LandingPreview, GravityField } from './abilities'
import type { AimInput } from './aim'
import type { Pilot } from './combatant'
import { isDead, ticks } from './rules'
import { guarding, recovering, staggered } from './reaction'
import { exposed, hanging, knockedDown } from './air-melee'
import { activeWeapon, chargingMelee } from './weapons'
import { droneOf, type DronePhase } from './drone'
import type { Ability } from '../../content/abilities/pilot'
import type { Rig } from '../../content/rigs/pilot'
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
  meleeWindup?: { from: number; heavy: boolean; fuelCharge?: number; airCharge?: number }
  /** A sword lunge on its way: its line, and whether it is still igniting in place. */
  lunge?: { direction: Vec3; igniting: boolean }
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
  /** Air melee reads: held in an exchange, knocked down after a spike, open after a missed parry. */
  hanging?: boolean
  knockedDown?: boolean
  exposed?: boolean
  drone?: DroneView
  landing?: LandingPreview
  warps?: number
  standingHeight?: number
  /** The flight rig, for its silhouette, and the Tether line's far end while one is out. */
  rig?: Rig
  tether?: Vec3
  /** Held at a Titan's hands, or flying after a throw. */
  carried?: boolean
  thrown?: boolean
  titan?: {
    /** Ticks until Smash is ready. */
    strike: number
    pounce: { charges: number; max: number; recharge: number; rechargeTicks: number
      /** While RMB is held: where the leap would land, and how far the hold has charged (0 to 1). */
      aim?: Vec3; hold?: number }
    /** The pilot being held and the ticks before it is thrown on its own. */
    grip?: { target: string; remaining: number }
    /** The Roar meter, 0 to 100, and the ticks of surge left. */
    energy: number
    roar: number
    roarWindup: boolean
    /** Growth through the transformation, from 0 to 1. */
    growth?: number
    phase?: 'strike' | 'strikeWindup' | 'aim' | 'pounce' | 'roar' | 'recovery'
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
  /** Forward speed for the guided form's flight animation and wake. */
  speed?: number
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
  const pounce = actions?.pounce
  const energy = actions?.energy
  const growth = actions?.growth
  const roarWindup = energy?.roarAt !== undefined && tick < energy.roarAt
  const titan: PilotViewState['titan'] = arena.role === 'mech' && actions ? {
    strike: Math.max(0, (strike?.readyAt ?? 0) - tick, arena.defense.attackLockUntil - tick),
    pounce: { charges: pounce?.charges ?? 0, max: pounce?.profile.charges ?? 0,
      recharge: pounce ? pounceRecharge(pounce, tick) : 0, rechargeTicks: pounce ? ticks(pounce.profile.recharge) : 1,
      ...(pounce?.holdSince !== undefined && {
        aim: pounceTarget(arena, tick - pounce.holdSince, pounce.profile),
        hold: Math.min(1, (tick - pounce.holdSince) / ticks(pounce.profile.fullHold)),
      }) },
    ...(actions.grip && { grip: { target: actions.grip.target, remaining: Math.max(0, actions.grip.until - tick) } }),
    energy: energy?.value ?? 0,
    roar: energy && !roarWindup ? Math.max(0, energy.until - tick) : 0,
    roarWindup,
    ...(growth && tick < growth.until && { growth: Math.min(1, (tick - growth.start) / Math.max(1, growth.until - growth.start)) }),
    phase: roarWindup ? 'roar' : slash ? tick < slash.start ? 'strikeWindup' : 'strike'
      : pounce?.flight ? 'pounce' : pounce?.holdSince !== undefined ? 'aim'
        : arena.defense.attackLockUntil > tick ? 'recovery' : undefined,
    direction: slash?.direction ?? (pounce?.flight && unit(minus(pounce.flight.target, arena.movement.position))),
  } : undefined
  const swing = arena.swordControl.swordSwing
  const { fuelCharge, airCharge } = arena.swordControl
  const meleeWindup = slash && strike && tick < slash.start
    ? { from: slash.start - ticks(strike.profile.windup), heavy: true }
    : isDead(arena.vitals) || arena.role !== 'pilot' ? undefined
    : chargingMelee(arena) ? { from: arena.swordControl.meleeSince, heavy: true, ...(fuelCharge && { fuelCharge }), ...(airCharge && { airCharge: airCharge.focus }) }
      : swing && !swing.lunge && arena.world.tick < swing.start ? { from: swing.start - ticks(swordTuning.lightWindup), heavy: false }
        : undefined
  const lunge = swing?.lunge && tick < swing.start && arena.role === 'pilot'
    ? { direction: swing.lunge.direction, igniting: tick < swing.lunge.travelFrom } : undefined
  return {
    ...(arena.role === 'mech' && { standingHeight: arena.movement.tuning.standingHeight, titan }),
    id: arena.id, position: arena.movement.position, velocity: arena.movement.velocity,
    height: arena.movement.height, grounded: arena.movement.grounded,
    // A rail rider takes the slide pose.
    ...((arena.movement.sliding || arena.movement.traversal.ride) && { sliding: true }),
    ...wallView(arena),
    aim: arena.look.aim, meleeWindup, ...(lunge && { lunge }),
    ...(arena.role === 'pilot' && arena.rig.id && { rig: arena.rig.id }),
    ...(arena.rig.tether && { tether: arena.rig.tether.anchor }),
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.life.revision,
    weapon: activeWeapon(arena), role: arena.role,
    ...(droneView(arena) && { drone: droneView(arena) }),
    ...(staggered(arena) && { staggered: true }),
    ...(arena.role === 'pilot' && hanging(arena) && { hanging: true }),
    ...(arena.role === 'pilot' && knockedDown(arena) && { knockedDown: true }),
    ...(arena.role === 'pilot' && exposed(arena) && { exposed: true }),
    ...(actions?.held && { carried: true }),
    ...(actions?.thrown && { thrown: true }),
    guarding: guarding(arena), recovering: recovering(arena),
    landing: landingOf(arena), warps: arena.abilities.warps,
  }
}

function droneView(arena: Pilot): DroneView | undefined {
  const state = droneOf(arena)
  if (!state || arena.role !== 'pilot') return
  return { phase: state.phase, ...(state.ability && { ability: state.ability }), position: state.pose.position,
    facing: state.facing, health: state.vitals.value,
    ...(state.phase === 'deployed' && state.ability === 'goose' && { speed: length(state.motion.velocity) }) }
}

export function pilotView(arena: Pilot): PilotViewState {
  const { launcher, ability } = projectileGroups(arena)
  const pad = ownedSpatial(arena.world, arena.id, redirectSurface)
  const field = ownedSpatial(arena.world, arena.id, radialForce)
  return {
    ...pilotPoseView(arena), rockets: launcher, abilities: ability,
    pads: pad.map(([, surface, , pose, life]) => ({ source: arena.id, point: pose.position, until: life.until,
      radius: surface.radius, cue: surface.cue, normal: surface.normal, direction: surface.direction })),
    fields: field.map(([, force, , pose, life]) => ({ point: pose.position, until: life.until, radius: force.radius, cue: force.cue ?? 'twister' })),
  }
}

/** Project the shared entity stream into the actor-based renderer. */
export function spatialView(id: string | undefined, rows: readonly EntitySnapshot[]) {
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
        ...state, id: row.id, position: point, owner: row.ownership?.credit, velocity: row.motion?.velocity,
        until: row.lifetime?.until,
      }
      if (style.kind === 'ability') abilities.push({ ...view, ability: style.ability })
      else if (style.kind === 'launcher') rockets.push(style.model ? { ...view, model: style.model } : view)
    }
    const until = row.lifetime?.until
    if (until === undefined) continue
    if (row.radialForce) fields.push({ point, until, cue: row.radialForce.cue ?? 'twister', radius: row.radialForce.radius })
    if (row.redirectSurface && id !== undefined) pads.push({ point, source: id, until, ...row.redirectSurface })
  }
  return { rockets, abilities, fields, pads }
}

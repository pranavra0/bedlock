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
import { exposed, hanging, knockedDown } from './air-melee'
import { activeWeapon, chargingMelee, parryReady } from './weapons'
import { droneOf, type DronePhase } from './drone'
import type { Ability } from '../../content/abilities/pilot'
import type { Rig } from '../../content/rigs/pilot'
import { ownedSpatial, radialForce, redirectSurface } from './spatial'
import { projectileGroups, type AbilityProjectile, type ProjectileFlight } from './projectiles'
import { placeable } from './placeables'
import { chillOf, slickSurface, surfaceGrip, type SlickSurface } from './traction'
import { sphere } from './components'

export interface PilotViewState {
  id: string
  position: Vec3
  velocity: Vec3
  height: number
  grounded: boolean
  sliding?: boolean
  chill?: { until: number; cue: Ability }
  slicks?: readonly SlickView[]
  /** A wall a jump could push off while airborne: its flat normal and the gap from the capsule to its face. */
  wall?: { normal: Vec3; gap: number; running?: boolean }
  /** Normal of the wall just pushed off, for a moment after a wall jump, so clients can play the push-off. */
  wallKick?: Vec3
  /** A ledge mantle under way: how far through it, 0 to 1, and the flat direction it climbs. */
  mantle?: { progress: number; direction: Vec3 }
  aim: AimInput
  meleeWindup?: { from: number; heavy: boolean; fuelCharge?: number; airCharge?: number }
  /** A sword lunge on its way: its line, and whether it is still igniting in place. */
  lunge?: { direction: Vec3; igniting: boolean }
  boost: Vec3
  plunging: boolean
  health: number
  maxHealth: number
  revision: number
  weapon: PilotWeapon
  rockets: readonly ProjectileFlight[]
  abilities?: readonly Omit<AbilityProjectile, 'struck'>[]
  placeables?: readonly PlaceableView[]
  fields: readonly GravityField[]
  pads: readonly BouncePad[]
  parryReady?: boolean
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
  /** The flight rig, for its silhouette, and the Tether line's far end while one is out. */
  rig?: Rig
  tether?: Vec3
}

export type SlickView = Pick<SlickSurface, 'cue' | 'normal' | 'radius' | 'from'> & { point: Vec3; until: number }

export interface PlaceableView {
  id: string
  cue: Ability
  point: Vec3
  radius: number
  thrownAt: number
  armedAt: number
  retractAt: number
  until: number
}

/** What remote peers need to render a gunbot. */
export interface DroneView {
  phase: DronePhase
  ability?: Ability
  position: Vec3
  facing: Vec3
  health: number
  /** Start tick for charge presentation. */
  castAt?: number
  /** Forward speed for the guided form's flight animation and wake. */
  speed?: number
}

function wallView({ movement: m }: Pilot): Pick<PilotViewState, 'wall' | 'wallKick'> {
  const wallKick = m.wallKick > 0 ? m.lastWallNormal ?? undefined : undefined
  if (m.grounded || !m.tuning.rocket.wallJump) return wallKick ? { wallKick } : {}
  if (m.traversal.wallRun?.normal) return { wall: { normal: m.traversal.wallRun.normal, gap: 0, running: true } }
  // A pilot pressed into a wall has no velocity left to aim the probe with, so test the four axes instead.
  const heading = flat(m.velocity)
  const moving = length(heading) > 0.5
  const probe = moving ? probeWall(m, heading) : probeWall(m, vec(0, 0, 1)) ?? probeWall(m, vec(0, 0, -1))
  const normal = probe && unit(flat(probe.hit.normal1))
  const wall = probe && normal && { normal, gap: Math.max(0, probe.hit.time_of_impact * dot(unit(probe.direction), scale(normal, -1))) }
  return { ...(wall && { wall }), ...(wallKick && { wallKick }) }
}

function mantleView({ movement: { mantle } }: Pilot): Pick<PilotViewState, 'mantle'> {
  if (!mantle) return {}
  const climb = flat({ x: mantle.end.x - mantle.start.x, y: 0, z: mantle.end.z - mantle.start.z })
  return { mantle: { progress: mantle.elapsed / mantle.duration, direction: length(climb) > 1e-3 ? unit(climb) : vec(0, 0, -1) } }
}

export function pilotPoseView(arena: Pilot): Omit<PilotViewState, 'rockets' | 'abilities' | 'placeables' | 'pads' | 'fields' | 'slicks'> {
  const { tick } = arena.world
  const chill = chillOf(arena.world, arena.id)
  const m = arena.movement
  const skidding = m.grounded && length(flat(m.velocity)) > 3 && (chill || surfaceGrip(arena.world, m.position, m.surfaceNormal))
  const swing = arena.swordControl.swordSwing
  const { fuelCharge, airCharge } = arena.swordControl
  const meleeWindup = isDead(arena.vitals) ? undefined
    : chargingMelee(arena) ? { from: arena.swordControl.meleeSince, heavy: true, ...(fuelCharge && { fuelCharge }), ...(airCharge && { airCharge: airCharge.focus }) }
      : swing && !swing.lunge && arena.world.tick < swing.start ? { from: swing.start - ticks(swordTuning.lightWindup), heavy: false }
        : undefined
  const lunge = swing?.lunge && tick < swing.start
    ? { direction: swing.lunge.direction, igniting: tick < swing.lunge.travelFrom } : undefined
  return {
    id: arena.id, position: arena.movement.position, velocity: arena.movement.velocity,
    height: arena.movement.height, grounded: arena.movement.grounded,
    // A rail rider takes the slide pose.
    ...((arena.movement.sliding || arena.movement.traversal.ride || skidding) && { sliding: true }),
    ...(chill && { chill: { until: chill.until, cue: chill.cue } }),
    ...wallView(arena),
    ...mantleView(arena),
    aim: arena.look.aim, meleeWindup, ...(lunge && { lunge }),
    ...(arena.rig.id && { rig: arena.rig.id }),
    ...(arena.rig.tether && { tether: arena.rig.tether.anchor }),
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.life.revision,
    weapon: activeWeapon(arena),
    ...(droneView(arena) && { drone: droneView(arena) }),
    ...(staggered(arena) && { staggered: true }),
    ...(hanging(arena) && { hanging: true }),
    ...(knockedDown(arena) && { knockedDown: true }),
    ...(exposed(arena) && { exposed: true }),
    parryReady: parryReady(arena), guarding: guarding(arena), recovering: recovering(arena),
    landing: landingOf(arena), warps: arena.abilities.warps,
  }
}

function droneView(arena: Pilot): DroneView | undefined {
  const state = droneOf(arena)
  if (!state) return
  return { phase: state.phase, ...(state.ability && { ability: state.ability }), position: state.pose.position,
    facing: state.facing, health: state.vitals.value,
    ...(state.phase === 'deployed' && (state.ability === 'railgun' || state.ability === 'firebird') && { castAt: state.castAt }),
    ...(state.phase === 'deployed' && state.ability === 'goose' && { speed: length(state.motion.velocity) }) }
}

export function pilotView(arena: Pilot): PilotViewState {
  const { launcher, ability } = projectileGroups(arena)
  const pad = ownedSpatial(arena.world, arena.id, redirectSurface)
  const field = ownedSpatial(arena.world, arena.id, radialForce)
  const placed = ownedSpatial(arena.world, arena.id, placeable)
  const slicks = ownedSpatial(arena.world, arena.id, slickSurface)
  return {
    ...pilotPoseView(arena), rockets: launcher, abilities: ability,
    slicks: slicks.map(([, surface, , pose, life]) => slickView(surface, pose.position, life.until)),
    placeables: placed.flatMap(([id, state, , pose, life]) =>
      placeableView(id, state, pose.position, arena.world.entities.get(id, sphere)?.radius, life.until) ?? []),
    pads: pad.map(([, surface, , pose, life]) => ({ source: arena.id, point: pose.position, until: life.until,
      radius: surface.radius, cue: surface.cue, normal: surface.normal, direction: surface.direction })),
    fields: field.filter(([, force]) => !force.orbit).map(([, force, , pose, life]) => ({ point: pose.position, until: life.until, radius: force.radius, cue: force.cue ?? 'twister' })),
  }
}

/** Project the shared entity stream into the actor-based renderer. */
type SpatialRow = Pick<EntitySnapshot, 'id' | 'transform' | 'motion' | 'lifetime' | 'ownership'
  | 'flight' | 'radialForce' | 'redirectSurface' | 'slickSurface' | 'sphere'> & {
  placeable?: Pick<NonNullable<EntitySnapshot['placeable']>, 'cue' | 'thrownAt' | 'armedAt' | 'retractAt'>
}

function placeableView(id: string, state: NonNullable<SpatialRow['placeable']>, point: Vec3,
  radius: number | undefined, until: number): PlaceableView | undefined {
  const { cue, thrownAt, armedAt, retractAt } = state
  if (!cue || radius === undefined) return undefined
  return { id, cue, point, radius, thrownAt, armedAt, retractAt, until }
}

function slickView({ cue, normal, radius, from }: SlickSurface, point: Vec3, until: number): SlickView {
  return { cue, normal, radius, from, point, until }
}

export function spatialView(id: string | undefined, rows: readonly SpatialRow[]) {
  const rockets: ProjectileFlight[] = []
  const abilities: AbilityProjectile[] = []
  const fields: GravityField[] = []
  const pads: BouncePad[] = []
  const placeables: PlaceableView[] = []
  const slicks: SlickView[] = []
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
    if (row.slickSurface) slicks.push(slickView(row.slickSurface, point, until))
    if (row.radialForce && !row.radialForce.orbit) fields.push({ point, until, cue: row.radialForce.cue ?? 'twister', radius: row.radialForce.radius })
    if (row.redirectSurface && id !== undefined) pads.push({ point, source: id, until, ...row.redirectSurface })
    if (row.placeable) {
      const placed = placeableView(row.id, row.placeable, point, row.sphere?.radius, until)
      if (placed) placeables.push(placed)
    }
  }
  return { rockets, abilities, fields, pads, placeables, slicks }
}

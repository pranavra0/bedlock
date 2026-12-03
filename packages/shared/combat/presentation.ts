import { chargeOf, markOf, landingOf, tetherOf } from './effects'
import type { EntitySnapshot } from './entity-snapshot'
import { swordTuning, type PilotWeapon } from '../../content/weapons/pilot'
import type { Vec3 } from '../movement/math'
import type { BouncePad, Grapple, MeteorLanding, GravityField, KnockdownMark, MirrorBarrier, RailCharge } from './abilities'
import type { AimInput } from './aim'
import { mirrorBarrier } from './effects'
import type { Pilot } from './combatant'
import { activeSlot } from './pilot'
import { isDead, ticks } from './rules'
import { guarding, recovering, knockedDown, knockdownAvailableAt } from './reaction'
import { chargingMelee, reloadRemaining } from './weapons'
import { ownedSpatial, radialForce, redirectSurface } from './spatial'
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
  fields: readonly GravityField[]
  pads: readonly BouncePad[]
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

export function pilotPoseView(arena: Pilot): Omit<PilotViewState, 'rockets' | 'abilities' | 'mechRockets' | 'pads' | 'fields' | 'mirror'> {
  const swing = arena.swordControl.swordSwing
  const meleeWindup = isDead(arena.vitals) || arena.role !== 'pilot' ? undefined
    : chargingMelee(arena) ? { from: arena.swordControl.meleeSince, heavy: true }
      : swing && arena.world.tick < swing.start ? { from: swing.start - ticks(swordTuning.lightWindup), heavy: false }
        : undefined
  return {
    id: arena.id, position: arena.movement.position, velocity: arena.movement.velocity,
    height: arena.movement.height, grounded: arena.movement.grounded,
    ...(arena.movement.sliding && { sliding: true }),
    aim: arena.look.aim, meleeWindup, reloading: reloadRemaining(arena) > 0,
    boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
    health: arena.vitals.value, maxHealth: arena.vitals.max, revision: arena.life.revision,
    weapon: activeSlot(arena.weaponControl.arsenal).weapon, role: arena.role,
    rail: isDead(arena.vitals) ? undefined : chargeOf(arena),
    ...(tetherOf(arena) && !isDead(arena.vitals) && { grapple: tetherOf(arena) }),
    guarding: guarding(arena), recovering: recovering(arena), mark: markOf(arena),
    landing: landingOf(arena), knockedDown: knockedDown(arena) && !isDead(arena.vitals), warps: arena.abilities.warps,
    knockdownAvailableAt: knockdownAvailableAt(arena),
  }
}

export function pilotView(arena: Pilot): PilotViewState {
  const { launcher, ability, mech } = projectileGroups(arena)
  const pad = ownedSpatial(arena.world, arena.id, redirectSurface)
  const field = ownedSpatial(arena.world, arena.id, radialForce)
  return {
    ...pilotPoseView(arena), rockets: launcher, abilities: ability, mechRockets: mech,
    pads: pad.map(([, surface, , pose, life]) => ({ source: arena.id, point: pose.position, until: life.until,
      radius: surface.radius, cue: surface.cue, normal: surface.normal, direction: surface.direction })),
    fields: field.map(([, force, , pose, life]) => ({ point: pose.position, until: life.until, radius: force.radius, cue: force.cue ?? 'gravity' })),
    mirror: mirrorBarrier(arena),
  }
}

/** Project the shared entity stream into the actor-based renderer. */
export function spatialView(id: string, rows: readonly EntitySnapshot[]) {
  const rockets: ProjectileFlight[] = []
  const abilities: AbilityProjectile[] = []
  const mechRockets: ProjectileFlight[] = []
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
      }
      if (style.kind === 'ability') abilities.push({ ...view, ability: style.ability })
      else if (style.kind === 'mech') mechRockets.push(view)
      else rockets.push(view)
    }
    const until = row.lifetime?.until
    if (until === undefined) continue
    if (row.radialForce) fields.push({ point, until, cue: row.radialForce.cue ?? 'gravity', radius: row.radialForce.radius })
    if (row.redirectSurface) pads.push({ point, source: id, until, ...row.redirectSurface })
    if (row.reflectSurface) mirror = { point, until, direction: row.reflectSurface.direction }
  }
  return { rockets, abilities, mechRockets, fields, pads, mirror }
}

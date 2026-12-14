import type { ObjectiveSite } from '../match/objectives'
import type { FinalVenue, FinalVenues } from '../match/finals'
import type RAPIER from '@dimforge/rapier3d-compat'
import type { TargetDefinition } from '../../shared/combat/practice-targets'
import type { CombatWorld } from '../../shared/combat/world'
import type { Vec3 } from '../../shared/movement/math'
import type { Rig } from '../rigs/pilot'
import type { Patch } from '../patches/pilot'
import { fullCharges, type Ability } from '../abilities/pilot.ts'
import type { StageSolid } from '../../shared/physics/stage'
import type { Breakable } from './failures'
import type { NavigationNode } from './navigation'
import type { SalvageSite } from './salvage'
import type { TraversalNetwork } from '../traversal/network'

/** One place a scramble event can happen (`match/events.ts`): its patch or drop points, and a ball's direction. */
export interface FieldEventSite {
  name: string
  position: Vec3
  points?: readonly Vec3[]
  direction?: Vec3
}

export const mapIds = ['sluice', 'dunes', 'paradiso'] as const
export type MapId = typeof mapIds[number]

export interface Seat { spawn: Vec3; yaw: number }

export interface PracticeStarts {
  stationary: Seat
  crossing: Seat
  cover: Seat
  aerial: Seat
}

/** Everything the simulation, the bots and the client need to know about one arena. */
export interface ArenaMap {
  id: MapId
  name: string
  createStage: () => RAPIER.World
  /** Client rendering and tests. Physics uses `createStage`. */
  solids: readonly StageSolid[]
  bounds: { x: number; z: number }
  contains(position: Vec3): boolean
  seats: readonly Seat[]
  /** Additional starts for larger matches. */
  extraSeats?: readonly Seat[]
  rumble: FinalVenue
  /** Venues for the finals that need more than the Colosseum. A final with no venue here is never drawn. */
  finals?: FinalVenues
  supplies: readonly Vec3[]
  /** Authored map loot: trails, rig stands, ability sites and crates. Without it rigs and abilities start at supply sites. */
  loot?: LootLayout
  /** Site pools for the scramble's events, named by each entry's `sites`. A map without an entry's pool never runs it. */
  eventSites?: Readonly<Record<string, readonly FieldEventSite[]>>
  clinic?: { position: Vec3; radius: number; patch: Patch; amount: number }
  objectives?: readonly ObjectiveSite[]
  meteorSites?: readonly { name: string; position: Vec3 }[]
  patrol: readonly Vec3[]
  /** Array index is the wire ID. Empty when the map has nothing breakable. */
  failures: readonly Breakable[]
  salvage?: SalvageSite
  /** The navigation graph for the current terrain. Return the same array while the topology holds. */
  routes(world: CombatWorld): readonly NavigationNode[]
  /** Rails, pads, rings, cannons and air streams. See `packages/content/traversal/network.ts`. */
  traversal?: TraversalNetwork
  /** Bots may take straight shortcuts up and down slopes that keep floor support. */
  slopedShortcuts?: boolean
  /** `rigs`: practice rig stands, each placed where its rig has something to fly at. A point above its ground. */
  practice: {
    spawn: Vec3; starts: PracticeStarts; targets: readonly TargetDefinition[]; rigs: readonly RigStand[]
    excursions?: Readonly<Record<string, Seat>>
  }
}

/**
 * Where map loot can appear. Points are a little above the
 * floor they stand on; placement grounds them and skips any that find no floor.
 */
export interface LootLayout {
  /** Short patch chains along routes. `favor` biases their kinds toward what the route suits. */
  trails: readonly LootTrail[]
  /** Each rig starts at one stand that suits it, chosen per round. A stand restocks one of its rigs. */
  rigStands: readonly { position: Vec3; rigs: readonly Rig[] }[]
  /** Sites with an opening ability stock first. Taken abilities restock across the site pool. */
  abilitySites: readonly { position: Vec3; opening?: Ability }[]
  /** Charge counts for fresh ability pickups and refills on this map. */
  abilityCharges?: Partial<Record<Ability, number>>
  /** Fixed health pickups replace the health rolls in crates and supply capsules. */
  healing?: { sites: readonly Vec3[]; amount: number; restock: number }
  /** Breakable crates appear at these. */
  crates: readonly Vec3[]
}

export interface LootTrail { name: string; points: readonly Vec3[]; favor?: readonly Patch[] }

export const pickupCharges = (map: ArenaMap, ability: Ability) => map.loot?.abilityCharges?.[ability] ?? fullCharges(ability)

/** A practice rig stand. It never runs out: flying into it installs the rig. */
export interface RigStand { rig: Rig; position: Vec3 }

export function isMapId(value: unknown): value is MapId {
  return typeof value === 'string' && (mapIds as readonly string[]).includes(value)
}

import type RAPIER from '@dimforge/rapier3d-compat'
import type { TargetDefinition } from '../../shared/combat/practice-targets'
import type { CombatWorld } from '../../shared/combat/world'
import type { Vec3 } from '../../shared/movement/math'
import type { Rig } from '../rigs/pilot'
import type { StageSolid } from '../../shared/physics/stage'
import type { Breakable } from './failures'
import type { NavigationNode } from './navigation'
import type { SalvageSite } from './salvage'
import type { TraversalNetwork } from '../traversal/network'

export interface FieldEventSite {
  name: string
  position: Vec3
  patches: readonly Vec3[]
  dodgeball?: { direction: Vec3 }
}

export const mapIds = ['sluice', 'dunes', 'lab', 'paradiso'] as const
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
  mechSpawn: Vec3
  assaultSpawns: readonly Vec3[]
  supplies: readonly Vec3[]
  /** Ground pickups can use sheltered sites the dropships can't reach. */
  abilitySites?: readonly Vec3[]
  patchSites?: readonly Vec3[]
  /** Each beat chooses one site from the round seed. Times are fractions of the scramble. */
  fieldEvents?: readonly { at: number; sites: readonly FieldEventSite[] }[]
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

/** A practice rig stand. It never runs out: flying into it installs the rig. */
export interface RigStand { rig: Rig; position: Vec3 }

export function isMapId(value: unknown): value is MapId {
  return typeof value === 'string' && (mapIds as readonly string[]).includes(value)
}

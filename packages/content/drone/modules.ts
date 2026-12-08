import { boltFlight, type PilotWeapon } from '../weapons/pilot'
import type { Ability } from '../abilities/pilot'

/**
 * The drone rides the pilot's shoulder as the gun, or is sent out where it becomes its module's deployed form.
 * While it is away the pilot can't shoot. Every value here is provisional playtest tuning.
 */
export const droneTuning = {
  health: 45,
  mass: 0.6,
  /** Contact radius for blades, bodies, grapples and loot. */
  radius: 0.42,
  range: 30,
  travelSpeed: 42,
  recallSpeed: 45,
  /** A deployed drone that is knocked around slows by this fraction per second. */
  drag: 4.5,
  dockDistance: 1.1,
  reboot: 6,
  holdChips: 8,
  collectRadius: 1.3,
  /** A loose module or a deployed form starts with this much charge. */
  charge: 100,
  /** Impulses at least this strong break any grapple held on the drone. */
  tetherBreak: 6,
}

type DeployedForm =
  /** Fires `flight` at the nearest visible enemy pilot inside `range`. */
  | { kind: 'sentry'; range: number; rate: number; damage: number }
  /** Blasts a cone toward the first enemy inside `trigger`, then re-arms. */
  | { kind: 'mine'; trigger: number; rearm: number; damage: number; halfAngle: number; strength: number }
  /** Flattens into a redirect surface built from the named pad ability. */
  | { kind: 'pad'; ability: 'bouncePad' }
  /** Holds the named radial field at the drone. Loose chips drift into it. */
  | { kind: 'field'; ability: 'gravity'; chipPull: number }
  /** Holds a reflector plane facing the deploy direction. */
  | { kind: 'mirror'; radius: number; cue: Ability }
  /** Fires the named piercing flight down its facing when an enemy crosses the lane. */
  | { kind: 'tripwire'; ability: 'rail'; rearm: number }
  /** The drone rides inside the named ricochet flight. */
  | { kind: 'ball'; ability: 'dodgeball' }

export interface DroneModule {
  name: string
  symbol: string
  color: number
  weapon: PilotWeapon
  /** Charge spent by each docked shot. */
  shotCost: number
  /** Charge drained per second while deployed. */
  deployDrain: number
  deployed: DeployedForm
}

export const baseModule = 'base'

export const droneModules = {
  [baseModule]: { name: 'Bolt', symbol: '•', color: 0x8fe8ff, weapon: 'pistol', shotCost: 0, deployDrain: 0,
    deployed: { kind: 'sentry', range: 25, rate: 1.5, damage: 5 } },
  scatter: { name: 'Scatter', symbol: '⁂', color: 0xffa05e, weapon: 'shotgun', shotCost: 8, deployDrain: 5,
    deployed: { kind: 'mine', trigger: 5, rearm: 1.5, damage: 12, halfAngle: Math.PI * 0.3, strength: 16 } },
  rocket: { name: 'Rocket', symbol: '⇑', color: 0x96ef96, weapon: 'launcher', shotCost: 20, deployDrain: 5,
    deployed: { kind: 'pad', ability: 'bouncePad' } },
  hook: { name: 'Hook', symbol: '✺', color: 0xc59aff, weapon: 'rifle', shotCost: 2.5, deployDrain: 9,
    deployed: { kind: 'field', ability: 'gravity', chipPull: 7 } },
  prism: { name: 'Prism', symbol: '◇', color: 0x8bffdb, weapon: 'revolver', shotCost: 9, deployDrain: 8,
    deployed: { kind: 'mirror', radius: 1.6, cue: 'mirror' } },
  rail: { name: 'Rail', symbol: '➤', color: 0xffce59, weapon: 'precision', shotCost: 18, deployDrain: 5,
    deployed: { kind: 'tripwire', ability: 'rail', rearm: 2 } },
  pipe: { name: 'Pipe', symbol: '◉', color: 0xff5446, weapon: 'pipe', shotCost: 20, deployDrain: 9,
    deployed: { kind: 'ball', ability: 'dodgeball' } },
} as const satisfies Record<string, DroneModule>

export type ModuleId = keyof typeof droneModules
export const moduleIds = Object.keys(droneModules) as ModuleId[]
/** Modules that spawn at module sites. The base module is never loot. */
export const fieldModules = moduleIds.filter(id => id !== baseModule)

export const sentryFlight = boltFlight(droneModules.base.deployed.damage, { speed: 110, range: 30, falloff: 25, floor: 0.6 })

/** Seconds before a collected site module respawns. */
export const moduleSiteRespawn = 20

export function isModule(value: unknown): value is ModuleId {
  return typeof value === 'string' && Object.hasOwn(droneModules, value)
}

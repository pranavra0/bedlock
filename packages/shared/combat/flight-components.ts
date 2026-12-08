import type { FlightDefinition } from '../../content/weapons/projectiles'
import type { LauncherProjectileModel } from '../../content/weapons/pilot'
import { component, type Entity } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import type { ProjectileAbility } from './abilities'
import { ownership } from './components'
import type { CombatWorld } from './world'

export type FlightStyle = { kind: 'ability'; ability: ProjectileAbility } | { kind: 'launcher'; model?: LauncherProjectileModel }

export interface Flight {
  style: FlightStyle
  direction: Vec3
  distance: number
  reflections?: number
  detonateOnExpiry?: true
  extraBounceUntil?: number
  report?: true
  discontinuity?: { index: number; point: Vec3; distance: number }
}
export interface Arc { from: Vec3; to: Vec3; start: number; duration: number }
export type Collider = Pick<FlightDefinition, 'radius' | 'arenaBounded' | 'reflectable'>
export type Trajectory = Pick<FlightDefinition, 'gravity' | 'range' | 'fixedTrajectory' | 'speed'>
interface Contacts { struck: Entity[]; hit?: boolean; near?: boolean }
export const flight = component<Flight>('flight')
export const trajectory = component<Trajectory>('trajectory')
export const arcPath = component<Arc>('scripted arc')
export const restitution = component<NonNullable<FlightDefinition['bounce']>>('restitution')
export const piercing = component<NonNullable<FlightDefinition['pierce']>>('piercing hit')
export const contactLaunch = component<NonNullable<FlightDefinition['launch']>>('contact launch')
export const explosion = component<NonNullable<FlightDefinition['blast']>>('explosion')
export const flightContacts = component<Contacts>('flight contacts')

export type GuidanceConfig = NonNullable<FlightDefinition['terminalGuidance']>
export interface TerminalGuidance {
  config: GuidanceConfig
  launchTick: number
  deadline?: number
  acquisitionAvailable: boolean
  target?: Entity
  turnSpent: number
  stopped?: true
}
export const terminalGuidance = component<TerminalGuidance>('terminal guidance')

export function clearFlights(world: CombatWorld, source: Entity, kind?: FlightStyle['kind']) {
  for (const [id, state, owner] of world.entities.query(flight, ownership)) {
    if (owner.lifecycle === source && (!kind || kind === state.style.kind)) world.entities.destroy(id)
  }
}

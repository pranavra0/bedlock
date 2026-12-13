import type { FlightDefinition } from '../../content/weapons/projectiles'
import type { LauncherProjectileModel, PilotWeapon } from '../../content/weapons/pilot'
import { component, type Entity } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import type { MeteorSize } from '../../content/match/meteor'
import type { ProjectileAbility } from './abilities'
import { ownership } from './components'
import type { CombatWorld } from './world'

export type FlightStyle = { kind: 'meteor'; size: MeteorSize } | { kind: 'ability'; ability: ProjectileAbility } | { kind: 'launcher'; model?: LauncherProjectileModel }

export interface Flight {
  style: FlightStyle
  direction: Vec3
  distance: number
  reflections?: number
  detonateOnExpiry?: true
  discontinuity?: { index: number; point: Vec3; distance: number }
}
export type Collider = Pick<FlightDefinition, 'radius' | 'arenaBounded' | 'terrainOnly'>
export type Trajectory = Pick<FlightDefinition, 'gravity' | 'range' | 'fixedTrajectory' | 'speed'>
interface Contacts { struck: Entity[]; hit?: boolean; near?: boolean }
// Server-only provenance for the feed, independent of the current wielder and credit.
export const firedWith = component<{ weapon: PilotWeapon }>('fired with')
export const flight = component<Flight>('flight')
export const trajectory = component<Trajectory>('trajectory')
export const restitution = component<NonNullable<FlightDefinition['bounce']>>('restitution')
export const piercing = component<NonNullable<FlightDefinition['pierce']>>('piercing hit')
export const contactLaunch = component<NonNullable<FlightDefinition['launch']>>('contact launch')
export const explosion = component<NonNullable<FlightDefinition['blast']>>('explosion')
export const flightContacts = component<Contacts>('flight contacts')

export function clearFlights(world: CombatWorld, source: Entity, kind?: FlightStyle['kind']) {
  for (const [id, state, owner] of world.entities.query(flight, ownership)) {
    if (owner.lifecycle === source && (!kind || kind === state.style.kind)) world.entities.destroy(id)
  }
}

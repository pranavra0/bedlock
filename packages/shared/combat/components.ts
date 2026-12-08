import { component, type Entities, type Entity } from '../ecs/world'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import type { Vec3 } from '../movement/math'
import type { Defense, LifeState, LookState, Pilot, SwordControl, WeaponControl } from './combatant'
import type { Dummy } from './practice-targets'
import type { CombatTarget, CombatPose, Hitbox } from './hitboxes'
import type { Vitals } from './rules'
import type { AbilityState, EasyCastTarget } from './abilities'
import type { DashControl } from './recovery'

export const operatorMotor = component<Pilot>('controlled motor')
export const look = component<LookState>('aim rig')
export const life = component<LifeState>('life cycle')
export const weaponControl = component<WeaponControl>('weapon control')
export const swordControl = component<SwordControl>('melee control')
export const defense = component<Defense>('defense')
export const grappleControl = component<{ readyAt: number }>('grapple control')
export const dashControl = component<DashControl>('pilot dash control')
export const loadout = component<AbilityState>('ability loadout')
export const practiceMotor = component<Dummy>('practice motor')
export const aimTarget = component<EasyCastTarget>('observed aim target')
export const guidanceTarget = component<{ point: () => Vec3; eligible: (tick: number) => boolean }>('guidance aim point')
export const health = component<Vitals>('health')

export interface Transform { position: Vec3 }
export interface Motion { velocity: Vec3 }
export const transform = component<Transform>('transform')
export const motion = component<Motion>('velocity')

export type ImpulseCause = { kind: 'actor'; source: Entity } | { kind: 'environment' }

export interface Impulse {
  vector: Vec3
  strong: boolean
  cause: ImpulseCause
}

export interface SubmittedImpulse extends Impulse {
  /** Target eligibility captured when this contribution is submitted. */
  hostile?: boolean
}

export interface Body {
  /** Defaults to one. Bodies without this component are unaffected by spatial forces. */
  mass?: number
  center?: () => Vec3
  contactPoint?: (origin: Vec3) => Vec3
  areaCenter?: (origin: Vec3) => Vec3
  available?: (source: Entity) => boolean
  prepareImpulse?: (impulse: Impulse) => SubmittedImpulse
  /** Custom motors retain control of grounding and launch recovery. */
  impulse?: (contributions: readonly SubmittedImpulse[]) => void
}
export const body = component<Body>('force response')
export const sphere = component<Pick<FlightDefinition, 'radius' | 'arenaBounded' | 'reflectable'>>('swept sphere')
export const contactSphere = component<{ radius: number; center?: Vec3 }>('body contact sphere')
export const contactGeometry = component<() => readonly Hitbox[]>('body contact geometry')
export const force = component<{ delta: Vec3 }>('accumulated force')

export interface Hurtbox {
  target: CombatTarget
  /** A hurtbox that belongs to another entity, such as a drone, takes no damage from its owner and follows the owner's damage policy. */
  owner?: Entity
  offset?: Vec3
  protectedUntil?: () => number
  blocksPiercing?: boolean
  scoresKill?: boolean
  parts: (pose?: CombatPose) => readonly Hitbox[]
}
export const hurtbox = component<Hurtbox>('hurtbox')

export interface Ownership {
  origin?: Entity
  credit?: Entity
  lifecycle?: Entity
}
export const ownership = component<Ownership>('ownership')

export function destroyOwned(entities: Entities, source: Entity) {
  for (const [id, owner] of entities.query(ownership)) {
    if (owner.lifecycle === source) entities.destroy(id)
  }
}
export const lifetime = component<{ until: number }>('lifetime')

/** Bodies advanced by a specialized motion system. */
export const motionController = component<'character' | 'practice' | 'flight' | 'drone'>('controlled motion')

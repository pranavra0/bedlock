import type { MovementInput } from '../movement/locomotion'
import type { AimInput } from './aim'
import type { Ability } from '../../content/abilities/pilot'
import type { Vec3 } from '../movement/math'
import type { PilotWeapon } from '../../content/weapons/pilot'
import type { FlightStyle } from './flight-components'
import type { Damage } from './rules'

export interface CombatInput {
  fire: boolean
  fireHeld?: boolean
  actionSequence?: number
  chargePressed?: boolean
  slamPressed?: boolean
  overdrivePressed?: boolean
  melee: boolean
  meleePressed: boolean
  parryPressed?: boolean
  dashPressed?: boolean
  /** E sends the drone out, or recalls it. */
  deployPressed?: boolean
  grapplePressed?: boolean
  grappleHeld?: boolean
  grappleReleased?: boolean
}

export interface ArenaInput {
  movement: MovementInput
  combat: CombatInput
  aim: AimInput
}

export type CombatEvent =
  | { type: 'shot'; from: Vec3; to: Vec3; source: string; surface: boolean; weapon: PilotWeapon }
  | { type: 'melee'; from: Vec3; to: Vec3; source: string; heavy: boolean; actionId?: number }
  | { type: 'hit'; point: Vec3; headshot: boolean; killed: boolean; amount: number; target: string; targetRevision?: number;
      melee?: boolean; heavy?: boolean; flightId?: string; delivery?: Damage['delivery']; titan?: boolean;
      direction?: Vec3; strength?: number; contact?: { source: Vec3; target: Vec3 } }
  | { type: 'parry'; point: Vec3; source: string; attacker: string; attackerRevision?: number; heavy: boolean; direction: Vec3 }
  | { type: 'action'; action: 'leap' | 'strike' | 'seismic' | 'charge' | 'slam' | 'overdrive';
      phase: 'windup' | 'active'; point: Vec3; direction?: Vec3; actionId?: number }
  | { type: 'rebound'; point: Vec3; direction: Vec3 }
  | { type: 'lunge'; from: Vec3; direction: Vec3; source: string; target: string }
  | { type: 'pin'; point: Vec3; target: string; normal: Vec3 }
  | { type: 'drone'; phase: 'deploy' | 'recall' | 'dock' | 'destroyed' | 'reboot' | 'burnout'; source: string; point: Vec3
      module: import('../../content/drone/modules').ModuleId; chips?: number }
  | { type: 'dash'; point: Vec3; direction: Vec3; actionId: number }
  | { type: 'launch'; point: Vec3; target: string; direction: Vec3 }
  | { type: 'hurt'; from: Vec3; amount: number }
  | { type: 'telegraph'; from: Vec3; source: string; attack: 'rifle' | 'melee' | 'heavy' }
  | { type: 'impact'; point: Vec3; deflection?: { direction: Vec3; heavy: boolean } }
  | { type: 'respawn' | 'boost' | 'land'; point: Vec3 }
  | { type: 'death'; point: Vec3; mech?: true }
  | { type: 'footstep'; point: Vec3; heavy?: boolean }
  | { type: 'reload'; phase: 'start' | 'finish'; point: Vec3 }
  | { type: 'area'; point: Vec3; radius: number; authoritative?: boolean;
      blast?: import('../../content/weapons/projectiles').ExplosionDefinition['cue']; normal?: Vec3 }
  | FlightCue
  | { type: 'ability'; ability: Ability; cue: 'cast' | 'charge' | 'impact' | 'reflect' | 'marked' | 'knockdown' | 'bounce' | 'release';
      source: string; point: Vec3; to?: Vec3; radius?: number; duration?: number }

export interface FlightCue {
  type: 'flight'
  flightId: string
  style: FlightStyle
  beat: 'launch' | 'turn' | 'direct' | 'terrain' | 'expire'
  point: Vec3
  direction: Vec3
  normal?: Vec3
  head?: Vec3
  correction?: Vec3
  segment?: number
}

export interface CombatEventRecord { owner: string; tick: number; revision: number; event: CombatEvent }

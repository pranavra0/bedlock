import type { MovementInput } from '../movement/locomotion'
import type { AimInput } from './aim'
import type { Ability } from '../../content/abilities/pilot'
import type { Vec3 } from '../movement/math'
import type { PilotWeapon } from '../../content/weapons/pilot'
import type { Damage } from './rules'

export interface CombatInput {
  fire: boolean
  fireHeld?: boolean
  actionSequence?: number
  /** The Titan aims a pounce while this is held and leaps on release. */
  pounceHeld?: boolean
  roarPressed?: boolean
  melee: boolean
  meleePressed: boolean
  parryPressed?: boolean
  dashPressed?: boolean
  /** E sends the gunbot to perform the equipped ability, or recalls it. */
  deployPressed?: boolean
  /** Hold forward to accelerate a guided form. */
  forwardHeld?: boolean
  reload?: boolean
  /** Selects a weapon slot directly. */
  selectSlot?: number
  /** Toggles to the next weapon slot. */
  cycleWeapon?: boolean
  /** Drops the selected weapon, unless it is the last one carried. */
  dropWeapon?: boolean
  /** Calls an orbital strike on the crosshair point while the pilot holds a barrage. */
  strikePressed?: boolean
}

export interface ArenaInput {
  movement: MovementInput
  combat: CombatInput
  aim: AimInput
}

export type CombatEvent =
  | { type: 'shot'; from: Vec3; to: Vec3; source: string; surface: boolean; weapon: PilotWeapon }
  | { type: 'melee'; from: Vec3; to: Vec3; source: string; heavy: boolean; actionId?: number; charge?: number }
  | { type: 'hit'; point: Vec3; headshot: boolean; killed: boolean; amount: number; target: string; targetRevision?: number;
      melee?: boolean; heavy?: boolean; delivery?: Damage['delivery']; titan?: boolean;
      direction?: Vec3; strength?: number; contact?: { source: Vec3; target: Vec3 } }
  | { type: 'parry'; point: Vec3; source: string; attacker: string; attackerRevision?: number; heavy: boolean; direction: Vec3 }
  | { type: 'action'; action: 'leap' | 'strike' | 'pounce' | 'roar';
      phase: 'windup' | 'active'; point: Vec3; direction?: Vec3; to?: Vec3; actionId?: number }
  | { type: 'grab'; phase: 'hold' | 'throw' | 'rescue'; point: Vec3; source: string; target: string; direction?: Vec3; actionId: number }
  | { type: 'lunge'; from: Vec3; direction: Vec3; source: string; target: string; travel: number }
  | { type: 'drone'; phase: 'deploy' | 'recall' | 'dock' | 'destroyed' | 'reboot'; source: string; point: Vec3; ability?: Ability }
  | { type: 'dash'; point: Vec3; direction: Vec3; actionId: number }
  | { type: 'tether'; point: Vec3; to: Vec3; phase: 'hook' | 'release' | 'slingshot' }
  | { type: 'launch'; point: Vec3; target: string; direction: Vec3 }
  /** Map infrastructure: a rail caught, hopped off or left, or a pad, ring, cannon or stream that fired. */
  | { type: 'traverse'; kind: import('../movement/traversal').TraversalCue['kind']; point: Vec3 }
  | { type: 'hurt'; from: Vec3; amount: number }
  | { type: 'telegraph'; from: Vec3; source: string; direction?: Vec3; attack: 'rifle' | 'melee' | 'heavy' | 'commit' | 'feint' | 'guard' | 'whiff'
      | 'hang' | 'spike' | 'tech' | 'open' | 'knockdown' }
  | { type: 'impact'; point: Vec3; deflection?: { direction: Vec3; heavy: boolean; returned?: true } }
  | { type: 'respawn' | 'boost' | 'land'; point: Vec3 }
  | { type: 'death'; point: Vec3; mech?: true }
  | { type: 'footstep'; point: Vec3; heavy?: boolean }
  | { type: 'reload'; phase: 'start' | 'finish'; point: Vec3 }
  | { type: 'area'; point: Vec3; radius: number; authoritative?: boolean; airshot?: boolean; direct?: boolean;
      blast?: import('../../content/weapons/projectiles').ExplosionDefinition['cue']; normal?: Vec3 }
  | { type: 'ability'; ability: Ability; cue: 'cast' | 'impact' | 'bounce';
      source: string; point: Vec3; to?: Vec3; radius?: number; duration?: number }

export interface CombatEventRecord { owner: string; tick: number; revision: number; event: CombatEvent }

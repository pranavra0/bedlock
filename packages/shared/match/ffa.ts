import type { HospitalState } from './hospital'
import type { ObjectiveState } from './objectives'
import type { FinalId } from '../../content/match/finals'
import type { MeteorSequence } from './meteor-event'
import type { FieldFog } from './field-events'
import type { Ability } from '../../content/abilities/pilot'
import type { PilotWeapon } from '../../content/weapons/pilot'
import type { Rig } from '../../content/rigs/pilot'
import type { Patch } from '../../content/patches/pilot'
import type { Vec3 } from '../movement/math'

export const FFA_ROOM = 'bedlock_ffa'

export type RoundStatus = 'lobby' | 'countdown' | 'live' | 'finalIntro' | 'final' | 'finished'
export const botDifficulties = ['Easy', 'Normal', 'Hard'] as const
export type BotDifficulty = typeof botDifficulties[number]
export type BotMeleeStyle = 'off' | 'light' | 'mixed'
export interface SoloOptions { seed: number; bots: number; difficulty: BotDifficulty; botMelee?: BotMeleeStyle }

export interface BotReport {
  seat: number
  weapon: string
  intent: string
  target: number | null
  position: Vec3
  goal: Vec3 | null
  route: { position: Vec3; move: string }[]
  recoveries: number
}

/** A dropped weapon keeps the rounds it had. */
export type LootContents =
  | { kind: 'weapon'; weapon: PilotWeapon; ammo: number; reserve: number
    /** Found a form ahead: it fires at least at this form while carried. */
    form?: number }
  /** An ability with the uses it has left. */
  | { kind: 'ability'; ability: Ability; charges: number }
  | { kind: 'relic'; relic: import('../../content/rigs/pilot').Relic }
  | { kind: 'rig'; rig: Rig }
  /** A red `down` patch takes one away. */
  | { kind: 'patch'; patch: Patch; down?: true }
  /** The rainbow All patch: one of every kind. */
  | { kind: 'allPatch' }
  | { kind: 'health' | 'armor' | 'ammo'; amount: number }
export type Loot = { id: number; position: Vec3 } & LootContents

export type CrateSize = 'small' | 'big'

export interface SupplyState {
  id: string
  /** A map crate (`field-loot.ts`), not a dropped capsule. */
  crate?: CrateSize
  position: Vec3
  height: number
  health: number
  maxHealth: number
}

export const supplyFlight = { approach: 3.2, departure: 4.8 }

export interface SupplyDelivery {
  id: string
  release: Vec3
  approach: number
  /** Seconds from capsule release, negative on approach. */
  time: number
  released: boolean
}

/** The Prism in the air, for every client to draw and chase. */
export interface PrismState { power: import('../../content/match/prism').PowerId; id: string; position: Vec3; velocity: Vec3; health: number; maxHealth: number
  /** How the blade is holding it: frozen in a combo, spiked downward, or pinned to the ground. */
  hold?: 'hang' | 'spiked' | 'down' }

/** A called orbital strike: everyone sees the mark until it lands. */
export interface StrikeState { id: string; owner: string; position: Vec3; radius: number; hole: number
  /** Seconds since it was called, and its whole delay. */
  time: number; delay: number }

export interface Rank {
  id: string
  seat: number
  /** Patches carried, which rank the FFA. */
  patches: number
  kills: number
  deaths: number
  streak: number
  bounty: boolean
  stolen: number
  spilled: number
  peakPatches: number
}

export interface FinalRank extends Rank {
  score: number
  carried?: number
  cargoValue?: number
  lostUntil?: number
  /** Gate Run: the next gate. */
  gate?: number
  /** Long Drop: reached the bottom, so the score is final. */
  done?: boolean
  /** The tick the score was reached. The first to a score ranks ahead. */
  reachedAt?: number
  /** Last Stand ranks eliminated pilots by survival time. */
  eliminatedAt?: number
  /** Sumo: ring-outs with nobody credited, and percent dealt to rivals. Both break ties. */
  selfDestructs?: number
  dealt?: number
}

export interface MatchResult {
  winner: string | null
  placement: FinalRank[]
  final?: FinalId
}

export interface FinalState {
  id: FinalId
  ranking: FinalRank[]
  collapse?: { fallen: number; warning?: number }
  salvage?: { id: string; value: number; position: Vec3 }[]
}

export interface FfaState {
  capacity?: number
  events?: { name: string; position: Vec3; warning: boolean }[]
  hospital?: HospitalState
  objectives?: ObjectiveState[]
  meteor?: MeteorSequence
  fog?: FieldFog
  round: number
  status: RoundStatus
  remaining: number
  ready: string[]
  final?: FinalState
  result?: MatchResult
  ranking: Rank[]
  pickups: Loot[]
  supplies: SupplyState[]
  deliveries: SupplyDelivery[]
  prism?: PrismState
  strikes: StrikeState[]
  bots?: BotReport[]
}

export interface PickupCue {
  collector: string
  revision: number
}

export type ProgressEvent =
  | { type: 'objective'; message: string; owner?: string }
  | { type: 'legendary'; owner: string; position: Vec3 }
  | ({ type: 'pickup'; position: Vec3 } & LootContents)
  | { type: 'supplyArrival' | 'supplyBreak' | 'bounty'; position: Vec3 }
  /** The pilot lost a patch to a hit or a death. */
  | { type: 'spill'; patch: Patch; position: Vec3 }
  /** A parry took a patch from the attacker (`stolen` on the parrier's side, `spill` on the attacker's). */
  | { type: 'steal'; patch: Patch; position: Vec3 }
  | { type: 'prismArrival'; position: Vec3 }
  | { type: 'prismBreak'; power: PrismState['power']; position: Vec3; owner: string }
  | { type: 'fieldEvent'; position: Vec3; name: string; warning: boolean; seconds?: number }

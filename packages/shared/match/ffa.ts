import type { ModuleId } from '../../content/drone/modules'
import type { Vec3 } from '../movement/math'
import type { LiftState } from '../combat/lift'

export const FFA_ROOM = 'bedlock_ffa'

export type RoundStatus = 'lobby' | 'countdown' | 'live' | 'boss' | 'finished'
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

/** A loose drone module keeps the charge it had when it dropped. */
export type LootContents = { kind: 'module'; module: ModuleId; charge: number } | { kind: 'chip'; amount: number }
export type Loot = { id: number; position: Vec3 } & LootContents

export interface SupplyState {
  id: string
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

export interface Rank {
  id: string
  /** Chips banked on the Lift. This is the score. */
  banked: number
  /** Chips carried as plating, at risk until banked. */
  carried: number
  kills: number
  deaths: number
}

/** A salvage round names the top-ranked pilot. A Titan practice battle names the winning side. */
export type MatchResult =
  | { mode: 'salvage'; winner: string | null }
  | { mode: 'titan'; winner: 'pilots' | 'mech' | 'draw'; mech: string | null; mechKills: number; damage: Record<string, number> }

export interface FfaState {
  round: number
  status: RoundStatus
  remaining: number
  ready: string[]
  candidate: string | null
  bossHealth: number
  bossMaxHealth: number
  bossDamage: Record<string, number>
  survivors?: number
  survivorReveal?: readonly { id: string; position: Vec3 }[]
  result?: MatchResult
  ranking: Rank[]
  pickups: Loot[]
  supplies: SupplyState[]
  deliveries: SupplyDelivery[]
  lift?: LiftState
  bots?: BotReport[]
}

/**
 * How chips changed hands. `strip` spills knocked chips, `steal` hands them to a blade,
 * `burst` scatters a dead pilot's stack, `bank` moves carried chips into the score
 * and `drone` hands chips a drone collected to its pilot.
 */
export type ChipTransfer = 'strip' | 'steal' | 'burst' | 'bank' | 'drone'

export type ProgressEvent =
  | ({ type: 'pickup'; position: Vec3 } & LootContents)
  | { type: 'supplyArrival' | 'supplyBreak'; position: Vec3 }
  | { type: 'chips'; transfer: ChipTransfer; target: string; source?: string; count: number; position: Vec3; direction?: Vec3 }
  | { type: 'lift'; phase: 'beacon' | 'landed' | 'departed'; position: Vec3; last: boolean }

import type { SecondaryWeapon } from '../../content/weapons/pilot'
import type { EquippableAbility } from '../../content/abilities/pilot'
import type { Vec3 } from '../movement/math'

export const FFA_ROOM = 'bedlock_ffa'
export type BossMode = 'elimination' | 'respawn'
export const ffaRules = {
  duration: 240, countdown: 3, transition: 5, bossDuration: 180, bossRespawnDuration: 120, bossMode: 'elimination' as BossMode, resultDuration: 8,
  bossHealthFloor: 600, bossHealthPerPilot: 450, respawn: 3,
  pickupRadius: 1.35, lootLifetime: 24, pickupGrace: 0.9,
  baseHealth: 100, chipHealth: 10, chipCap: 15,
  startingCredits: 100, killCredits: 50, deathCredits: 25,
  streakCredits: 10, streakCap: 50, bountyThreshold: 3, bountyCredits: 20, bountyCap: 100,
  supplyInterval: 12, supplyLimit: 3, supplyHealth: 60, supplyDescent: 2.5, supplyHeight: 13,
  supplyChipsMin: 2, supplyChipsMax: 4, supplyWeaponChance: 0.65,
  supplyCreditsMin: 25, supplyCreditsMax: 50, supplyHealChance: 0.35, supplyHeal: 40,
}

export type RoundStatus = 'lobby' | 'countdown' | 'live' | 'transition' | 'boss' | 'finished'
export const botDifficulties = ['Easy', 'Normal', 'Hard'] as const
export type BotDifficulty = typeof botDifficulties[number]
export type BotMeleeStyle = 'off' | 'light' | 'mixed'
export interface SoloOptions { seed: number; bots: number; difficulty: BotDifficulty; defensiveStarter?: boolean; botMelee?: BotMeleeStyle; experimentalAbilities?: boolean }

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

export type LootContents = { kind: 'weapon'; weapon: SecondaryWeapon }
  | { kind: 'ability'; ability: EquippableAbility }
  | { kind: 'chip' | 'credits' | 'health'; amount: number }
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
  chips: number
  kills: number
  deaths: number
  streak: number
  bounty: number
}

export interface FfaState {
  experimentalAbilities?: boolean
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
  result?: { winner: 'pilots' | 'mech' | 'draw'; mech: string | null; mechKills: number; damage: Record<string, number> }
  ranking: Rank[]
  pickups: Loot[]
  supplies: SupplyState[]
  deliveries: SupplyDelivery[]
  bots?: BotReport[]
}

export type ProgressEvent =
  | { type: 'pickup'; kind: Exclude<Loot['kind'], 'ability'>; position: Vec3 }
  | { type: 'pickup'; kind: 'ability'; ability: EquippableAbility; position: Vec3 }
  | { type: 'supplyArrival' | 'supplyBreak'; position: Vec3 }
  | { type: 'bounty'; position: Vec3 }
  | { type: 'selection' }

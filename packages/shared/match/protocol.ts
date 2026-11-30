import type { Resource } from '../../content/maps/vesper'
import type { Vec3 } from '../movement/math'

export const MATCH_ROOM = 'vesper_relay'
export const PATRON_HEALTH = 900

export const matchRules = {
  countdown: 8,
  protection: 90,
  awakening: 180,
  collapse: 600,
  suddenDeath: 1200,
  hardLimit: 1800,
  relicStart: 240,
  relicInterval: 60,
  respawn: 8,
  patronSouls: 2,
  killSouls: 60,
  patronBounty: 150,
  repeatKillWindow: 90,
  healDelay: 4,
  healPerSecond: 35,
  repairDelay: 8,
  repairLimit: 300,
  initialRadius: 78,
  finalRadius: 8,
  contraction: 240,
  stormDamage: 22,
}

export type MatchRules = typeof matchRules
export type RoundStatus = 'lobby' | 'countdown' | 'live' | 'finished'
export type MatchPhase = 'Awakening' | 'Escalation' | 'Collapse' | 'Sudden death'
export type ContestantStatus = 'alive' | 'respawning' | 'eliminated' | 'disconnected'

export const botDifficulties = ['Easy', 'Normal', 'Hard'] as const
export type BotDifficulty = typeof botDifficulties[number]

export interface SoloOptions {
  seed: number
  bots: number
  difficulty: BotDifficulty
}

export interface BotReport {
  seat: number
  build: string
  intent: string
  target: number | null
  position: Vec3
  goal: Vec3 | null
  route: { position: Vec3; move: string }[]
  recoveries: number
}

export interface Pickup {
  id: string
  currency: Resource
  amount: number
  position: Vec3
}

export interface MatchSeatState {
  id: string
  seat: number
  connected: boolean
  status: ContestantStatus
  patron: number
  kills: number
  deaths: number
  equipment: readonly string[]
  value: number
  ready: boolean
  bot?: boolean
}

export type MatchEvent =
  | { type: 'patronLost'; seat: number; attacker?: number }
  | { type: 'patronHit'; seat: number }
  | { type: 'eliminated'; seat: number }
  | { type: 'phase'; phase: MatchPhase }
  | { type: 'resource'; currency: Resource; amount: number }

export interface MatchState {
  round: number
  status: RoundStatus
  phase: MatchPhase
  elapsed: number
  countdown: number
  protectedFor: number
  radius: number | null
  winner: number | null
  result: 'survival' | 'limit' | 'draw' | null
  seats: MatchSeatState[]
  pickups: Pickup[]
  shop: 'base' | 'neutral' | null
  healing: boolean
  events: MatchEvent[]
  bots?: BotReport[]
}

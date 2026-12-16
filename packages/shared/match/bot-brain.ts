import type { NavigationNode } from '../../content/maps/navigation'
import { botProfiles as profiles } from '../../content/match/bots'
import type { Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { BotDifficulty, BotMeleeStyle, SupplyState } from './ffa'
import type { RouteStep } from './navigation'
import { seededRandom } from './random'

/** Fighting tendencies. `ideal` is the preferred range, `melee` scales how often the bot reaches for the blade. */
export const styles = {
  duelist: { ideal: 3.2, melee: 1, heavy: 0.5, altitude: 0, pursue: 34 },
  skirmisher: { ideal: 19, melee: 0.3, heavy: 0.15, altitude: 0, pursue: 22 },
  aerial: { ideal: 9, melee: 0.7, heavy: 0.35, altitude: 4.5, pursue: 30 },
  rocketeer: { ideal: 13, melee: 0.3, heavy: 0.2, altitude: 1.5, pursue: 26 },
}
export type BotStyle = keyof typeof styles
const styleOrder: BotStyle[] = ['duelist', 'skirmisher', 'aerial', 'rocketeer']

export interface Contact { id: string; seat: number; point: Vec3; height: number; first: number; seen: number; visible: boolean }

export interface BotBrain {
  readonly seat: number
  readonly random: () => number
  readonly skill: typeof profiles[BotDifficulty]
  readonly meleeStyle: BotMeleeStyle
  readonly style: BotStyle
  readonly contacts: Map<string, Contact>
  route: RouteStep[]
  target?: Contact
  goal?: Vec3
  supply?: SupplyState
  objective?: number | string
  patrol?: Vec3
  side: number
  aimError: number
  pitchError: number
  boostUntil: number
  boostHeld?: boolean
  /** The route graph the plan was made on. A new graph means the terrain changed. */
  topology?: readonly NavigationNode[]
  plannedAt: number
  revision: number
  lastPosition?: Vec3
  stalledAt?: number
  readonly blockedGoals: Map<number | string | Vec3, number>
  recoveries: number
  heavyUntil: number
  parryAt: number
  /** A heavy or lunge seen on an opponent, and when the bot will act on it. */
  seenWindup?: { id: string; at: number; tried: boolean; delay: number; parry: boolean }
  /** The aim the bot has actually turned to; it chases the desired aim at a bounded rate. */
  aim?: { yaw: number; pitch: number }
  /**
   * Air melee reads, each decided once when the bot first sees the situation: stay in a hang and keep swinging or
   * dash out, tech a launch (late, or not at all), and get up early from a knockdown. `key` names the situation.
   */
  reflex?: { key: string; at: number; dash: boolean; side: number }
  /** When the bot last sent its drone out. */
  deployedAt: number
  /** A strike the bot is lining up: when it started aiming, and when it may line up the next. */
  strikeAim?: number
  strikeReadyAt: number
  intent: string
}

export function createBot(seat: number, seed: number, difficulty: BotDifficulty, meleeStyle: BotMeleeStyle = 'mixed'): BotBrain {
  const random = seededRandom(seed ^ Math.imul(seat + 1, 0x4e5b361d))
  const style: BotStyle = meleeStyle === 'off' ? 'skirmisher' : styleOrder[seat % styleOrder.length]
  return {
    seat, random, skill: profiles[difficulty], meleeStyle, style, contacts: new Map(), blockedGoals: new Map(),
    route: [], side: 1, aimError: 0, pitchError: 0, boostUntil: 0,
    plannedAt: 0, revision: -1, recoveries: 0, heavyUntil: 0, parryAt: 0, deployedAt: 0, strikeReadyAt: 0, intent: 'Patrol',
  }
}

export function inBurst(bot: BotBrain, tick: number) {
  return (tick + bot.seat * 13) % (bot.skill.burst + bot.skill.pause) < bot.skill.burst
}

/** Turns the bot's aim toward the desired aim at a bounded rate, so fast movement can outrun its tracking. */
export function trackAim(bot: BotBrain, initial: { yaw: number; pitch: number }, yaw: number, pitch: number, snap: boolean) {
  const current = bot.aim ?? initial
  const limit = bot.skill.track * TICK
  const turn = Math.atan2(Math.sin(yaw - current.yaw), Math.cos(yaw - current.yaw))
  const step = (delta: number) => Math.max(-limit, Math.min(limit, delta * 0.45))
  bot.aim = snap ? { yaw, pitch } : { yaw: current.yaw + step(turn), pitch: current.pitch + step(pitch - current.pitch) }
  return bot.aim
}

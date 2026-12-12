import type { Pilot } from '../combat/combatant'
import { isDead, ticks } from '../combat/rules'
import { getOperator, type Match } from './world'

export const emotes = ['peace', 'hairFlip', 'beckon', 'salute'] as const
export type Emote = typeof emotes[number]
export const emoteCooldown = ticks(1)

export type EmoteAction = Emote | 'stop'
export interface EmoteSession { until: number; revision: number; active: boolean }

export interface EmoteCue {
  id: string
  revision: number
  emote: EmoteAction
}

export function isEmote(value: unknown): value is Emote {
  return emotes.some(emote => emote === value)
}

export function canEmote(status: Match['status'], pilot: Pilot) {
  return (status === 'live' || status === 'final') && !isDead(pilot.vitals) && pilot.movement.grounded
    && Math.hypot(pilot.movement.velocity.x, pilot.movement.velocity.z) < 0.5
}

export function relayEmote(match: Match, sessions: Map<string, EmoteSession>, id: string, message: unknown): EmoteCue | undefined {
  const pilot = getOperator(match, id)
  if (!pilot) return
  const previous = sessions.get(id)
  if (message === 'stop') {
    if (!previous?.active || previous.revision !== pilot.life.revision || match.tick >= previous.until) return
    previous.active = false
    return { id, revision: pilot.life.revision, emote: 'stop' }
  }
  if (!isEmote(message) || previous && match.tick < previous.until || !canEmote(match.status, pilot)) return
  sessions.set(id, { until: match.tick + emoteCooldown, revision: pilot.life.revision, active: true })
  return { id, revision: pilot.life.revision, emote: message }
}

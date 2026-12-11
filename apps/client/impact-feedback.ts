import type { CombatEvent } from '../../packages/shared/combat/combat-input'

export type Hit = Extract<CombatEvent, { type: 'hit' }>
export type ContactPose = 'current' | 'reaction' | 'light' | 'heavy'

export const impactFeedback = {
  hitstop: { weapon: 0.02, light: 0.055, heavy: 0.095, parry: 0.11, deflection: 0.055, ability: [0.04, 0.085], titan: [0.09, 0.15] },
  damageFlash: { weapon: 0.035, light: 0.06, heavy: 0.3, ability: [0.08, 0.1], titan: 0.12, finishing: 0.14 },
  finishingHold: 0.035,
  rearm: 0.075,
  recoveryRate: 24,
  reactionPose: 0.24,
  camera: { light: 1.4, heavy: 3.6, parry: 4.4, deflection: 2, ability: 2.5, titan: 5 },
  confirmationInterval: 0.075,
  damageStackMs: 230,
  confirmation: {
    hit: { priority: 0, visibleMs: 190, animationMs: 90, scale: 1.18, size: 0.13, color: 0xc7fff6 },
    critical: { priority: 1, visibleMs: 260, animationMs: 145, scale: 1.48, size: 0.22, color: 0xffcc70 },
    kill: { priority: 2, visibleMs: 420, animationMs: 185, scale: 1.66, size: 0.24, color: 0xff997b },
    criticalKill: { priority: 3, visibleMs: 460, animationMs: 215, scale: 1.78, size: 0.29, color: 0xffd17b },
  },
  contact: {
    light: { color: 0xffcf8a, size: 0.56, life: 0.185, reach: 0.55, sparks: 3 },
    heavy: { color: 0xffb367, size: 1.18, life: 0.27, reach: 1.1, sparks: 5 },
    deflection: { color: 0xc7fbff, size: 0.64, life: 0.19, reach: 1.25, sparks: 3 },
    ability: { color: 0xffe1ab, size: 0.62, life: 0.29, reach: 0.68, sparks: 4 },
    titan: { color: 0xffba71, size: 1.32, life: 0.32, reach: 1.45, sparks: 6 },
  },
} as const

export type ImpactKind = keyof typeof impactFeedback.camera
export type ConfirmationKind = keyof typeof impactFeedback.confirmation

export function confirmationKind(event: Pick<Hit, 'killed' | 'headshot'>): ConfirmationKind {
  return event.killed ? event.headshot ? 'criticalKill' : 'kill' : event.headshot ? 'critical' : 'hit'
}

export interface ImpactContact {
  kind: ImpactKind
  duration: number
  pose: ContactPose
  target?: string
  targetRevision?: number
}

function scaledDuration([min, max]: readonly [number, number], strength: number, fullStrength: number) {
  return min + (max - min) * Math.min(1, Math.max(0, strength / fullStrength))
}

export function contactFor(event: CombatEvent): ImpactContact | undefined {
  const { hitstop } = impactFeedback
  if (event.type === 'hit') {
    const pose = event.melee ? event.heavy ? 'heavy' : 'light' : 'current'
    const target = { target: event.target, targetRevision: event.targetRevision }
    const strength = event.strength ?? event.amount
    if (event.titan) return { ...target, pose, kind: 'titan',
      duration: scaledDuration(hitstop.titan, strength, 160) + (event.killed ? impactFeedback.finishingHold : 0) }
    if (pose !== 'current') return { ...target, pose, kind: pose, duration: hitstop[pose] + (event.killed ? impactFeedback.finishingHold : 0) }
    if (event.delivery === 'ability') {
      return { ...target, pose, kind: 'ability',
        duration: scaledDuration(hitstop.ability, strength, 75) + (event.killed ? impactFeedback.finishingHold : 0) }
    }
    if (event.delivery === 'weapon') return { ...target, pose, kind: 'light',
      duration: hitstop.weapon + (event.killed ? impactFeedback.finishingHold : 0) }
  }
  if (event.type === 'parry') return { kind: 'parry', duration: hitstop.parry, pose: 'reaction',
    target: event.attacker, targetRevision: event.attackerRevision }
  if (event.type === 'impact' && event.deflection) {
    return { kind: event.deflection.returned ? 'parry' : 'deflection', duration: event.deflection.returned ? hitstop.parry : hitstop.deflection,
      pose: event.deflection.returned ? 'current' : event.deflection.heavy ? 'heavy' : 'light' }
  }
  if (event.type === 'area' && event.authoritative && event.blast === 'cataclysm') {
    return { kind: 'titan', duration: hitstop.titan[0], pose: 'current' }
  }
  return undefined
}

export class ContactHold {
  private pending?: { duration: number; pose: ContactPose; priority: number }
  private remaining = 0
  private rearm = 0
  private activePriority = 0

  request(duration: number, pose: ContactPose, priority = duration) {
    if (duration <= 0 || this.pending && priority <= this.pending.priority
      || this.rearm > 0 && priority <= this.activePriority) return false
    this.pending = { duration, pose, priority }
    return true
  }

  advance(elapsed: number) {
    this.rearm = Math.max(0, this.rearm - elapsed)
    if (this.pending) {
      const { duration, pose, priority } = this.pending
      this.remaining = duration
      this.rearm = Math.max(duration, impactFeedback.rearm)
      this.activePriority = priority
      this.pending = undefined
      return { sample: pose, held: true, elapsed: 0 }
    }
    const consumed = Math.min(this.remaining, elapsed)
    this.remaining -= consumed
    return { sample: undefined, held: this.remaining > 0, elapsed: elapsed - consumed }
  }

  clear() {
    this.pending = undefined
    this.remaining = this.rearm = this.activePriority = 0
  }
}

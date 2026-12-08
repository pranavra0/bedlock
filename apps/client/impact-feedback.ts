import { Vector3 } from 'three'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Vec3 } from '../../packages/shared/movement/math'

export type Hit = Extract<CombatEvent, { type: 'hit' }>
export type ContactPose = 'current' | 'reaction' | 'light' | 'heavy'

export const impactFeedback = {
  hitstop: { weapon: 0.02, light: 0.105, heavy: 0.3, parry: 0.165, deflection: 0.11, ability: [0.12, 0.19], titan: [0.18, 0.23] },
  damageFlash: { weapon: 0.035, light: 0.06, heavy: 0.3, ability: [0.08, 0.1], titan: 0.12, finishing: 0.14 },
  finishingHold: 0.035,
  rearm: 0,
  recoveryRate: 24,
  maxRecoveryDistance: 1.4,
  maxCameraDistance: 0.75,
  maxRepeatedFrameTime: 0.055,
  reactionPose: 0.24,
  camera: { light: 2, heavy: 4.5, parry: 3.5, deflection: 2.5, ability: 3, titan: 5 },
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
  sourcePosition?: Vec3
  targetPosition?: Vec3
}

function scaledDuration([min, max]: readonly [number, number], strength: number, fullStrength: number) {
  return min + (max - min) * Math.min(1, Math.max(0, strength / fullStrength))
}

export function contactFor(event: CombatEvent): ImpactContact | undefined {
  const { hitstop } = impactFeedback
  if (event.type === 'hit') {
    const pose = event.melee ? event.heavy ? 'heavy' : 'light' : 'current'
    const target = { target: event.target, targetRevision: event.targetRevision,
      sourcePosition: event.contact?.source, targetPosition: event.contact?.target }
    const strength = event.strength ?? event.amount
    if (event.titan) return { ...target, pose, kind: 'titan',
      duration: scaledDuration(hitstop.titan, strength, 160) + (event.killed ? impactFeedback.finishingHold : 0) }
    if (pose !== 'current') return { ...target, pose, kind: pose, duration: hitstop[pose] }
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
    return { kind: 'deflection', duration: hitstop.deflection, pose: event.deflection.heavy ? 'heavy' : 'light' }
  }
  if (event.type === 'ability' && event.cue === 'reflect') {
    return { kind: 'deflection', duration: hitstop.deflection, pose: 'current' }
  }
  if (event.type === 'area' && event.authoritative && event.blast === 'cataclysm') {
    return { kind: 'titan', duration: hitstop.titan[0], pose: 'current' }
  }
}

const posePriority = { current: 0, reaction: 1, light: 2, heavy: 2 }

export class ContactHold {
  private pending?: { duration: number; pose: ContactPose }
  private remaining = 0
  private activeDuration = 0
  private repeatFrame = false
  private activePriority = 0

  request(duration: number, pose: ContactPose) {
    if (!duration) return false
    const rank = Math.max(posePriority[pose] * 100, Math.min(100, duration * 1000))
    if (this.remaining > 0 && rank < this.activePriority) return false
    const pending = this.pending
    if (!pending || rank > Math.max(posePriority[pending.pose] * 100, Math.min(100, pending.duration * 1000))) {
      this.pending = { duration, pose }
    }
    return true
  }

  advance(elapsed: number) {
    const sample = this.pending?.pose
    if (this.pending) {
      this.remaining = this.pending.duration
      this.activeDuration = this.pending.duration
      this.activePriority = Math.max(posePriority[this.pending.pose] * 100, Math.min(100, this.pending.duration * 1000))
      this.repeatFrame = true
      this.pending = undefined
      return { sample, held: true, elapsed: 0 }
    }
    const consumed = Math.min(this.remaining, elapsed)
    this.remaining -= consumed
    if (this.remaining <= 0) this.activeDuration = this.activePriority = 0
    // A single contact frame looks like a pose change at a lower refresh rate.
    const repeat = this.repeatFrame && elapsed <= impactFeedback.maxRepeatedFrameTime
    this.repeatFrame = false
    const held = this.remaining > 0 || repeat
    return { sample, held, elapsed: held ? 0 : elapsed - consumed }
  }

  clear() {
    this.pending = undefined
    this.remaining = this.activeDuration = this.activePriority = 0
    this.repeatFrame = false
  }
}

export class ContactAnchor {
  private readonly position = new Vector3()
  private readonly offset = new Vector3()
  private initialized = false

  seed(position: Vec3) {
    this.position.copy(position)
    this.offset.set(0, 0, 0)
    this.initialized = true
  }

  update(position: Vec3, held: boolean, elapsed: number, maxDistance: number) {
    if (held && this.initialized) this.offset.copy(this.position).sub(position).clampLength(0, maxDistance)
    else this.offset.multiplyScalar(Math.exp(-elapsed * impactFeedback.recoveryRate))
    this.initialized = true
    return this.position.copy(position).add(this.offset)
  }

  clear() {
    this.offset.set(0, 0, 0)
    this.initialized = false
  }
}

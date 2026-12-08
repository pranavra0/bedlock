import { Vector3 } from 'three'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Vec3 } from '../../packages/shared/movement/math'

export type Hit = Extract<CombatEvent, { type: 'hit' }>
export type ContactPose = 'current' | 'reaction' | 'light' | 'heavy'

export const impactFeedback = {
  hitstop: { light: 0.085, heavy: 0.14, parry: 0.14, deflection: 0.09, ability: [0.09, 0.14], titan: [0.14, 0.18] },
  rearm: 0.2,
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
    light: { color: 0xffcf8a, size: 0.56, life: 0.105, reach: 0.55, sparks: 3 },
    heavy: { color: 0xffb367, size: 1.05, life: 0.155, reach: 1.1, sparks: 5 },
    deflection: { color: 0xc7fbff, size: 0.64, life: 0.115, reach: 1.25, sparks: 3 },
    ability: { color: 0xffe1ab, size: 0.54, life: 0.11, reach: 0.68, sparks: 3 },
    titan: { color: 0xffba71, size: 1.32, life: 0.17, reach: 1.45, sparks: 5 },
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
    if (event.titan) return { ...target, pose, kind: 'titan', duration: scaledDuration(hitstop.titan, strength, 160) }
    if (pose !== 'current') return { ...target, pose, kind: pose, duration: hitstop[pose] }
    if (event.delivery === 'ability') {
      return { ...target, pose, kind: 'ability', duration: scaledDuration(hitstop.ability, strength, 75) }
    }
    if (event.delivery === 'weapon') return { ...target, pose, kind: 'light', duration: hitstop.light }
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
  private rearm = 0
  private repeatFrame = false

  request(duration: number, pose: ContactPose) {
    if (this.rearm > 0 || !duration) return false
    const pending = this.pending
    if (!pending || duration > pending.duration || duration === pending.duration && posePriority[pose] > posePriority[pending.pose]) {
      this.pending = { duration, pose }
    }
    return true
  }

  advance(elapsed: number) {
    const sample = this.pending?.pose
    if (this.pending) {
      this.remaining = this.pending.duration
      this.rearm = impactFeedback.rearm
      this.repeatFrame = true
      this.pending = undefined
      return { sample, held: true, elapsed: 0 }
    }
    const consumed = Math.min(this.remaining, elapsed)
    this.remaining -= consumed
    this.rearm = Math.max(0, this.rearm - elapsed)
    // A single contact frame looks like a pose change at a lower refresh rate.
    const repeat = this.repeatFrame && elapsed <= impactFeedback.maxRepeatedFrameTime
    this.repeatFrame = false
    const held = this.remaining > 0 || repeat
    return { sample, held, elapsed: held ? 0 : elapsed - consumed }
  }

  clear() {
    this.pending = undefined
    this.remaining = this.rearm = 0
    this.repeatFrame = false
  }
}

export class ContactAnchor {
  private readonly position = new Vector3()
  private readonly offset = new Vector3()
  private initialized = false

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

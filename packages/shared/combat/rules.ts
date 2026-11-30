import { TICK } from '../movement/tuning'

export const combatTuning = {
  health: 300,
  weaponDamage: 12,
  headshotMultiplier: 1.5,
  fireRate: 10,
  magazine: 24,
  reloadTime: 1.8,
  weaponRange: 85,
  falloffStart: 18,
  falloffEnd: 58,
  minimumDamageScale: 0.55,
  hipSpread: 0.014,
  adsSpread: 0.003,
  recoilPerShot: 0.0032,
  recoilLimit: 0.026,
  recoilRecovery: 0.105,
  meleeDamage: 45,
  meleeRange: 2.4,
  meleeCooldown: 0.55,
  heavyDamage: 82,
  heavyRange: 2.7,
  heavyWindup: 0.4,
  heavyCooldown: 0.85,
  parryWindow: 0.24,
  parryCooldown: 0.85,
  parryStagger: 0.85,
  dummyWindup: 0.55,
  dummyCooldown: 1.2,
  dummyDamage: 60,
  droneWindup: 0.65,
  droneCooldown: 1.45,
  droneDamage: 26,
  droneRange: 24,
  respawnTime: 3,
}

export const ticks = (duration: number) => Math.max(0, Math.round(duration / TICK))
export const seconds = (tickCount: number) => Math.max(0, tickCount) * TICK
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
export type DamageType = 'ballistic' | 'spirit' | 'true'
export type StatusKind = 'slow' | 'stun' | 'silence' | 'burn'

export interface Damage {
  source: string
  target: string
  amount: number
  damageType: DamageType
  delivery: 'weapon' | 'melee' | 'ability' | 'status' | 'environment'
  headshot?: boolean
  point?: import('../movement/math').Vec3
  proc?: number
  lineage?: readonly string[]
}

interface Shield {
  source: string
  remaining: number
  until: number
}

export interface Status {
  kind: StatusKind
  source: string
  strength: number
  until: number
  nextTick: number
  interval: number
  stacks: number
  lineage?: readonly string[]
}

export interface VitalsState {
  value: number
  max: number
  respawnAt: number
  lastDamageAt: number
  shields: Shield[]
  statuses: Status[]
}

export class Vitals {
  value: number
  respawnAt = 0
  lastDamageAt = 0
  readonly shields: Shield[] = []
  readonly statuses: Status[] = []

  constructor(public max = combatTuning.health, readonly resistances: Partial<Record<DamageType, number>> = {}) {
    this.value = max
  }

  get dead() { return this.value <= 0 }
  get shield() { return this.shields.reduce((sum, shield) => sum + shield.remaining, 0) }

  snapshot(): VitalsState {
    return {
      value: this.value, max: this.max, respawnAt: this.respawnAt, lastDamageAt: this.lastDamageAt,
      shields: this.shields.map(shield => ({ ...shield })), statuses: this.statuses.map(status => ({ ...status })),
    }
  }

  restore(state: VitalsState) {
    this.value = state.value
    this.max = state.max
    this.respawnAt = state.respawnAt
    this.lastDamageAt = state.lastDamageAt
    this.shields.splice(0, this.shields.length, ...state.shields.map(shield => ({ ...shield })))
    this.statuses.splice(0, this.statuses.length, ...state.statuses.map(status => ({ ...status })))
  }

  reset() {
    this.value = this.max
    this.respawnAt = this.lastDamageAt = 0
    this.shields.length = this.statuses.length = 0
  }

  resize(max: number) {
    if (this.max === max) return
    if (!this.dead) this.value = this.value / this.max * max
    this.max = max
  }

  heal(amount: number) {
    if (!this.dead) this.value = Math.min(this.max, this.value + amount)
  }

  addShield(source: string, amount: number, until: number) {
    const existing = this.shields.find(shield => shield.source === source)
    if (existing) {
      existing.remaining = Math.max(existing.remaining, amount)
      existing.until = Math.max(existing.until, until)
    } else this.shields.push({ source, remaining: amount, until })
    this.shields.sort((a, b) => a.until - b.until)
  }

  addStatus(status: Omit<Status, 'stacks'>, maxStacks = 1) {
    const existing = this.statuses.find(value => value.kind === status.kind && value.source === status.source)
    if (existing) {
      existing.stacks = Math.min(maxStacks, existing.stacks + 1)
      existing.until = Math.max(existing.until, status.until)
      existing.strength = Math.max(existing.strength, status.strength)
      existing.nextTick = Math.min(existing.nextTick, status.nextTick)
    } else this.statuses.push({ ...status, stacks: 1 })
  }

  hasStatus(kind: StatusKind) { return this.statuses.some(status => status.kind === kind) }

  get movementScale() {
    const slow = this.statuses.reduce((value, status) =>
      status.kind === 'slow' ? Math.max(value, status.strength * status.stacks) : value, 0)
    return 1 - clamp(slow, 0, 0.85)
  }

  advance(now: number, periodic: (status: Status) => void) {
    for (let i = this.shields.length - 1; i >= 0; i--) {
      if (this.shields[i].until <= now) this.shields.splice(i, 1)
    }
    for (let i = this.statuses.length - 1; i >= 0; i--) {
      const status = this.statuses[i]
      if (status.until <= now) this.statuses.splice(i, 1)
      else if (status.kind === 'burn' && now >= status.nextTick && !this.dead) {
        status.nextTick += status.interval
        periodic(status)
      }
    }
  }

  damage(damage: Damage, now: number) {
    const resistance = damage.damageType === 'true' ? 0 : this.resistances[damage.damageType] ?? 0
    let remaining = Math.max(0, damage.amount * (1 - clamp(resistance, -1, 0.95)))
    let absorbed = 0
    while (remaining > 0 && this.shields.length) {
      const shield = this.shields[0]
      const used = Math.min(remaining, shield.remaining)
      remaining -= used
      absorbed += used
      shield.remaining -= used
      if (shield.remaining <= 0) this.shields.shift()
    }
    const health = Math.min(this.value, remaining)
    this.value -= health
    if (health + absorbed > 0) {
      this.lastDamageAt = now
      if (this.dead) this.respawnAt = now + ticks(combatTuning.respawnTime)
    }
    return { health, absorbed }
  }
}

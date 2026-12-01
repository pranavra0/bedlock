import { TICK } from '../movement/tuning'
import type { Vec3 } from '../movement/math'

export const combatTuning = {
  health: 100,
  headshotMultiplier: 1.35,
  recoilLimit: 0.026,
  recoilRecovery: 0.105,
  meleeRange: 2.4,
  dummyWindup: 0.55,
  dummyCooldown: 1.2,
  dummyDamage: 30,
  droneWindup: 0.65,
  droneCooldown: 1.45,
  droneDamage: 13,
  droneRange: 24,
  respawnTime: 3,
}

export const ticks = (duration: number) => Math.max(0, Math.round(duration / TICK))
export const seconds = (tickCount: number) => Math.max(0, tickCount) * TICK
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export interface Damage {
  source: string
  target: string
  amount: number
  damageType: 'ballistic' | 'true'
  delivery: 'weapon' | 'ability' | 'melee' | 'environment'
  headshot?: boolean
  heavy?: boolean
  point?: Vec3
}

export interface VitalsState {
  value: number
  max: number
  respawnAt: number
}

export class Vitals implements VitalsState {
  value: number
  respawnAt = 0

  constructor(public max = combatTuning.health) { this.value = max }

  get dead() { return this.value <= 0 }
  snapshot(): VitalsState { return { value: this.value, max: this.max, respawnAt: this.respawnAt } }
  restore(state: VitalsState) {
    this.value = state.value
    this.max = state.max
    this.respawnAt = state.respawnAt
  }

  reset() {
    this.value = this.max
    this.respawnAt = 0
  }

  resize(max: number) {
    if (!this.dead) this.value = Math.min(max, this.value + Math.max(0, max - this.max))
    this.max = max
  }

  heal(amount: number) {
    if (!this.dead) this.value = Math.min(this.max, this.value + amount)
  }

  damage(damage: Damage, now: number) {
    const amount = Math.min(this.value, Math.max(0, damage.amount))
    this.value -= amount
    if (amount && this.dead) this.respawnAt = now + ticks(combatTuning.respawnTime)
    return amount
  }
}

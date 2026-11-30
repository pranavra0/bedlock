import type { Damage, DamageType, StatusKind } from '../combat/rules'
import type { Vec3 } from '../movement/math'

export type Stat = 'maxHealth' | 'staminaCharges' | 'slideFriction' | 'abilityPower' | 'cooldownRate'
export interface StatModifier {
  stat: Stat
  operation: 'add' | 'multiply'
  amount: number
}

export type Effect =
  | { kind: 'scaleDamageWithSpeed'; minSpeed: number; maxSpeed: number; bonus: number }
  | { kind: 'repairPatron'; amount: number }
  | { kind: 'heal'; amount: number; damageFraction?: number }
  | { kind: 'shield'; amount: number; duration: number }
  | { kind: 'teleport'; minimumDistance: number }
  | { kind: 'pull'; acceleration: number; maxSpeed: number; gravityAssist: number; stopDistance: number; duration: number }
  | { kind: 'impulse'; velocity: Vec3 }
  | { kind: 'setVerticalSpeed'; speed: number; untilLanding?: number }
  | { kind: 'onLanding'; duration: number; effects: readonly Effect[] }
  | { kind: 'areaDamage'; radius: number; damage: number; damageType: DamageType; knockback?: number; lift?: number; proc?: number }
  | { kind: 'restoreStamina'; amount: number }
  | { kind: 'modifyCooldown'; seconds: number }
  | { kind: 'status'; status: StatusKind; duration: number; strength: number; maxStacks?: number; interval?: number }

export type EffectTrigger = 'beforeDamage' | 'damageDealt' | 'damageTaken' | 'fire' | 'hit' |
  'headshot' | 'kill' | 'death' | 'reload' | 'jump' | 'dash' | 'slide' | 'land' | 'abilityCast' | 'itemPurchased'

export interface TriggerContext {
  trigger: EffectTrigger
  damage?: Damage
  healthDamage?: number
  shieldDamage?: number
  point?: Vec3
  target?: string
  ability?: string
  item?: string
}

export interface PassiveEffect {
  id: string
  trigger: EffectTrigger
  delivery?: Damage['delivery']
  internalCooldown?: number
  minimumProc?: number
  damageWindow?: { threshold: number; seconds: number }
  effects: readonly Effect[]
}

export interface AbilityDefinition {
  id: string
  cooldown: number
  targetingType: 'self' | 'surface' | 'direction'
  range: number
  castTime: number
  charges: number
  activationRequirements: readonly ('airborne' | 'notMantling')[]
  cancellationRules: readonly ('dash' | 'occluded' | 'land' | 'stun')[]
  effects: readonly Effect[]
  presentation: 'tether' | 'blink' | 'slam' | 'repair' | 'overdrive'
}

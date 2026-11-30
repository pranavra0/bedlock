import { clamp, seconds, ticks } from '../combat/rules'
import { flat, length, minus, vec, type Vec3 } from '../movement/math'
import type { MovementForces } from '../movement/controller'
import type { Loadout } from '../items/loadout'
import type { AbilityDefinition, Effect, TriggerContext } from './definitions'

export type AbilityPresentation = AbilityDefinition['presentation']
export interface EffectHost {
  tick: number
  alive: boolean
  grounded: boolean
  mantling: boolean
  silenced: boolean
  stunned: boolean
  position: Vec3
  center: Vec3
  velocity: Vec3
  surfaceTarget(range: number): Vec3 | undefined
  blinkTarget(range: number): Vec3
  visible(from: Vec3, to: Vec3): boolean
  teleport(point: Vec3): void
  impulse(velocity: Vec3): void
  addShield(source: string, amount: number, duration: number): void
  heal(amount: number): void
  repairPatron(amount: number, commit: boolean): string | undefined
  restoreStamina(amount: number): void
  applyStatus(effect: Extract<Effect, { kind: 'status' }>, context: EffectContext): void
  areaDamage(effect: Extract<Effect, { kind: 'areaDamage' }>, context: EffectContext): void
  abilityEvent(ability: AbilityDefinition, from: Vec3, to: Vec3): void
}

export interface EffectContext {
  item: string
  source: string
  lineage: readonly string[]
  point?: Vec3
  event?: TriggerContext
}

interface Running<T> {
  item: string
  until: number
  value: T
  rules: AbilityDefinition['cancellationRules']
}

interface Pending {
  item: string
  ability: AbilityDefinition
  resolveAt: number
}

type Landing = Running<{ context: EffectContext; effects: readonly Effect[] }>

export interface EffectState {
  cooldowns: [string, number[]][]
  procAt: [string, number][]
  damageHistory: [string, { tick: number; amount: number }[]][]
  landings: Landing[]
  pull?: Running<NonNullable<MovementForces['pull']> & { stopDistance: number }>
  descent?: Running<number>
  pending?: Pending
}

export class EffectRuntime {
  private cooldowns = new Map<string, number[]>()
  private procAt = new Map<string, number>()
  private damageHistory = new Map<string, { tick: number; amount: number }[]>()
  private landings: Landing[] = []
  private pull: EffectState['pull']
  private descent: EffectState['descent']
  private pending: EffectState['pending']

  constructor(private readonly loadout: Loadout, private readonly host: EffectHost) {}

  get tether() { return this.pull?.value.target }
  get diving() { return Boolean(this.descent) }

  snapshot(): EffectState {
    return structuredClone({
      cooldowns: [...this.cooldowns], procAt: [...this.procAt], damageHistory: [...this.damageHistory],
      landings: this.landings, pull: this.pull, descent: this.descent, pending: this.pending,
    })
  }

  restore(state: EffectState) {
    const { cooldowns, procAt, damageHistory, landings, pull, descent, pending } = structuredClone(state)
    this.cooldowns = new Map(cooldowns)
    this.procAt = new Map(procAt)
    this.damageHistory = new Map(damageHistory)
    this.landings = landings
    this.pull = pull
    this.descent = descent
    this.pending = pending
  }

  cooldown(id: string) {
    const ability = this.loadout.catalog.get(id)?.activeAbility
    if (!ability) return 0
    const deadlines = (this.cooldowns.get(ability.id) ?? []).filter(tick => tick > this.host.tick)
    return deadlines.length < ability.charges ? 0 : seconds(Math.min(...deadlines) - this.host.tick)
  }

  clearTransient() {
    this.pull = this.descent = this.pending = undefined
    this.landings.length = 0
    this.damageHistory.clear()
  }

  reset() {
    this.clearTransient()
    this.cooldowns.clear()
    this.procAt.clear()
  }

  prune() {
    const owned = (id: string) => this.loadout.owned.includes(id)
    if (this.pull && !owned(this.pull.item)) this.pull = undefined
    if (this.descent && !owned(this.descent.item)) this.descent = undefined
    if (this.pending && !owned(this.pending.item)) this.pending = undefined
    for (let i = this.landings.length - 1; i >= 0; i--) {
      if (!owned(this.landings[i].item)) this.landings.splice(i, 1)
    }
    for (const key of this.damageHistory.keys()) {
      if (!owned(key.split(':')[0])) this.damageHistory.delete(key)
    }
  }

  trigger(event: TriggerContext) {
    if (event.trigger === 'land') {
      for (const landing of this.landings.splice(0)) {
        if (landing.until >= this.host.tick) {
          this.run(landing.value.effects, { ...landing.value.context, point: event.point })
        }
      }
      this.descent = undefined
      if (this.pull?.rules.includes('land')) this.pull = undefined
    }

    // Snapshot the equipped definitions so effects can emit nested gameplay events safely.
    for (const item of this.loadout.items) {
      for (const passive of item.passiveEffects) {
        const source = item.id + ':' + passive.id
        const damage = event.damage
        const lineage = damage?.lineage ?? []
        const proc = damage?.proc ?? 1
        if (passive.trigger !== event.trigger || lineage.includes(source) || lineage.length >= 8
          || (passive.delivery && damage?.delivery !== passive.delivery)
          || (damage && proc <= 0) || proc < (passive.minimumProc ?? 0)
          || this.host.tick < (this.procAt.get(source) ?? 0)) continue
        if (passive.damageWindow && !this.crossedThreshold(source, passive.damageWindow, (event.healthDamage ?? 0) * proc)) continue
        if (passive.internalCooldown) this.procAt.set(source, this.host.tick + ticks(passive.internalCooldown))
        this.run(passive.effects, { item: item.id, source, lineage: [...lineage, source], point: event.point, event })
      }
    }
  }

  private crossedThreshold(source: string, window: { seconds: number; threshold: number }, amount: number) {
    if (amount <= 0 || !this.host.alive) return false
    const recent = (this.damageHistory.get(source) ?? []).filter(hit => hit.tick > this.host.tick - ticks(window.seconds))
    recent.push({ tick: this.host.tick, amount })
    if (recent.reduce((sum, hit) => sum + hit.amount, 0) >= window.threshold) {
      this.damageHistory.delete(source)
      return true
    }
    this.damageHistory.set(source, recent)
    return false
  }

  activate(slot: number) {
    const id = this.loadout.slots[slot]
    const ability = id ? this.loadout.catalog.get(id)?.activeAbility : undefined
    if (!id || !ability) return 'Equip an ability in this slot.'
    if (this.pending) return 'Already casting.'
    if (this.cooldown(id) > 0) return 'Ability cooling down.'
    const issue = this.requirements(ability)
    if (issue) return issue
    if (ability.castTime > 0) {
      this.pending = { item: id, ability, resolveAt: this.host.tick + ticks(ability.castTime) }
      return undefined
    }
    return this.resolve(id, ability)
  }

  private requirements(ability: AbilityDefinition) {
    if (!this.host.alive) return 'Unavailable while respawning.'
    if (this.host.silenced || this.host.stunned) return 'Abilities disabled.'
    if (ability.activationRequirements.includes('airborne') && this.host.grounded) return 'Jump first to use this ability.'
    if (ability.activationRequirements.includes('notMantling') && this.host.mantling) return 'Finish climbing first.'
  }

  private resolve(item: string, ability: AbilityDefinition) {
    const from = this.host.center
    const point = ability.targetingType === 'surface' ? this.host.surfaceTarget(ability.range)
      : ability.targetingType === 'direction' ? this.host.blinkTarget(ability.range) : this.host.position
    if (!point) return 'Aim at a clear surface in range.'
    const teleport = ability.effects.find(effect => effect.kind === 'teleport')
    if (teleport && length(minus(point, this.host.position)) < teleport.minimumDistance) return 'Path blocked.'
    const repair = ability.effects.find(effect => effect.kind === 'repairPatron')
    if (repair) {
      const issue = this.host.repairPatron(repair.amount, false)
      if (issue) return issue
    }
    const deadlines = (this.cooldowns.get(ability.id) ?? []).filter(tick => tick > this.host.tick)
    const rate = Math.max(0.1, this.loadout.stat('cooldownRate', 1))
    deadlines.push(this.host.tick + ticks(ability.cooldown / rate))
    this.cooldowns.set(ability.id, deadlines)
    const context = { item, source: ability.id, lineage: [ability.id], point }
    this.run(ability.effects, context, ability)
    this.host.abilityEvent(ability, from, ability.targetingType === 'direction'
      ? this.host.center : point)
    this.trigger({ trigger: 'abilityCast', ability: ability.id, item, point })
  }

  advance(dash: boolean) {
    const canceled = (running: Pick<Running<unknown>, 'rules'>) =>
      (dash && running.rules.includes('dash')) || (this.host.stunned && running.rules.includes('stun'))
    if (this.pending) {
      const pending = this.pending
      if (canceled({ rules: pending.ability.cancellationRules })) this.pending = undefined
      else if (pending.resolveAt <= this.host.tick) {
        this.pending = undefined
        const issue = this.requirements(pending.ability) ?? this.resolve(pending.item, pending.ability)
        if (issue) return issue
      }
    }
    if (this.pull && (this.pull.until <= this.host.tick || canceled(this.pull)
      || length(minus(this.host.center, this.pull.value.target)) <= this.pull.value.stopDistance
      || (this.pull.rules.includes('occluded') && !this.host.visible(this.host.center, this.pull.value.target)))) {
      this.pull = undefined
    }
    if (this.descent && (this.descent.until <= this.host.tick || canceled(this.descent))) this.descent = undefined
    for (let i = this.landings.length - 1; i >= 0; i--) {
      if (this.landings[i].until < this.host.tick || canceled(this.landings[i])) this.landings.splice(i, 1)
    }
  }

  movement(): MovementForces { return { pull: this.pull?.value, verticalSpeed: this.descent?.value } }

  private run(effects: readonly Effect[], context: EffectContext, ability?: AbilityDefinition) {
    const { event, point, item, source } = context
    const h = this.host
    const rules = ability?.cancellationRules ?? []
    for (const effect of effects) {
      switch (effect.kind) {
        case 'scaleDamageWithSpeed': {
          if (!event?.damage) break
          const speed = length(flat(h.velocity))
          const fraction = clamp((speed - effect.minSpeed) / Math.max(0.01, effect.maxSpeed - effect.minSpeed), 0, 1)
          event.damage.amount *= 1 + fraction * effect.bonus * (event.damage.proc ?? 1)
          break
        }
        case 'repairPatron':
          h.repairPatron(effect.amount, true)
          break
        case 'heal':
          h.heal(effect.amount + (event?.healthDamage ?? 0) * (effect.damageFraction ?? 0) * (event?.damage?.proc ?? 1))
          break
        case 'shield':
          if (h.alive) h.addShield(source, effect.amount, effect.duration)
          break
        case 'teleport':
          if (point) h.teleport(point)
          break
        case 'pull':
          if (point) this.pull = {
            item, rules, until: h.tick + ticks(effect.duration), value: { ...effect, target: point },
          }
          break
        case 'impulse':
          h.impulse(effect.velocity)
          break
        case 'setVerticalSpeed':
          if (effect.untilLanding) {
            this.descent = { item, rules, until: h.tick + ticks(effect.untilLanding), value: effect.speed }
          } else {
            h.impulse(vec(0, effect.speed - h.velocity.y))
          }
          break
        case 'onLanding':
          this.landings.push({ item, rules, until: h.tick + ticks(effect.duration), value: { effects: effect.effects, context } })
          break
        case 'areaDamage':
          h.areaDamage(effect, { ...context, point: point ?? h.position })
          break
        case 'restoreStamina':
          h.restoreStamina(effect.amount)
          break
        case 'modifyCooldown':
          for (const [id, deadlines] of this.cooldowns) {
            if (id !== source) this.cooldowns.set(id, deadlines.map(deadline => Math.max(h.tick, deadline - ticks(effect.seconds))))
          }
          break
        case 'status':
          h.applyStatus(effect, context)
          break
      }
    }
  }
}


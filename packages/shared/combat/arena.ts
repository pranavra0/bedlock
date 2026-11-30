import RAPIER from '@dimforge/rapier3d-compat'
import { pilotWeapons, rocketTuning, swordTuning, type SecondaryWeapon } from '../../content/weapons/pilot'
import { EffectRuntime, type EffectContext, type EffectHost, type EffectState } from '../effects/runtime'
import type { AbilityDefinition, Effect, TriggerContext } from '../effects/definitions'
import { Loadout, type ItemDefinition, type LoadoutCommand, type LoadoutState } from '../items/loadout'
import { MovementController, type MovementInput, type MovementState } from '../movement/controller'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { pilotMovement } from '../movement/pilot'
import type { Traversal } from '../movement/traversal'
import { AimRig, facingOf, validateAim, type AimInput, type AimState } from './aim'
import { clamp, combatTuning as t, seconds, ticks, Vitals, type Damage, type Status, type VitalsState } from './rules'
import { targetHitboxes, TargetDummy, targetZones, upright, type TargetDefinition } from './targets'
import { activeSlot, copyArsenal, droneMuzzle, freshArsenal, loadedSlot, switchSlot, type PilotCombatState } from './pilot'

export interface CombatInput {
  fire: boolean
  reload: boolean
  melee: boolean
  meleePressed: boolean
  parry: boolean
  abilities: readonly number[]
  switchWeapon?: boolean
  dropWeapon?: boolean
}

export interface ArenaInput {
  movement: MovementInput
  combat: CombatInput
  aim: AimInput
}

interface Trace {
  point: Vec3
  target?: CombatTarget
  headshot: boolean
  surface: boolean
}

export interface CombatPose {
  position: Vec3
  height: number
}

export interface StructureTarget {
  id: string
  position: Vec3
  center: Vec3
  shape: RAPIER.Shape
  health: Vitals
  damageAllowed(attacker: string): boolean
  damaged(damage: Damage, amount: number): void
}

interface CombatTarget {
  id: string
  position: Vec3
  strikeOrigin: Vec3
  health: Vitals
  knockback(velocity: Vec3): void
  peer?: CombatArena
  height?: number
  structure?: StructureTarget
}

export interface ArenaOptions {
  id?: string
  spawnYaw?: number
  spawnPitch?: number
  opponents?: () => readonly CombatArena[]
  rewind?: (opponent: CombatArena) => CombatPose | undefined
  structures?: () => readonly StructureTarget[]
  respawnTicks?: number
  onDeath?: (damage: Damage) => void
  repairPatron?: (amount: number, commit: boolean) => string | undefined
  traversal?: Traversal
  pilot?: boolean
  pilotTuning?: typeof pilotMovement
  dropWeapon?: (weapon: SecondaryWeapon, position: Vec3) => void
  respawnSite?: () => { spawn: Vec3; yaw: number }
}

export interface ArenaState {
  tick: number
  movement: MovementState
  aim: AimInput
  aimRig: AimState
  vitals: VitalsState
  loadout: LoadoutState
  effects: EffectState
  ammo: number
  kills: number
  deaths: number
  recoil: number
  revision: number
  reloadAt: number
  fireAt: number
  fireBufferedUntil: number
  meleeAt: number
  meleeSince: number
  meleeConsumed: boolean
  parryAt: number
  parryUntil: number
  shots: number
  stride: number
  arsenal?: PilotCombatState
  spawnProtectedUntil?: number
  killer?: string
}

export type CombatEvent =
  | { type: 'shot'; from: Vec3; to: Vec3; source: string; surface: boolean }
  | { type: 'melee'; from: Vec3; to: Vec3; source: string; heavy: boolean }
  | { type: 'hit'; point: Vec3; headshot: boolean; killed: boolean; amount: number; target: string }
  | { type: 'hurt'; from: Vec3; amount: number; shield: boolean }
  | { type: 'telegraph'; from: Vec3; source: string; attack: 'rifle' | 'melee' | 'heavy' }
  | { type: 'parry' | 'parried' | 'death' | 'respawn' | 'shield' | 'dash' | 'land' | 'footstep'; point: Vec3 }
  | { type: 'reload'; phase: 'start' | 'finish'; point: Vec3 }
  | { type: 'ability'; id: string; presentation: AbilityDefinition['presentation']; from: Vec3; to: Vec3 }
  | { type: 'abilityDenied'; message: string }
  | { type: 'area'; point: Vec3; radius: number; authoritative?: boolean }

const cut = 0.002
const playerBody = new RAPIER.Cuboid(0.29, 0.61, 0.26)
const playerCrouchBody = new RAPIER.Cuboid(0.29, 0.35, 0.26)
const playerHead = new RAPIER.Cuboid(0.205, 0.2, 0.205)
const rocketShape = new RAPIER.Ball(rocketTuning.sweepRadius)
const swordShape = new RAPIER.Ball(0.17)
const still = vec()

export class CombatArena {
  readonly movement: MovementController
  readonly player = new Vitals()
  readonly targets: TargetDummy[]
  readonly loadout: Loadout
  readonly effects: EffectRuntime
  readonly aimRig = new AimRig()
  ammo = t.magazine
  kills = 0
  deaths = 0
  recoil = 0
  tick = 0
  revision = 0
  private aim: AimInput = { yaw: 0, pitch: -0.07, ads: false, shoulder: 1 }
  private reloadAt = 0
  private fireAt = 0
  private fireBufferedUntil = 0
  private meleeAt = 0
  private meleeSince = 0
  private meleeConsumed = false
  private parryAt = 0
  private parryUntil = 0
  private shots = 0
  private stride = 0
  arsenal?: PilotCombatState
  private slashing = false
  spawnProtectedUntil = 0
  killer?: string

  constructor(
    private readonly world: RAPIER.World,
    private readonly spawn: Vec3,
    definitions: readonly TargetDefinition[],
    items: readonly ItemDefinition[],
    private readonly emit: (event: CombatEvent) => void = () => {},
    sandbox = false,
    private readonly seed = 0x4b39a221,
    private readonly options: ArenaOptions = {},
  ) {
    this.movement = new MovementController(world, spawn,
      options.pilot ? options.pilotTuning ?? pilotMovement : undefined, options.traversal)
    if (options.pilot) {
      this.arsenal = freshArsenal()
      this.player.resize(100)
    }
    this.targets = definitions.map(definition => new TargetDummy(definition))
    for (const target of this.targets) target.reset(0)
    this.loadout = new Loadout(items, sandbox)
    this.effects = new EffectRuntime(this.loadout, this.effectHost())
    this.aim.yaw = this.spawnYaw
    this.aim.pitch = this.spawnPitch
    this.movement.step({ wish: vec(), facing: facingOf(this.spawnYaw), jump: false, dash: false, crouch: false })
  }

  get id() { return this.options.id ?? 'player' }
  get spawnYaw() { return this.options.spawnYaw ?? 0 }
  get spawnPitch() { return this.options.spawnPitch ?? -0.07 }
  get aimInput(): Readonly<AimInput> { return this.aim }
  get weapon() { return this.arsenal && pilotWeapons[activeSlot(this.arsenal).weapon] }
  get reloadRemaining() { return seconds((this.arsenal ? activeSlot(this.arsenal).reloadAt : this.reloadAt) - this.tick) }
  get parrying() { return this.parryUntil > this.tick }
  get parryRemaining() { return seconds(this.parryAt - this.tick) }
  get respawnRemaining() { return seconds(this.player.respawnAt - this.tick) }
  get chargingMelee() { return this.meleeSince > 0 }
  get incomingMelee() {
    const target = this.targets.find(candidate => candidate.behavior === 'sparring' && candidate.strikeAt)
    return target ? {
      remaining: target.strikeAt - this.tick, window: ticks(t.dummyWindup), facing: this.facingAttacker(target.strikeOrigin),
    } : undefined
  }
  get spread() {
    const speed = length(flat(this.movement.velocity))
    const movementSpread = clamp((speed - 1) / 16, 0, 1) * (this.aim.ads ? 0.004 : 0.011)
    const base = this.weapon ? this.weapon.spread * (this.aim.ads ? 0.46 : 1) : this.aim.ads ? t.adsSpread : t.hipSpread
    return base + movementSpread + this.recoil * 0.3
  }

  equipSecondary(weapon: SecondaryWeapon, replace = false) {
    if (!this.arsenal || this.player.dead || this.arsenal.secondary && !replace) return false
    this.arsenal.secondary = loadedSlot(weapon)
    this.ammo = activeSlot(this.arsenal).ammo
    return true
  }

  setPracticeSecondary(weapon?: SecondaryWeapon) {
    if (!this.loadout.sandbox || !this.arsenal) return
    this.arsenal.secondary = weapon && loadedSlot(weapon)
    this.arsenal.active = 'primary'
    this.ammo = this.arsenal.primary.ammo
  }

  shop(command: LoadoutCommand) {
    if (this.arsenal) return { ok: false as const, reason: 'No shop in pilot free-for-all.' }
    const result = this.loadout.apply(command)
    if (result.ok) {
      this.player.resize(this.loadout.stat('maxHealth', t.health))
      this.updateMovementEquipment()
      this.effects.prune()
      for (const item of result.bought) this.effects.trigger({ trigger: 'itemPurchased', item })
    }
    return result
  }

  snapshot(): ArenaState {
    return {
      tick: this.tick, movement: this.movement.getSnapshot(), aim: { ...this.aim }, aimRig: this.aimRig.snapshot(),
      vitals: this.player.snapshot(), loadout: this.loadout.snapshot(), effects: this.effects.snapshot(),
      ammo: this.ammo, kills: this.kills, deaths: this.deaths, recoil: this.recoil, revision: this.revision,
      reloadAt: this.reloadAt, fireAt: this.fireAt, fireBufferedUntil: this.fireBufferedUntil, meleeAt: this.meleeAt,
      meleeSince: this.meleeSince, meleeConsumed: this.meleeConsumed, parryAt: this.parryAt, parryUntil: this.parryUntil,
      shots: this.shots, stride: this.stride, ...(this.arsenal && { arsenal: copyArsenal(this.arsenal),
        spawnProtectedUntil: this.spawnProtectedUntil, killer: this.killer }),
    }
  }

  restore(state: ArenaState) {
    const { tick, movement, aim, aimRig, vitals, loadout, effects, arsenal, ...combat } = state
    this.tick = tick
    this.loadout.restore(loadout)
    this.updateMovementEquipment()
    this.movement.restoreSnapshot(movement)
    this.aim = { ...aim }
    this.aimRig.restore(aimRig)
    this.player.restore(vitals)
    this.effects.restore(effects)
    if (this.arsenal) this.arsenal = arsenal ? copyArsenal(arsenal) : freshArsenal()
    this.slashing = false
    Object.assign(this, combat)
  }

  dispose() { this.world.free() }

  private updateMovementEquipment() {
    const tuning = this.movement.tuning
    this.movement.setEquipment(this.loadout.stat('staminaCharges', tuning.staminaCharges),
      this.loadout.stat('slideFriction', tuning.slideFriction))
  }

  clearBufferedInput() {
    this.meleeSince = this.fireBufferedUntil = 0
    this.meleeConsumed = false
    this.slashing = false
  }

  resetRange() {
    if (!this.loadout.sandbox) return
    this.kills = this.deaths = 0
    this.shots = 0
    this.effects.reset()
    for (const target of this.targets) target.reset(this.tick)
    if (this.arsenal) this.arsenal.projectiles = []
    this.respawn()
  }

  private respawn() {
    this.revision++
    this.player.reset()
    const site = this.options.respawnSite?.()
    this.movement.reset(site?.spawn ?? this.spawn)
    this.aim.yaw = site?.yaw ?? this.spawnYaw
    this.aim.pitch = this.spawnPitch
    this.aimRig.reset(this.aim.shoulder)
    this.ammo = t.magazine
    if (this.arsenal) {
      const secondary = this.arsenal.secondary?.weapon
      this.arsenal = { ...freshArsenal(secondary), projectiles: this.arsenal.projectiles,
        projectileSequence: this.arsenal.projectileSequence }
      this.ammo = this.arsenal.primary.ammo
      this.spawnProtectedUntil = this.tick + ticks(0.8)
      this.killer = undefined
    }
    this.recoil = this.stride = 0
    this.reloadAt = this.fireAt = this.meleeAt = this.parryAt = this.parryUntil = 0
    this.clearBufferedInput()
    this.effects.clearTransient()
    for (const target of this.targets) this.cancelStrike(target)
    this.emit({ type: 'respawn', point: this.movement.position })
  }

  step(input: ArenaInput) {
    this.beginTick()
    if (this.advance(input)) this.resolve(input.combat)
    this.advanceProjectiles()
  }

  beginTick() {
    this.tick++
  }

  advance(input: ArenaInput) {
    this.aim = validateAim(input.aim)
    if (this.tick > this.fireAt + ticks(0.035)) this.recoil = Math.max(0, this.recoil - t.recoilRecovery * TICK)
    for (const target of this.targets) {
      if (target.health.dead && this.tick >= target.health.respawnAt) target.reset(this.tick)
      this.advanceVitals(target.id, target.health)
      target.move(this.tick, this.world, this.movement.collider)
    }
    this.advanceVitals(this.id, this.player)
    if (this.player.dead) {
      if (this.player.respawnAt > 0 && this.tick >= this.player.respawnAt) this.respawn()
      return false
    }

    const { combat } = input
    const m = this.movement
    const grounded = m.grounded
    const mode = m.mode
    const stunned = this.player.hasStatus('stun')
    if (!this.arsenal && !stunned && combat.parry && this.tick >= this.parryAt) {
      this.parryUntil = this.tick + ticks(t.parryWindow)
      this.parryAt = this.tick + ticks(t.parryCooldown)
      this.emit({ type: 'parry', point: this.chest() })
    }
    const movement = { ...input.movement, facing: facingOf(this.aim.yaw), pitch: this.aim.pitch }
    if (stunned) {
      movement.wish = vec()
      movement.dash = movement.jump = movement.jumpHeld = movement.boost = false
    }
    if (this.arsenal) {
      if (stunned) this.clearBufferedInput()
      else this.prepareSword(combat)
    }
    const castIssue = this.effects.advance(movement.dash)
    if (castIssue) this.emit({ type: 'abilityDenied', message: castIssue })
    if (!this.arsenal) {
      for (const slot of new Set(combat.abilities)) {
        const issue = this.effects.activate(slot)
        if (issue) this.emit({ type: 'abilityDenied', message: issue })
      }
    }

    const before = m.position
    m.step(movement, { ...this.effects.movement(), speedScale: this.player.movementScale })
    if (m.position.y < -10) {
      this.applyDamage({ source: 'fall', target: this.id, amount: this.player.max + this.player.shield,
        damageType: 'true', delivery: 'environment', proc: 0 })
      return false
    }
    this.movementEvents(before, grounded, mode)
    this.aimRig.step(m, this.aim, this.recoil)
    return true
  }

  resolve(combat: CombatInput) {
    if (this.player.dead) return
    if (this.arsenal) {
      if (!this.player.hasStatus('stun')) this.resolvePilotCombat(combat, this.arsenal)
    } else this.resolvePlayerCombat(combat, this.player.hasStatus('stun'))
    for (const target of this.targets) {
      if (this.player.dead) break
      if (!target.health.dead && target.behavior !== 'static') this.enemyCombat(target)
    }
  }

  private movementEvents(before: Vec3, grounded: boolean, mode: MovementController['mode']) {
    const { position, grounded: onGround, mode: current } = this.movement
    if (current !== mode) {
      if (current === 'Dash' || current === 'Air dash') {
        this.effects.trigger({ trigger: 'dash', point: position })
        this.emit({ type: 'dash', point: position })
      }
      if (current === 'Boost') this.emit({ type: 'dash', point: position })
      if (current.endsWith('ump')) this.effects.trigger({ trigger: 'jump', point: position })
      if (current === 'Slide') this.effects.trigger({ trigger: 'slide', point: position })
    }
    if (onGround && !grounded && mode !== 'Mantle') {
      this.effects.trigger({ trigger: 'land', point: position })
      this.emit({ type: 'land', point: position })
    }
    if (onGround && (current === 'Run' || current === 'Crouch')) {
      this.stride += length(flat(minus(position, before)))
      if (this.stride >= 2.15) {
        this.stride -= 2.15
        this.emit({ type: 'footstep', point: position })
      }
    }
  }

  private prepareSword(input: CombatInput) {
    const m = this.movement
    this.slashing = false
    if (!input.melee) this.meleeConsumed = false
    if (this.tick < this.meleeAt || m.rocket!.plunge > 0 || m.rocket!.recovery > 0) return
    if (this.meleeSince === 0 && (input.meleePressed || input.melee && !this.meleeConsumed)) {
      this.meleeSince = this.tick
    }
    if (!this.meleeSince) return
    if (input.melee && !m.grounded) {
      if (this.tick - this.meleeSince < ticks(swordTuning.windup)) return
      if (m.startPlunge()) {
        this.meleeSince = 0
        this.meleeAt = this.tick + ticks(swordTuning.repeat)
        this.meleeConsumed = true
        this.emit({ type: 'telegraph', from: this.chest(), source: this.id, attack: 'heavy' })
        return
      }
    }
    this.meleeSince = 0
    this.meleeAt = this.tick + ticks(swordTuning.repeat)
    this.meleeConsumed = input.melee
    m.swordBrake()
    this.slashing = true
  }

  private resolvePilotCombat(input: CombatInput, arsenal: PilotCombatState) {
    const point = this.chest()
    const now = this.tick
    let slot = activeSlot(arsenal)
    if (slot.reloadAt && now >= slot.reloadAt) {
      slot.ammo = pilotWeapons[slot.weapon].magazine
      slot.reloadAt = 0
      this.emit({ type: 'reload', phase: 'finish', point })
    }
    if (input.dropWeapon && arsenal.secondary) {
      const weapon = arsenal.secondary.weapon
      arsenal.secondary = undefined
      arsenal.active = 'primary'
      arsenal.switchUntil = now + ticks(0.2)
      this.options.dropWeapon?.(weapon, this.movement.position)
    } else if (input.switchWeapon) switchSlot(arsenal, now)
    slot = activeSlot(arsenal)
    this.ammo = slot.ammo
    if (this.movement.plunged) this.pilotPlunge(point)
    if (this.slashing) this.pilotSlash(point)
    if (this.slashing || this.meleeSince || this.movement.rocket!.plunge > 0 || this.movement.rocket!.recovery > 0) return

    if (input.fire) this.fireBufferedUntil = now + ticks(0.08)
    const firing = this.fireBufferedUntil >= now
    const weapon = pilotWeapons[slot.weapon]
    if ((input.reload || firing && !slot.ammo && now >= slot.fireAt) && slot.ammo < weapon.magazine && !slot.reloadAt) {
      slot.reloadAt = now + ticks(weapon.reload)
      this.emit({ type: 'reload', phase: 'start', point })
    }
    if (firing && slot.ammo > 0 && !slot.reloadAt && now >= slot.fireAt && now >= arsenal.switchUntil) {
      this.ammo = --slot.ammo
      slot.fireAt = now + ticks(1 / weapon.rate)
      this.fireAt = slot.fireAt
      this.fireBufferedUntil = 0
      this.pilotFire(point, arsenal)
    }
  }

  private pilotSlash(origin: Vec3) {
    const { direction } = this.aimRig.pose(this.movement, this.movement.position, this.aim, this.recoil)
    const reach = swordTuning.reach
    const targets = this.combatTargets()
    const struck = new Set<string>()
    // Sweep a thick blade across the aim arc. Geometry wins ties with the blade.
    for (let index = -4; index <= 4; index++) {
      const angle = index * Math.PI / 24
      const ray = vec(direction.x * Math.cos(angle) + direction.z * Math.sin(angle), direction.y,
        direction.z * Math.cos(angle) - direction.x * Math.sin(angle))
      const wall = this.world.castShape(origin, upright, ray, swordShape, 0, reach, true,
        undefined, undefined, this.movement.collider)
      for (const target of targets) {
        if (target.health.dead || struck.has(target.id) || !this.visible(origin, target.strikeOrigin)) continue
        if (this.sweepTarget(swordShape, origin, ray, target, wall?.time_of_impact ?? reach) === undefined) continue
        struck.add(target.id)
        this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
          amount: swordTuning.damage, damageType: 'true', delivery: 'melee' })
      }
    }
    this.emit({ type: 'melee', from: origin, to: plus(origin, scale(direction, this.wallDistance(origin, direction, reach))),
      source: this.id, heavy: false })
  }

  private pilotPlunge(chest: Vec3) {
    const point = this.movement.position
    this.emit({ type: 'melee', from: chest, to: point, source: this.id, heavy: true })
    this.emit({ type: 'area', point, radius: swordTuning.radius })
    for (const target of this.combatTargets()) {
      const distance = length(minus(target.position, point))
      if (target.health.dead || distance >= swordTuning.radius || !this.visible(chest, target.strikeOrigin)) continue
      this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
        amount: swordTuning.plungeDamage * (1 - distance / swordTuning.radius), damageType: 'true', delivery: 'melee' })
    }
  }

  private resolvePlayerCombat(input: CombatInput, stunned: boolean) {
    const now = this.tick
    const point = this.chest()
    if (this.reloadAt && now >= this.reloadAt) {
      this.ammo = t.magazine
      this.reloadAt = 0
      this.effects.trigger({ trigger: 'reload', point })
      this.emit({ type: 'reload', phase: 'finish', point })
    }
    if (stunned) {
      this.clearBufferedInput()
      return
    }
    if (input.fire) this.fireBufferedUntil = now + ticks(0.08)
    const firing = this.fireBufferedUntil >= now
    if ((input.reload || (firing && this.ammo === 0 && now >= this.fireAt)) && this.ammo < t.magazine && !this.reloadAt) {
      this.reloadAt = now + ticks(t.reloadTime)
      this.emit({ type: 'reload', phase: 'start', point })
    }
    if ((input.meleePressed || input.melee) && now >= this.meleeAt && !this.meleeSince && !this.meleeConsumed) {
      this.meleeSince = now
      if (input.melee) this.emit({ type: 'telegraph', from: point, source: this.id, attack: 'heavy' })
    }
    if (this.meleeSince) {
      const heavy = now - this.meleeSince >= ticks(t.heavyWindup)
      if (!input.melee || heavy) {
        this.meleeSince = 0
        this.meleeAt = now + ticks(heavy ? t.heavyCooldown : t.meleeCooldown)
        this.meleeConsumed = input.melee
        const aim = this.aimRig.pose(this.movement, this.movement.position, this.aim, this.recoil)
        this.melee(point, aim.direction, heavy)
        return
      }
    } else if (!input.melee) {
      this.meleeConsumed = false
    }
    if (firing && this.ammo > 0 && !this.reloadAt && !this.meleeSince && now >= this.fireAt) {
      this.ammo--
      this.fireAt = now + ticks(1 / t.fireRate)
      this.fireBufferedUntil = 0
      this.fire(point)
    }
  }

  private chest() {
    return plus(this.movement.position, vec(0, this.movement.height * 0.74))
  }

  private pilotFire(chest: Vec3, arsenal: PilotCombatState) {
    const weapon = pilotWeapons[activeSlot(arsenal).weapon]
    const m = this.movement
    const aim = this.aimRig.pose(m, m.position, this.aim, this.recoil)
    const muzzle = droneMuzzle(m.position, m.height, aim.facing)
    const barrel = minus(muzzle, chest)
    const targets = this.combatTargets(weapon.delivery === 'hitscan')
    const clearance = this.trace(chest, unit(barrel), length(barrel), targets)
    const blocked = clearance.surface || clearance.target
    const intended = this.trace(aim.origin, aim.direction, weapon.range, targets)
    const delta = minus(intended.point, muzzle)
    const from = blocked ? chest : muzzle
    const direction = blocked ? unit(barrel) : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
    const spread = this.spread
    this.recoil = Math.min(t.recoilLimit, this.recoil + weapon.recoil * (this.aim.ads ? 0.68 : 1))
    if (weapon.delivery === 'rocket') {
      const heading = blocked ? direction : this.spreadDirection(direction, spread)
      arsenal.projectiles.push({ id: ++arsenal.projectileSequence, position: from, direction: heading, distance: 0 })
      this.emit({ type: 'shot', from, to: plus(from, scale(heading, 0.7)), source: this.id, surface: false })
      return
    }
    for (let pellet = 0; pellet < weapon.pellets; pellet++) {
      const trace = blocked ? clearance : this.trace(from, this.spreadDirection(direction, spread), weapon.range, targets)
      if (pellet < 3) this.emit({ type: 'shot', from, to: trace.point, source: this.id, surface: trace.surface })
      if (!trace.target) continue
      const distance = length(minus(trace.point, from))
      const falloff = clamp((distance - weapon.falloff) / (weapon.range - weapon.falloff), 0, 1)
      this.applyDamage({ source: this.id, target: trace.target.id, delivery: 'weapon', damageType: 'ballistic',
        amount: weapon.damage * (1 - falloff * 0.55) * (trace.headshot ? 1.35 : 1),
        headshot: trace.headshot, point: trace.point })
    }
  }

  advanceProjectiles() {
    if (!this.arsenal?.projectiles.length) return
    const targets = this.combatTargets()
    const step = rocketTuning.speed * TICK
    this.arsenal.projectiles = this.arsenal.projectiles.filter(rocket => {
      const travel = Math.min(step, pilotWeapons.launcher.range - rocket.distance)
      const { position, direction } = rocket
      const wall = this.world.castShape(position, upright, direction, rocketShape, 0, travel, true,
        undefined, undefined, this.movement.collider)
      let closest = wall?.time_of_impact ?? travel
      let victim: CombatTarget | undefined
      for (const target of targets) {
        if (target.health.dead) continue
        const time = this.sweepTarget(rocketShape, position, direction, target, closest)
        if (time === undefined || time >= closest) continue
        closest = time
        victim = target
      }
      rocket.position = plus(position, scale(direction, closest))
      rocket.distance += closest
      if (victim || wall || travel < step) {
        this.rocketBlast(rocket.position, targets, victim)
        return false
      }
      return true
    })
  }

  private sweepTarget(shape: RAPIER.Shape, origin: Vec3, direction: Vec3, target: CombatTarget, distance: number) {
    const sweep = (hitbox: RAPIER.Shape, center: Vec3) => shape.castShape(origin, upright, direction,
      hitbox, plus(target.position, center), upright, still, 0, distance, true)?.time_of_impact ?? Infinity
    const crouched = (target.height ?? this.movement.tuning.standingHeight) < this.movement.tuning.standingHeight
    const impact = target.structure ? sweep(target.structure.shape, target.structure.center)
      : target.height === undefined ? Math.min(...targetZones.map((zone, i) => sweep(targetHitboxes[i], zone.center)))
        : Math.min(sweep(crouched ? playerCrouchBody : playerBody, vec(0, crouched ? 0.41 : 0.75)),
          sweep(playerHead, vec(0, target.height - 0.2)))
    return impact <= distance ? impact : undefined
  }

  private rocketBlast(point: Vec3, targets: readonly CombatTarget[], direct?: CombatTarget) {
    const { radius, selfScale, impulse } = rocketTuning
    this.emit({ type: 'area', point, radius, authoritative: true })
    const center = this.chest()
    const self: CombatTarget = { id: this.id, position: this.movement.position, strikeOrigin: center, health: this.player,
      knockback: push => this.movement.impulse(push) }
    for (const target of [...targets, self]) {
      const hit = target === direct
      const offset = minus(target.strikeOrigin, point)
      const distance = length(offset)
      if (target.health.dead || !hit && (distance >= radius || !this.visible(point, target.strikeOrigin))) continue
      const strength = hit ? 1 : 1 - distance / radius
      this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
        amount: pilotWeapons.launcher.damage * strength * (target === self ? selfScale : 1),
        damageType: 'ballistic', delivery: 'weapon' })
      if (!target.health.dead) target.knockback(scale(plus(unit(offset), vec(0, 0.42)), impulse * strength))
    }
  }

  private fire(chest: Vec3) {
    const aim = this.aimRig.pose(this.movement, this.movement.position, this.aim, this.recoil)
    const right = vec(-aim.facing.z, 0, aim.facing.x)
    const barrel = plus(scale(right, 0.32), scale(aim.facing, 0.46))
    const muzzle = plus(chest, barrel)
    const targets = this.combatTargets(true)
    const blocked = this.trace(chest, unit(barrel), length(barrel), targets)
    const intended = this.trace(aim.origin, aim.direction, t.weaponRange, targets)
    const delta = minus(intended.point, muzzle)
    const ahead = dot(delta, aim.direction) > cut
    const from = blocked.surface || blocked.target || !ahead ? chest : muzzle
    const direction = this.spreadDirection(ahead && from === muzzle ? unit(delta) : aim.direction)
    const trace = blocked.surface || blocked.target ? blocked : this.trace(from, direction, t.weaponRange, targets)
    this.recoil = Math.min(t.recoilLimit, this.recoil + t.recoilPerShot * (this.aim.ads ? 0.68 : 1))
    this.emit({ type: 'shot', from, to: trace.point, source: this.id, surface: trace.surface })
    this.effects.trigger({ trigger: 'fire', point: from })
    if (!trace.target) return
    const distance = length(minus(trace.point, from))
    const falloff = clamp((distance - t.falloffStart) / (t.falloffEnd - t.falloffStart), 0, 1)
    this.applyDamage({ source: this.id, target: trace.target.id, delivery: 'weapon', damageType: 'ballistic',
      amount: t.weaponDamage * (1 - falloff * (1 - t.minimumDamageScale))
        * (trace.headshot ? t.headshotMultiplier : 1),
      headshot: trace.headshot, point: trace.point })
  }

  private spreadDirection(forward: Vec3, spread = this.spread) {
    let bits = (this.seed + Math.imul(++this.shots, 0x9e3779b9)) | 0
    bits ^= bits >>> 16
    bits = Math.imul(bits, 0x21f0aaad)
    bits ^= bits >>> 15
    bits = Math.imul(bits, 0x735a2d97)
    bits ^= bits >>> 15
    const angle = (bits >>> 16) / 65536 * Math.PI * 2
    const radius = Math.sqrt((bits & 0xffff) / 65536) * spread
    const side = unit(vec(-forward.z, 0, forward.x))
    if (length(side) < cut) return forward
    const up = vec(side.y * forward.z - side.z * forward.y, side.z * forward.x - side.x * forward.z,
      side.x * forward.y - side.y * forward.x)
    return unit(plus(forward, plus(scale(side, Math.cos(angle) * radius), scale(up, Math.sin(angle) * radius))))
  }

  private melee(origin: Vec3, direction: Vec3, heavy: boolean) {
    let closest = heavy ? t.heavyRange : t.meleeRange
    let victim: CombatTarget | undefined
    let end = plus(origin, scale(direction, this.wallDistance(origin, direction, Math.min(1.5, closest))))
    for (const target of this.combatTargets()) {
      if (target.health.dead) continue
      const delta = minus(target.strikeOrigin, origin)
      const distance = length(delta)
      if (distance >= closest || (distance > cut && dot(unit(delta), direction) < 0.59)
        || !this.visible(origin, target.strikeOrigin)) continue
      victim = target
      closest = distance
      end = target.strikeOrigin
    }
    this.emit({ type: 'melee', from: origin, to: end, source: this.id, heavy })
    if (victim) {
      const defender = victim.peer
      if (defender?.parrying && defender.facingAttacker(origin)) {
        defender.parryUntil = 0
        this.status(this.player, 'stun', defender.id, t.parryStagger, 1)
        this.movement.impulse(plus(scale(unit(flat(minus(origin, end))), 3), vec(0, 0.8)))
        defender.emit({ type: 'parried', point: origin })
        return
      }
      this.applyDamage({ source: this.id, target: victim.id, amount: heavy ? t.heavyDamage : t.meleeDamage,
        damageType: 'true', delivery: 'melee', point: end })
      if (heavy && !victim.health.dead) victim.knockback(plus(scale(unit(flat(minus(end, origin))), 5.5), vec(0, 2)))
    }
  }

  private enemyCombat(target: TargetDummy) {
    if (target.health.hasStatus('stun')) {
      this.cancelStrike(target)
      return
    }
    const chest = this.chest()
    const origin = target.strikeOrigin
    const delta = minus(chest, origin)
    const distance = length(delta)
    const rifle = target.behavior === 'drone'
    const inReach = distance <= (rifle ? t.droneRange : t.meleeRange) && this.visible(origin, chest)
    if (!target.strikeAt) {
      if (this.tick < target.readyAt || !inReach) return
      target.strikeAt = this.tick + ticks(rifle ? t.droneWindup : t.dummyWindup)
      target.aimPoint = rifle ? plus(chest, scale(this.movement.velocity, 0.12)) : undefined
      this.emit({ type: 'telegraph', source: target.id, from: origin, attack: rifle ? 'rifle' : 'melee' })
      return
    }
    if (this.tick < target.strikeAt) return
    const aim = target.aimPoint
    this.cancelStrike(target)
    target.readyAt = this.tick + ticks(rifle ? t.droneCooldown : t.dummyCooldown)
    if (rifle && aim) {
      this.enemyShot(target, aim)
    } else if (inReach) {
      this.emit({ type: 'melee', from: origin, to: chest, heavy: false, source: target.id })
      if (this.parrying && this.facingAttacker(origin)) {
        this.parryUntil = 0
        target.readyAt += ticks(t.parryStagger)
        this.status(target.health, 'stun', this.id, t.parryStagger, 1)
        target.knockback(plus(scale(unit(flat(delta)), -3), vec(0, 0.8)))
        this.emit({ type: 'parried', point: origin })
      } else {
        this.applyDamage({ source: target.id, target: this.id, amount: t.dummyDamage, damageType: 'true',
          delivery: 'melee', point: chest })
      }
    }
  }

  private enemyShot(target: TargetDummy, aim: Vec3) {
    const from = target.strikeOrigin
    const dir = unit(minus(aim, from))
    if (length(dir) < cut) return
    const ray = new RAPIER.Ray(from, dir)
    const max = t.droneRange + 2
    const trace = this.trace(from, dir, max, this.targets, target.id)
    let distance = length(minus(trace.point, from))
    const playerHit = this.castPlayer(ray, this.movement, distance)
    if (playerHit) distance = playerHit.distance
    const point = ray.pointAt(distance)
    this.emit({ type: 'shot', from, to: point, source: target.id, surface: !playerHit && trace.surface })
    const victim = playerHit ? this.id : trace.target?.id
    const headshot = playerHit ? playerHit.headshot : trace.headshot
    if (victim) this.applyDamage({ source: target.id, target: victim, damageType: 'ballistic', delivery: 'weapon',
      amount: t.droneDamage * (headshot ? t.headshotMultiplier : 1), headshot, point })
  }

  private cancelStrike(target: TargetDummy) {
    target.strikeAt = 0
    target.aimPoint = undefined
  }

  private facingAttacker(origin: Vec3) {
    return dot(facingOf(this.aim.yaw), unit(minus(origin, this.chest()))) >= 0.15
  }

  private status(vitals: Vitals, kind: Status['kind'], source: string, duration: number, strength: number,
    maxStacks = 1, interval = 1, lineage?: readonly string[]) {
    const step = Math.max(1, ticks(interval))
    vitals.addStatus({ kind, source, strength, until: this.tick + ticks(duration),
      nextTick: this.tick + step, interval: step, lineage }, maxStacks)
  }

  private advanceVitals(target: string, vitals: Vitals) {
    vitals.advance(this.tick, status => this.applyDamage({
      source: status.source.split(':')[0], target, amount: status.strength * status.stacks,
      delivery: 'status', damageType: 'spirit', proc: 0, lineage: status.lineage,
    }))
  }

  environmentDamage(source: string, amount: number) {
    this.applyDamage({ source, target: this.id, amount, damageType: 'true', delivery: 'environment', proc: 0 })
  }

  hasClearPath(from: Vec3, to: Vec3) { return this.visible(from, to) }

  groundPosition(position: Vec3, depth: number) {
    const from = plus(position, vec(0, 0.3))
    const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(from, vec(0, -1)), depth, false,
      undefined, undefined, this.movement.collider)
    if (!hit || hit.normal.y < 0.65) return
    return plus(from, vec(0, 0.12 - hit.timeOfImpact))
  }

  private applyDamage(damage: Damage) {
    const self = damage.target === this.id
    const target = self ? undefined : this.combatTargets().find(candidate => candidate.id === damage.target)
    const vitals = self ? this.player : target?.health
    if (!vitals || vitals.dead || (target?.structure && !target.structure.damageAllowed(damage.source))) return
    const receiver = self ? this : target?.peer
    if (receiver && damage.delivery !== 'environment' && receiver.spawnProtectedUntil > this.tick) return
    const playerDealt = damage.source === this.id && !self
    const point = damage.point ?? target?.strikeOrigin ?? this.chest()
    const context: Omit<TriggerContext, 'trigger'> = { damage, point, target: damage.target }
    if (playerDealt) this.effects.trigger({ ...context, trigger: 'beforeDamage' })
    if (target?.structure && damage.delivery === 'weapon') damage.amount *= 0.65
    const result = vitals.damage(damage, this.tick)
    const killed = vitals.dead
    const amount = result.health + result.absorbed
    if (amount <= 0) return
    if (target?.structure) {
      target.structure.damaged(damage, amount)
      this.emit({ type: 'hit', point, headshot: false, killed, amount, target: damage.target })
      return
    }
    const confirmed = { ...context, healthDamage: result.health, shieldDamage: result.absorbed }
    if (playerDealt) {
      this.effects.trigger({ ...confirmed, trigger: 'hit' })
      if (damage.headshot) this.effects.trigger({ ...confirmed, trigger: 'headshot' })
      this.effects.trigger({ ...confirmed, trigger: 'damageDealt' })
      this.emit({ type: 'hit', point, headshot: Boolean(damage.headshot), killed, amount, target: damage.target })
      if (killed) {
        this.kills++
        this.effects.trigger({ ...confirmed, trigger: 'kill' })
      }
    }
    if (target instanceof TargetDummy && killed) this.cancelStrike(target)
    if (receiver) {
      const from = playerDealt ? this.chest()
        : this.combatTargets().find(candidate => candidate.id === damage.source)?.strikeOrigin ?? point
      receiver.damageTaken(confirmed, from, point, killed)
    }
  }

  private damageTaken(confirmed: Omit<TriggerContext, 'trigger'> & { healthDamage: number; shieldDamage: number },
    from: Vec3, point: Vec3, killed: boolean) {
    const { healthDamage, shieldDamage } = confirmed
    this.effects.trigger({ ...confirmed, trigger: 'damageTaken' })
    this.emit({ type: 'hurt', from, amount: healthDamage + shieldDamage, shield: !healthDamage })
    if (killed) {
      if (this.arsenal) this.killer = confirmed.damage?.source
      if (this.options.respawnTicks !== undefined) this.player.respawnAt = this.tick + this.options.respawnTicks
      this.deaths++
      this.effects.trigger({ ...confirmed, trigger: 'death' })
      this.effects.clearTransient()
      if (confirmed.damage) this.options.onDeath?.(confirmed.damage)
      this.emit({ type: 'death', point })
    }
  }

  private combatTargets(rewind = false): readonly CombatTarget[] {
    if (!this.options.opponents) return this.targets
    const peers = this.options.opponents().map((peer): CombatTarget => {
      const { position, height } = (rewind && this.options.rewind?.(peer)) || peer.movement
      return {
        id: peer.id, health: peer.player, position, height, strikeOrigin: plus(position, vec(0, height * 0.74)),
        knockback: velocity => peer.movement.impulse(velocity), peer,
      }
    })
    const structures = (this.options.structures?.() ?? []).map((structure): CombatTarget => ({
      id: structure.id, health: structure.health, position: structure.position,
      strikeOrigin: plus(structure.position, vec(0, 1.32)), structure, knockback: () => {},
    }))
    return [...peers, ...structures]
  }

  private castPlayer(ray: RAPIER.Ray, { position, height }: CombatPose, limit: number) {
    const crouched = height < this.movement.tuning.standingHeight
    const body = (crouched ? playerCrouchBody : playerBody)
      .castRay(ray, plus(position, vec(0, crouched ? 0.41 : 0.75)), upright, limit, true)
    const head = playerHead.castRay(ray, plus(position, vec(0, height - 0.2)), upright, limit, true)
    if (head >= 0 && head < limit && (body < 0 || head < body)) return { distance: head, headshot: true }
    if (body >= 0 && body < limit) return { distance: body, headshot: false }
  }

  private trace(origin: Vec3, direction: Vec3, range: number, targets: readonly CombatTarget[], ignore?: string): Trace {
    const ray = new RAPIER.Ray(origin, direction)
    const wall = this.world.castRay(ray, range, true, undefined, undefined, this.movement.collider)
    let distance = wall?.timeOfImpact ?? range
    let hit: CombatTarget | undefined
    let headshot = false
    for (const target of targets) {
      if (target.health.dead || target.id === ignore) continue
      if (target.structure) {
        const { shape, center } = target.structure
        const impact = shape.castRay(ray, plus(target.position, center), upright, distance, true)
        if (impact >= 0 && impact < distance) {
          distance = impact
          hit = target
          headshot = false
        }
        continue
      }
      if (target.height !== undefined) {
        const playerHit = this.castPlayer(ray, { position: target.position, height: target.height }, distance)
        if (playerHit) {
          distance = playerHit.distance
          headshot = playerHit.headshot
          hit = target
        }
        continue
      }
      for (const [i, zone] of targetZones.entries()) {
        const impact = targetHitboxes[i].castRay(ray, plus(target.position, zone.center), upright, distance, true)
        if (impact >= 0 && impact < distance) {
          distance = impact
          hit = target
          headshot = zone.headshot
        }
      }
    }
    return { target: hit, headshot, surface: Boolean(wall && !hit), point: ray.pointAt(distance) }
  }

  private wallDistance(origin: Vec3, direction: Vec3, distance: number) {
    return this.world.castRay(new RAPIER.Ray(origin, direction), distance, true,
      undefined, undefined, this.movement.collider)?.timeOfImpact ?? distance
  }

  private visible(from: Vec3, to: Vec3) {
    const delta = minus(to, from)
    const distance = length(delta)
    return distance < cut || this.wallDistance(from, unit(delta), distance) >= distance - 0.04
  }

  private surfaceTarget(range: number) {
    const { direction, origin } = this.aimRig.pose(this.movement, this.movement.position, this.aim, this.recoil)
    const from = this.chest()
    const rayDistance = range + length(minus(origin, from))
    const hit = this.world.castRay(new RAPIER.Ray(origin, direction), rayDistance, true,
      undefined, undefined, this.movement.collider)
    if (!hit) return
    const point = plus(origin, scale(direction, hit.timeOfImpact))
    const distance = length(minus(point, from))
    if (distance >= 1.5 && distance <= range && this.visible(from, point)) return point
  }

  private areaDamage(effect: Extract<Effect, { kind: 'areaDamage' }>, context: EffectContext) {
    const point = context.point ?? this.movement.position
    const origin = plus(point, vec(0, 0.28))
    this.emit({ type: 'area', point, radius: effect.radius })
    for (const target of this.combatTargets()) {
      if (target.health.dead || length(minus(target.position, point)) > effect.radius
        || !this.visible(origin, target.strikeOrigin)) continue
      const amount = effect.damage * this.loadout.stat('abilityPower', 1)
      this.applyDamage({ source: this.id, target: target.id, amount, damageType: effect.damageType, delivery: 'ability',
        proc: effect.proc ?? 0, lineage: context.lineage, point: target.strikeOrigin })
      if (!target.health.dead && effect.knockback) {
        const direction = unit(flat(minus(target.position, point)))
        target.knockback(plus(scale(direction, effect.knockback), vec(0, effect.lift ?? 0)))
      }
    }
  }

  private effectHost(): EffectHost {
    const arena = this
    const { movement: m, player } = this
    return {
      get tick() { return arena.tick },
      get alive() { return !player.dead },
      get grounded() { return m.grounded },
      get mantling() { return m.mantling },
      get silenced() { return player.hasStatus('silence') },
      get stunned() { return player.hasStatus('stun') },
      get position() { return m.position },
      get center() { return arena.chest() },
      get velocity() { return m.velocity },
      surfaceTarget: range => this.surfaceTarget(range),
      blinkTarget: range => m.blinkDestination(this.aimRig.pose(m, m.position, this.aim, this.recoil).direction, range),
      visible: (from, to) => this.visible(from, to),
      teleport: point => {
        this.revision++
        m.reposition(point)
      },
      impulse: velocity => m.impulse(velocity),
      addShield: (source, amount, duration) => {
        player.addShield(source, amount, this.tick + ticks(duration))
        this.emit({ type: 'shield', point: m.position })
      },
      heal: amount => player.heal(amount),
      repairPatron: (amount, commit) => arena.options.repairPatron?.(amount, commit),
      restoreStamina: amount => { m.stamina = Math.min(m.staminaCapacity, m.stamina + amount) },
      applyStatus: (effect, context) => {
        const victim = this.combatTargets().find(target => target.id === context.event?.target)
        const vitals = victim?.health ?? player
        this.status(vitals, effect.status, this.id + ':' + context.source, effect.duration, effect.strength,
          effect.maxStacks, effect.interval, context.lineage)
      },
      areaDamage: (effect, context) => this.areaDamage(effect, context),
      abilityEvent: (ability, from, to) => this.emit({
        type: 'ability', id: ability.id, presentation: ability.presentation, from, to,
      }),
    }
  }
}

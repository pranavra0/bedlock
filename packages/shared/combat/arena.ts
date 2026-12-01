import { acceptLaunch, freshGuard, freshRecovery, launchTuning, parryTuning, type GuardState, type RecoveryState } from './recovery'
import { bankStep, bounce, reflect } from './trajectory'
import RAPIER from '@dimforge/rapier3d-compat'
import { pilotWeapons, rocketTuning, swordTuning, type PilotWeapon, type SecondaryWeapon } from '../../content/weapons/pilot'
import { MovementController, type MovementInput, type MovementState } from '../movement/controller'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { pilotMovement } from '../movement/pilot'
import { mechMovement } from '../movement/mech'
import { AimRig, directionOf, facingOf, validateAim, type AimInput, type AimState } from './aim'
import { clamp, combatTuning as t, seconds, ticks, Vitals, type Damage, type VitalsState } from './rules'
import { targetHitboxes, TargetDummy, targetZones, upright, type TargetDefinition } from './targets'
import { activeSlot, copyArsenal, droneMuzzle, freshArsenal, loadedSlot, switchSlot, type MechProjectile, type PilotCombatState, type PilotProjectile } from './pilot'
import { abilityIds, isAbilitySlot, pilotAbilities, type Ability, type AbilityOfKind } from '../../content/abilities/pilot'
import { copyAbilities, easyCastPoint, freshAbilities, freshCastStats, meteorDamage, type AbilityProjectile, type AbilityState, type EasyCastAbility, type EasyCastTarget,
  type BouncePad, type CastRejection, type CastSolution, type GravityField, type MirrorBarrier, type KnockdownMark, type ProjectileAbility } from './abilities'

export interface CombatInput {
  fire: boolean
  reload: boolean
  melee: boolean
  meleePressed: boolean
  parryPressed?: boolean
  switchWeapon?: boolean
  dropWeapon?: boolean
  abilitySlot?: number
  abilityTarget?: string
  abilityAim?: AimInput
  expectedAbility?: Ability
  replaceAbility?: boolean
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
  damaged(damage: Damage): void
}

interface CombatTarget {
  id: string
  position: Vec3
  strikeOrigin: Vec3
  health: Vitals
  knockback(velocity: Vec3): void
  peer?: CombatArena
  height?: number
  mech?: boolean
  structure?: StructureTarget
}

export interface ArenaOptions {
  id?: string
  spawnYaw?: number
  spawnPitch?: number
  opponents?: () => readonly CombatArena[]
  rewind?: (opponent: CombatArena) => CombatPose | undefined
  structures?: () => readonly StructureTarget[]
  externalPads?: () => readonly BouncePad[]
  externalFields?: () => readonly GravityField[]
  respawnTicks?: number
  onDeath?: (damage: Damage) => void
  externalAimTargets?: () => readonly EasyCastTarget[]
  experimentalCombat?: boolean
  defensiveStarter?: boolean
  pilotTuning?: typeof pilotMovement
  dropWeapon?: (weapon: SecondaryWeapon, position: Vec3) => void
  respawnSite?: () => { spawn: Vec3; yaw: number }
  canDamage?: (source: string, target: string) => boolean
  onDamaged?: (damage: Damage, amount: number) => void
}

interface SwordSwing {
  start: number
  direction: Vec3
  struck: string[]
  heavy?: boolean
}

export interface ArenaState {
  tick: number
  movement: MovementState
  aim: AimInput
  aimRig: AimState
  vitals: VitalsState
  kills: number
  deaths: number
  recoil: number
  revision: number
  fireAt: number
  fireBufferedUntil: number
  meleeAt: number
  meleeBufferedUntil: number
  swordSwing?: SwordSwing
  meleeSince: number
  meleeConsumed: boolean
  shots: number
  stride: number
  arsenal: PilotCombatState
  abilities?: AbilityState
  mechRockets?: MechProjectile[]
  spawnProtectedUntil: number
  killer?: string
  role: 'pilot' | 'mech'
  guard?: GuardState
  recovery?: RecoveryState
  attackLockUntil?: number
}

export type CombatEvent =
  | { type: 'shot'; from: Vec3; to: Vec3; source: string; surface: boolean; weapon: PilotWeapon }
  | { type: 'melee'; from: Vec3; to: Vec3; source: string; heavy: boolean }
  | { type: 'hit'; point: Vec3; headshot: boolean; killed: boolean; amount: number; target: string; melee?: boolean; heavy?: boolean }
  | { type: 'parry'; point: Vec3; source: string; attacker: string; heavy: boolean; direction: Vec3 }
  | { type: 'rebound'; point: Vec3; direction: Vec3 }
  | { type: 'launch'; point: Vec3; target: string; direction: Vec3 }
  | { type: 'hurt'; from: Vec3; amount: number }
  | { type: 'telegraph'; from: Vec3; source: string; attack: 'rifle' | 'melee' | 'heavy' }
  | { type: 'impact' | 'death' | 'respawn' | 'boost' | 'land'; point: Vec3 }
  | { type: 'footstep'; point: Vec3; heavy?: boolean }
  | { type: 'reload'; phase: 'start' | 'finish'; point: Vec3 }
  | { type: 'area'; point: Vec3; radius: number; authoritative?: boolean }
  | { type: 'ability'; ability: Ability; cue: 'cast' | 'charge' | 'impact' | 'reflect' | 'marked' | 'knockdown' | 'bounce';
      source: string; point: Vec3; to?: Vec3; radius?: number; duration?: number }

const cut = 0.002
const playerBody = new RAPIER.Cuboid(0.29, 0.61, 0.26)
const playerCrouchBody = new RAPIER.Cuboid(0.29, 0.35, 0.26)
const playerHead = new RAPIER.Cuboid(0.205, 0.2, 0.205)
const mechBody = new RAPIER.Cuboid(2.05, 3.15, 1.65)
const mechCannonShape = new RAPIER.Ball(0.28)
const rocketShape = new RAPIER.Ball(rocketTuning.sweepRadius)
const mechRocketRadius = 0.16
const mechRocketShape = new RAPIER.Ball(mechRocketRadius)
const abilityShapes = new Map(abilityIds.flatMap(ability => {
  const definition = pilotAbilities[ability]
  return definition.kind === 'projectile' ? [[ability, new RAPIER.Ball(definition.radius)] as const] : []
}))
const bankNearShape = new RAPIER.Ball(pilotAbilities.bankShot.radius + 0.65)
const railNearShape = new RAPIER.Ball(pilotAbilities.rail.radius + 0.65)
const swordShape = new RAPIER.Ball(swordTuning.sweepRadius)
const slashAngles = Array.from({ length: 9 }, (_, index) => (index / 4 - 1) * swordTuning.halfArc)
  .map(angle => ({ sin: Math.sin(angle), cos: Math.cos(angle) }))
const still = vec()

export class CombatArena {
  readonly movement: MovementController
  readonly player = new Vitals()
  readonly targets: TargetDummy[]
  readonly aimRig = new AimRig()
  kills = 0
  deaths = 0
  recoil = 0
  tick = 0
  revision = 0
  private aim: AimInput = { yaw: 0, pitch: -0.07, ads: false, shoulder: 1 }
  private fireAt = 0
  private fireBufferedUntil = 0
  private meleeAt = 0
  private meleeSince = 0
  private meleeConsumed = false
  private shots = 0
  private stride = 0
  private impactAt = 0
  arsenal = freshArsenal()
  abilities: AbilityState
  mechRockets: MechProjectile[] = []
  private meteorImpact?: { point: Vec3; damage: number }
  private meleeBufferedUntil = 0
  private swordSwing?: SwordSwing
  guard = freshGuard()
  recovery = freshRecovery()
  private attackLockUntil = 0
  spawnProtectedUntil = 0
  killer?: string
  role: 'pilot' | 'mech' = 'pilot'

  constructor(
    private readonly world: RAPIER.World,
    private readonly spawn: Vec3,
    definitions: readonly TargetDefinition[],
    private readonly emit: (event: CombatEvent) => void = () => {},
    private readonly practice = false,
    private readonly seed = 0x4b39a221,
    private readonly options: ArenaOptions = {},
  ) {
    this.abilities = freshAbilities(options.defensiveStarter)
    this.movement = new MovementController(world, spawn, options.pilotTuning ?? pilotMovement)
    this.targets = definitions.map(definition => new TargetDummy(definition))
    this.aim.yaw = this.spawnYaw
    this.aim.pitch = this.spawnPitch
    this.movement.step({ wish: vec(), facing: facingOf(this.spawnYaw), jump: false, crouch: false })
  }

  get id() { return this.options.id ?? 'player' }
  get spawnYaw() { return this.options.spawnYaw ?? 0 }
  get spawnPitch() { return this.options.spawnPitch ?? -0.07 }
  get aimInput(): Readonly<AimInput> { return this.aim }
  get weapon() { return pilotWeapons[activeSlot(this.arsenal).weapon] }
  get ammo() { return activeSlot(this.arsenal).ammo }
  get reloadRemaining() { return seconds(activeSlot(this.arsenal).reloadAt - this.tick) }
  get respawnRemaining() { return seconds(this.player.respawnAt - this.tick) }
  get chargingMelee() { return this.meleeSince > 0 }
  get guarding() { return !this.player.dead && this.tick < this.guard.until }
  get recovering() { return this.tick < this.recovery.until }
  get knockedDown() { return this.tick < this.abilities.knockedDownUntil }
  get knockdownAvailableAt() { return Math.max(this.spawnProtectedUntil, this.recovery.resistUntil, (this.abilities.mark?.at ?? -1) + 1) }
  get propulsionScale() { return this.knockedDown ? this.movement.tuning.propulsionResistance
    : this.recovering ? launchTuning.steering : 1 }
  get mirror(): MirrorBarrier | undefined {
    const until = this.abilities.mirrorUntil
    if (this.player.dead || this.tick >= until) return
    const direction = directionOf(this.aim.yaw, this.aim.pitch)
    return { until, direction, point: plus(this.chest(), scale(direction, pilotAbilities.mirror.offset)) }
  }
  get spread() {
    const speed = length(flat(this.movement.velocity))
    const movementSpread = clamp((speed - 1) / 16, 0, 1) * (this.aim.ads ? 0.004 : 0.011)
    const base = this.weapon.spread * (this.aim.ads ? 0.46 : 1)
    return base + movementSpread + this.recoil * 0.3
  }

  equipSecondary(weapon: SecondaryWeapon) {
    if (this.player.dead || this.arsenal.secondary) return false
    this.arsenal.secondary = loadedSlot(weapon)
    return true
  }

  setPracticeSecondary(weapon?: SecondaryWeapon) {
    if (this.practice) this.setSecondary(weapon)
  }

  setSecondary(weapon?: SecondaryWeapon) {
    this.arsenal.secondary = weapon && loadedSlot(weapon)
    this.arsenal.active = 'primary'
  }

  abilityRemaining(ability: Ability) { return seconds((this.abilities.readyAt[ability] ?? 0) - this.tick) }

  equipAbility(ability: Ability, replace?: number) {
    if (this.role !== 'pilot' || this.abilities.slots.includes(ability)) return false
    const empty = this.abilities.slots.indexOf(null)
    const slot = empty >= 0 ? empty : replace
    if (!isAbilitySlot(slot)) return false
    this.abilities.slots[slot] = ability
    const { acquired } = this.abilities.stats
    acquired[ability] = (acquired[ability] ?? 0) + 1
    return true
  }

  setPracticeAbility(slot: number, ability: Ability | null) {
    if (!this.practice || !isAbilitySlot(slot)) return
    const previous = ability && this.abilities.slots.indexOf(ability)
    if (typeof previous === 'number' && previous >= 0) this.abilities.slots[previous] = this.abilities.slots[slot]
    this.abilities.slots[slot] = ability
  }

  clearAbilityEffects(clearProjectiles: boolean) {
    this.abilities.rail = this.abilities.field = this.abilities.pad = undefined
    this.abilities.padReadyAt = {}
    for (const target of this.targets) target.mark = undefined
    this.abilities.mark = this.abilities.dash = this.abilities.landing = this.abilities.rejection = undefined
    this.abilities.mirrorUntil = this.abilities.knockedDownUntil = 0
    this.meteorImpact = undefined
    this.movement.cancelPlunge()
    this.guard = freshGuard()
    this.recovery = freshRecovery()
    this.attackLockUntil = 0
    if (clearProjectiles) {
      this.abilities.projectiles = []
      this.mechRockets = []
    }
  }

  resetForPhase() {
    this.clearBufferedInput()
    this.clearAbilityEffects(true)
    this.abilities.readyAt = {}
    this.arsenal.projectiles = []
    this.arsenal.switchUntil = 0
    this.arsenal.primary.fireAt = this.arsenal.primary.reloadAt = 0
    if (this.arsenal.secondary) this.arsenal.secondary.fireAt = this.arsenal.secondary.reloadAt = 0
    this.recoil = this.stride = this.fireAt = this.meleeAt = this.impactAt = 0
  }

  snapshot(): ArenaState {
    return {
      tick: this.tick, movement: this.movement.getSnapshot(), aim: { ...this.aim }, aimRig: this.aimRig.snapshot(),
      vitals: this.player.snapshot(), kills: this.kills, deaths: this.deaths, recoil: this.recoil, revision: this.revision,
      fireAt: this.fireAt, fireBufferedUntil: this.fireBufferedUntil, meleeAt: this.meleeAt,
      meleeBufferedUntil: this.meleeBufferedUntil,
      swordSwing: this.swordSwing && { ...this.swordSwing, struck: [...this.swordSwing.struck] },
      meleeSince: this.meleeSince, meleeConsumed: this.meleeConsumed, shots: this.shots, stride: this.stride,
      guard: { ...this.guard }, recovery: { ...this.recovery }, attackLockUntil: this.attackLockUntil,
      arsenal: copyArsenal(this.arsenal), abilities: copyAbilities(this.abilities),
      mechRockets: this.mechRockets.map(rocket => ({ ...rocket })),
      spawnProtectedUntil: this.spawnProtectedUntil, killer: this.killer, role: this.role,
    }
  }

  restore(state: ArenaState) {
    const { tick, movement, aim, aimRig, vitals, arsenal, abilities, mechRockets, killer, role, swordSwing, meleeBufferedUntil, guard, recovery, attackLockUntil, ...combat } = state
    this.tick = tick
    this.setRole(role ?? 'pilot')
    this.movement.restoreSnapshot(movement)
    this.aim = { ...aim }
    this.aimRig.restore(aimRig)
    this.player.restore(vitals)
    this.arsenal = copyArsenal(arsenal)
    this.abilities = abilities ? copyAbilities(abilities) : freshAbilities()
    this.mechRockets = mechRockets?.map(rocket => ({ ...rocket })) ?? []
    this.meteorImpact = undefined
    this.killer = killer
    this.swordSwing = swordSwing && { ...swordSwing, struck: [...swordSwing.struck] }
    this.meleeBufferedUntil = meleeBufferedUntil ?? 0
    this.guard = guard ? { ...guard } : freshGuard()
    this.recovery = recovery ? { ...recovery } : freshRecovery()
    this.attackLockUntil = attackLockUntil ?? 0
    Object.assign(this, combat)
  }

  setRole(role: 'pilot' | 'mech') {
    if (this.role === role) return
    this.role = role
    if (role === 'mech') this.aim.ads = false
    this.movement.setProfile(role === 'mech' ? mechMovement : pilotMovement)
  }

  setAim(aim: AimInput) {
    this.aim = validateAim(aim)
    if (this.role === 'mech') this.aim.ads = false
    this.aimRig.reset(this.aim.shoulder)
  }

  dispose() { this.world.free() }

  clearBufferedInput() {
    this.meleeSince = this.meleeBufferedUntil = this.fireBufferedUntil = 0
    this.meleeConsumed = false
    this.swordSwing = undefined
  }

  resetRange() {
    if (!this.practice) return
    this.kills = this.deaths = this.shots = 0
    for (const target of this.targets) target.reset(this.tick)
    this.arsenal.projectiles = []
    this.clearAbilityEffects(true)
    this.abilities.readyAt = {}
    this.abilities.stats = freshCastStats()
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
    this.arsenal = { ...freshArsenal(this.arsenal.secondary?.weapon), projectiles: this.arsenal.projectiles,
      projectileSequence: this.arsenal.projectileSequence }
    this.spawnProtectedUntil = this.tick + ticks(0.8)
    this.killer = undefined
    this.recoil = this.stride = this.fireAt = this.meleeAt = this.impactAt = 0
    this.clearBufferedInput()
    this.clearAbilityEffects(false)
    for (const target of this.targets) this.cancelStrike(target)
    this.emit({ type: 'respawn', point: this.movement.position })
  }

  step(input: ArenaInput) {
    this.beginTick()
    if (this.advance(input)) {
      this.collectMelee()?.()
      this.resolve(input.combat)
    }
    this.advanceProjectiles()
  }

  beginTick() {
    this.tick++
  }

  advance(input: ArenaInput) {
    this.meteorImpact = undefined
    this.aim = validateAim(input.aim)
    if (this.role === 'mech') this.aim.ads = false
    if (this.tick > this.fireAt + ticks(0.035)) this.recoil = Math.max(0, this.recoil - t.recoilRecovery * TICK)
    for (const target of this.targets) {
      if (target.health.dead && this.tick >= target.health.respawnAt) target.reset(this.tick)
      target.move(this.tick, this.world, this.movement.collider)
    }
    if (this.player.dead) {
      if (this.player.respawnAt > 0 && this.tick >= this.player.respawnAt) this.respawn()
      return false
    }

    const { combat } = input
    const m = this.movement
    const grounded = m.grounded
    const mode = m.mode
    const movement = { ...input.movement, facing: facingOf(this.aim.yaw), pitch: this.aim.pitch }
    if (this.role === 'pilot') {
      if (combat.parryPressed) this.prepareParry()
      this.prepareSword(combat)
    }
    const swing = this.swordSwing
    let lunge = swing && this.tick - swing.start < (swing.heavy ? swordTuning.heavyLungeTicks : swordTuning.lungeTicks)
      ? scale(unit(flat(swing.direction)), (swing.heavy ? swordTuning.heavyLunge : swordTuning.lunge)
        * (grounded || swing.heavy ? 1 : 0.72)) : undefined
    const dash = this.abilities.dash
    if (dash) {
      const steer = length(movement.wish) ? movement.wish : dash.direction
      dash.direction = unit(plus(dash.direction, scale(steer, 0.035)))
      const distance = Math.min(dash.distance, pilotAbilities.rift.range * TICK / pilotAbilities.rift.duration)
      const available = m.displacementDistance(dash.direction, distance)
      lunge = scale(dash.direction, available)
      dash.distance -= available
      movement.boost = false
      if (available < distance - cut || dash.distance < cut || this.tick >= dash.until) {
        this.abilities.dash = undefined
        if (available >= distance - cut) this.receiveImpulse(scale(dash.direction, pilotAbilities.rift.exitSpeed))
      }
    }
    const before = m.position
    const rebound = this.options.experimentalCombat && this.recovery.canRebound && this.tick < this.recovery.resistUntil
    m.step(movement, lunge, this.propulsionScale, this.recovering ? launchTuning.steering : 1, this.fieldForce(), rebound)
    if (m.wallRebound) {
      this.recovery.canRebound = false
      this.emit({ type: 'rebound', point: this.chest(), direction: m.wallRebound })
    }
    if (m.position.y < -10) {
      this.applyDamage({ source: 'fall', target: this.id, amount: this.player.max,
        damageType: 'true', delivery: 'environment' })
      return false
    }
    this.movementEvents(before, grounded, mode)
    this.tryBouncePad(before)
    if (m.plunged && this.role === 'pilot') {
      this.meteorImpact = { point: m.position, damage: meteorDamage(m.plungeDrop) }
      if (movement.jumpHeld || movement.jump) {
        m.rocket.recovery = 0
        this.receiveImpulse(vec(0, 11), false, true)
      }
    }
    this.abilities.landing = m.rocket.plunge > 0 ? m.plungeLanding() : undefined
    this.aimRig.step(m, this.aim, this.recoil)
    return true
  }

  collectMelee() {
    if (!this.player.dead && this.role === 'pilot' && this.swordSwing) return this.pilotSlash(this.chest(), this.swordSwing)
  }

  resolve(combat: CombatInput) {
    if (this.player.dead) return
    this.advanceMark()
    if (this.role === 'mech') return
    this.resolveAbilities(combat)
    this.resolvePilotCombat(combat, this.arsenal)
    for (const target of this.targets) {
      if (this.player.dead) break
      if (!target.health.dead && target.behavior !== 'static') this.enemyCombat(target)
    }
  }

  private movementEvents(before: Vec3, grounded: boolean, mode: MovementController['mode']) {
    const { position, grounded: onGround, mode: current } = this.movement
    if (current === 'Boost' && current !== mode) this.emit({ type: 'boost', point: position })
    if (onGround && !grounded) this.emit({ type: 'land', point: position })
    if (onGround && (current === 'Run' || current === 'Crouch')) {
      this.stride += length(flat(minus(position, before)))
      if (this.stride >= 2.15) {
        this.stride -= 2.15
        this.emit({ type: 'footstep', point: position, heavy: this.role === 'mech' })
      }
    }
  }

  private prepareParry() {
    if (this.tick < this.guard.readyAt || this.attacksBlocked || this.swordSwing || this.abilities.dash
      || this.movement.rocket.plunge > 0) return
    this.meleeSince = this.meleeBufferedUntil = this.fireBufferedUntil = 0
    this.guard = { until: this.tick + ticks(parryTuning.active), readyAt: this.tick + ticks(parryTuning.cooldown),
      attackAt: this.tick + ticks(parryTuning.attackDelay), successTick: -1 }
  }

  private canParry(source: Vec3) {
    return this.role === 'pilot' && (this.guarding || this.guard.successTick === this.tick)
      && dot(facingOf(this.aim.yaw), unit(flat(minus(source, this.chest())))) >= Math.cos(parryTuning.halfArc)
  }

  private parrySuccess() {
    if (this.guard.successTick === this.tick) return
    this.guard = { until: this.tick, readyAt: this.tick + ticks(parryTuning.successCooldown),
      attackAt: this.tick, successTick: this.tick }
  }

  private get attacksBlocked() {
    return this.tick < Math.max(this.guard.attackAt, this.attackLockUntil)
  }

  private prepareSword(input: CombatInput) {
    const m = this.movement
    if (this.swordSwing && this.tick >= this.swordSwing.start
      + ticks(this.swordSwing.heavy ? swordTuning.heavyActive : swordTuning.active)) {
      if (this.swordSwing.heavy && !this.swordSwing.struck.length) {
        this.attackLockUntil = this.tick + ticks(swordTuning.heavyWhiff)
      }
      this.swordSwing = undefined
    }
    if (!input.melee) this.meleeConsumed = false
    if (input.meleePressed) this.meleeBufferedUntil = this.tick + ticks(swordTuning.buffer)
    if (this.attacksBlocked || this.abilities.dash || this.tick < this.meleeAt || m.rocket.plunge > 0 || m.rocket.recovery > 0) return
    if (!this.meleeSince) {
      if (this.meleeBufferedUntil < this.tick && !(input.melee && !this.meleeConsumed)) return
      this.meleeBufferedUntil = 0
      this.meleeSince = this.tick
      if (input.melee) {
        this.emit({ type: 'telegraph', from: this.chest(), source: this.id, attack: 'heavy' })
      }
    }
    if (input.melee) {
      if (this.tick - this.meleeSince < ticks(swordTuning.windup)) return
      this.meleeSince = 0
      this.meleeAt = this.tick + ticks(swordTuning.repeat)
      this.meleeConsumed = true
      const pitch = clamp(this.aim.pitch, -0.35, 0.35)
      const direction = plus(scale(facingOf(this.aim.yaw), Math.cos(pitch)), vec(0, Math.sin(pitch)))
      this.swordSwing = { start: this.tick, direction, struck: [], heavy: true }
      return
    }
    this.meleeSince = 0
    this.meleeAt = this.tick + ticks(swordTuning.repeat)
    this.meleeConsumed = input.melee
    m.swordBrake()
    const verticalLimit = m.grounded ? 0.42 : 0.92
    const pitch = clamp(this.aim.pitch, -verticalLimit, verticalLimit)
    const direction = plus(scale(facingOf(this.aim.yaw), Math.cos(pitch)), vec(0, Math.sin(pitch)))
    this.swordSwing = { start: this.tick, direction, struck: [] }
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
    // Slashes and melee windup can overlap gunfire. A heavy lunge briefly owns
    // the attack animation, but does not pause the authoritative simulation.

    if (input.fire) this.fireBufferedUntil = now + ticks(0.08)
    const firing = !this.attacksBlocked && this.fireBufferedUntil >= now
    const weapon = pilotWeapons[slot.weapon]
    if ((input.reload || firing && !slot.ammo && now >= slot.fireAt) && slot.ammo < weapon.magazine && !slot.reloadAt) {
      slot.reloadAt = now + ticks(weapon.reload)
      this.emit({ type: 'reload', phase: 'start', point })
    }
    if (firing && slot.ammo > 0 && !slot.reloadAt && now >= slot.fireAt && now >= arsenal.switchUntil) {
      slot.ammo--
      slot.fireAt = now + ticks(1 / weapon.rate)
      this.fireAt = slot.fireAt
      this.fireBufferedUntil = 0
      this.pilotFire(point, arsenal)
    }
  }

  private pilotSlash(origin: Vec3, swing: SwordSwing) {
    const reach = swing.heavy ? swordTuning.heavyReach : swordTuning.reach
    const targets = this.combatTargets().filter(target => !target.health.dead && !swing.struck.includes(target.id)
      && length(flat(minus(target.position, origin))) <= reach + (target.mech ? 2.6 : 0.85)
      && (!target.peer || this.tick >= target.peer.spawnProtectedUntil)
      && (!this.options.canDamage || this.options.canDamage(this.id, target.id))
      && this.visible(origin, target.strikeOrigin))
    let direction = swing.direction
    let best = 0.91
    // A small pull inside the frontal cone helps connect during a fast pass.
    // It changes the blade aim only. The lunge follows the same input on both peers.
    for (const target of targets) {
      const offset = minus(target.strikeOrigin, origin)
      if (length(offset) > reach + 0.45) continue
      const towards = unit(offset)
      const alignment = dot(swing.direction, towards)
      if (alignment <= best) continue
      best = alignment
      direction = unit(plus(scale(swing.direction, 0.68), scale(towards, 0.32)))
    }
    if (this.tick === swing.start) {
      this.emit({ type: 'melee', from: origin, to: plus(origin, scale(direction, this.wallDistance(origin, direction, reach))),
        source: this.id, heavy: Boolean(swing.heavy) })
    }
    if (!targets.length) return
    const contacts = new Map<CombatTarget, Vec3>()
    for (const { sin, cos } of slashAngles) {
      const ray = vec(direction.x * cos + direction.z * sin, direction.y, direction.z * cos - direction.x * sin)
      const wall = this.world.castShape(origin, upright, ray, swordShape, 0, reach, true,
        undefined, undefined, this.movement.collider)
      for (const target of targets) {
        if (contacts.has(target)) continue
        const impact = this.sweepTarget(swordShape, origin, ray, target, reach)
        if (impact === undefined || wall && impact >= wall.time_of_impact) continue
        contacts.set(target, plus(origin, scale(ray, impact)))
      }
    }
    const ordered = [...contacts].sort(([a], [b]) => a.id.localeCompare(b.id))
      .map(([target, point]) => ({ target, point, guarded: target.peer?.canParry(origin) }))
    return () => {
      let countered = false
      for (const { target, point, guarded } of ordered) {
        if (!guarded || countered) continue
        const defender = target.peer!
        defender.parrySuccess()
        this.swordSwing = undefined
        const away = unit(flat(minus(origin, defender.chest())))
        const launch = unit(plus(away, vec(0, swing.heavy ? 0.23 : 0.63)))
        if (swing.heavy) this.attackLockUntil = this.tick + ticks(parryTuning.heavyStagger)
        this.receiveImpulse(scale(launch, swing.heavy ? parryTuning.heavyShove : parryTuning.lightLaunch), true)
        defender.emit({ type: 'parry', point, source: defender.id, attacker: this.id, heavy: Boolean(swing.heavy), direction: launch })
        countered = true
      }
      for (const { target, point, guarded } of ordered) {
        if (guarded || target.health.dead) continue
        swing.struck.push(target.id)
        this.applyDamage({ source: this.id, target: target.id, point,
          amount: swing.heavy ? swordTuning.heavyDamage : swordTuning.damage, damageType: 'true',
          delivery: 'melee', heavy: swing.heavy })
        if (target.health.dead) continue
        const away = swing.heavy ? swing.direction : unit(flat(minus(target.strikeOrigin, origin)))
        const launch = unit(plus(away, vec(0, swing.heavy ? 0.42 : 0.17)))
        this.abilityImpulse(target, scale(launch, swing.heavy ? swordTuning.heavyPush : swordTuning.lightPush), Boolean(swing.heavy))
      }
    }
  }

  private chest() {
    return plus(this.movement.position, vec(0, this.movement.height * 0.74))
  }

  private abilityCue(ability: Ability, cue: Extract<CombatEvent, { type: 'ability' }>['cue'], point: Vec3,
    details: { to?: Vec3; radius?: number; duration?: number } = {}) {
    this.emit({ type: 'ability', ability, cue, point, source: this.id, ...details })
  }

  private abilityAim(range: number, aim: AimInput, from: Vec3, aimAtTarget: boolean) {
    const { origin, direction } = this.aimRig.pose(this.movement, this.movement.position, aim, 0)
    const point = this.trace(origin, direction, range + length(minus(origin, from)),
      aimAtTarget ? this.combatTargets() : []).point
    const offset = minus(point, from)
    return dot(offset, direction) > cut ? unit(offset) : direction
  }

  private targetSolution(candidates: readonly EasyCastTarget[], aim: AimInput, requestedId?: string) {
    const { range, halfAngle } = pilotAbilities.knockdown
    const from = this.chest()
    const { origin, direction } = this.aimRig.pose(this.movement, this.movement.position, aim, 0)
    let best: { target: EasyCastTarget; reason?: CastRejection } | undefined
    let bestScore = -Infinity
    for (const target of candidates) {
      if (requestedId !== undefined && target.id !== requestedId) continue
      const distance = length(minus(target.point, from))
      const alignment = dot(unit(minus(target.point, origin)), direction)
      const angle = halfAngle + (requestedId !== undefined ? 0.045 : 0)
      if (alignment < Math.cos(angle)) continue
      const reason = distance > range ? 'Out of range' : !this.visible(from, target.point) || !this.visible(origin, target.point)
        ? 'Blocked by cover' : target.availableAt > this.tick ? 'Target recovering' : undefined
      const score = alignment - 0.025 * distance / range - (reason ? 1 : 0)
      if (score <= bestScore) continue
      best = { target, reason }
      bestScore = score
    }
    return best
  }

  findEasyCastTarget(_ability: EasyCastAbility, candidates: readonly EasyCastTarget[],
    aim: AimInput = this.aim, requestedId?: string) {
    const result = this.targetSolution(candidates, aim, requestedId)
    return result?.reason ? undefined : result?.target
  }

  practiceEasyCastTargets(): EasyCastTarget[] {
    return this.targets.filter(target => !target.health.dead)
      .map(target => ({ id: target.id, point: target.strikeOrigin,
        availableAt: Math.max(target.knockedDownUntil, (target.mark?.at ?? -1) + 1) }))
  }

  private easyCastTargets() {
    const peers = this.options.opponents?.() ?? []
    return [...this.practiceEasyCastTargets(), ...(this.options.externalAimTargets?.() ?? []), ...peers
      .filter(peer => !peer.player.dead && (this.options.canDamage?.(this.id, peer.id) ?? true))
      .map(peer => ({ id: peer.id, point: easyCastPoint(peer.movement.position, peer.movement.height),
        availableAt: peer.knockdownAvailableAt }))]
  }

  private railLane(aim: AimInput) {
    const from = this.chest()
    const direction = this.abilityAim(pilotAbilities.rail.range, aim, from, true)
    return { from, direction }
  }

  railEndpoint(from: Vec3, direction: Vec3) {
    const { range } = pilotAbilities.rail
    const distance = this.projectileWall({ position: from, direction }, abilityShapes.get('rail')!, range)
    return { to: plus(from, scale(direction, distance ?? range)), blocked: distance !== undefined }
  }

  private bankPath(from: Vec3, direction: Vec3) {
    const definition = pilotAbilities.bankShot
    const shape = abilityShapes.get('bankShot')!
    const path = [from]
    let position = from
    let velocity = scale(direction, definition.speed)
    let remaining: number = definition.range
    let bouncePoint: Vec3 | undefined
    let blocked = false
    while (remaining > cut) {
      const segment = bankStep(velocity)
      const distance = Math.min(remaining, segment.distance)
      if (distance <= cut) break
      const hit = this.projectileTerrain({ position, direction: segment.direction }, shape, distance)
      position = plus(position, scale(segment.direction, hit?.time_of_impact ?? distance))
      path.push(position)
      remaining -= hit?.time_of_impact ?? distance
      if (!hit) {
        velocity = segment.velocity
        continue
      }
      if (bouncePoint) {
        blocked = true
        break
      }
      bouncePoint = position
      velocity = bounce(segment.velocity, hit.normal1)
      position = plus(position, scale(hit.normal1, 0.025))
      remaining -= 0.025
    }
    return { to: position, path, bouncePoint, blocked }
  }

  solveCast(ability: Ability, aim: AimInput = this.aim, candidates?: readonly EasyCastTarget[],
    requestedId?: string): CastSolution {
    aim = validateAim(aim)
    const m = this.movement
    const from = this.chest()
    const direction = directionOf(aim.yaw, aim.pitch)
    const result: CastSolution = { ability, from, direction, to: from }
    const definition = pilotAbilities[ability]
    switch (definition.kind) {
      case 'projectile': {
        if (ability === 'rail') {
          const lane = this.railLane(aim)
          Object.assign(result, lane, this.railEndpoint(lane.from, lane.direction))
        } else {
          result.direction = this.abilityAim(definition.range, aim, from, false)
          Object.assign(result, this.bankPath(from, result.direction))
        }
        result.radius = definition.radius
        break
      }
      case 'mirror':
        result.to = plus(from, scale(direction, definition.offset))
        result.radius = definition.radius
        break
      case 'easyCast': {
        const target = this.targetSolution(candidates ?? this.easyCastTargets(), aim, requestedId)
        result.target = target?.target
        result.to = target?.target.point ?? plus(from, scale(direction, definition.range))
        result.reason = target?.reason ?? (!result.target ? 'No target' : undefined)
        break
      }
      case 'impulse':
        result.to = plus(from, scale(direction, definition.radius))
        result.radius = definition.radius
        break
      case 'pad': {
        result.direction = this.abilityAim(definition.range, aim, from, false)
        const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(from, result.direction), definition.range, true,
          undefined, undefined, this.movement.collider)
        result.to = plus(from, scale(result.direction, hit?.timeOfImpact ?? definition.range))
        result.radius = definition.radius
        if (!hit) result.reason = 'No placement surface'
        else if (hit.timeOfImpact < 0.38) result.reason = 'Blocked by cover'
        else {
          result.normal = hit.normal
          const tangent = unit(reject(result.direction, hit.normal))
          result.exit = unit(plus(plus(hit.normal, scale(tangent, 0.48)), vec(0, 0.58)))
          result.to = plus(result.to, scale(hit.normal, 0.045))
        }
        break
      }
      case 'field': {
        result.direction = this.abilityAim(definition.range, aim, from, false)
        const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(from, result.direction), definition.range, true,
          undefined, undefined, this.movement.collider)
        const distance = hit?.timeOfImpact ?? definition.range
        result.to = plus(from, scale(result.direction, distance))
        if (hit) result.to = plus(result.to, scale(hit.normal, 0.12))
        result.radius = definition.radius
        if (distance < 0.45 || !this.canPlace(result.to, 0.06)) result.reason = 'Blocked by cover'
        break
      }
      case 'dash': {
        const distance = m.displacementDistance(direction, definition.range)
        result.to = plus(from, scale(direction, distance))
        result.blocked = distance < definition.range
        if (m.grounded) result.reason = 'Airborne only'
        else if (distance < definition.minimum) result.reason = 'Blocked by cover'
        break
      }
      case 'plunge': {
        const landing = m.plungeLanding(direction)
        result.to = landing ?? plus(from, scale(direction, m.tuning.rocket.plungeForwardSpeed * m.tuning.rocket.plungeSeconds))
        result.radius = definition.radius
        if (landing) result.damage = meteorDamage(m.position.y - landing.y)
        if (m.grounded) result.reason = 'Airborne only'
        else if (!landing) result.reason = 'No landing'
        break
      }
    }
    if (this.abilityRemaining(ability)) result.reason = 'Cooldown'
    else if (this.attacksBlocked) result.reason = 'Attack recovery'
    else if (m.rocket.plunge > 0 || m.rocket.recovery > 0 || this.abilities.dash) result.reason = 'Action in progress'
    return result
  }

  private resolveAbilities(input: CombatInput) {
    const state = this.abilities
    if (this.meteorImpact) {
      const { point, damage } = this.meteorImpact
      this.abilityArea('meteor', plus(point, vec(0, 0.18)), { damage })
      this.meteorImpact = undefined
    }
    const rail = state.rail
    if (rail) {
      if (this.tick <= rail.lockAt) Object.assign(rail, this.railLane(this.aim))
      if (this.tick >= rail.at) {
        if (this.visible(this.chest(), rail.from)) this.launchAbility('rail', rail.from, rail.direction)
        else {
          state.stats.terrain++
          state.stats.misses++
          this.abilityCue('rail', 'impact', this.chest())
        }
        state.rail = undefined
      }
    }
    if (!isAbilitySlot(input.abilitySlot) || input.replaceAbility) return
    state.stats.attempts++
    const ability = state.slots[input.abilitySlot]
    const solution = ability && this.solveCast(ability, input.abilityAim ?? this.aim, undefined, input.abilityTarget)
    const reason = !solution || !ability || input.expectedAbility && ability !== input.expectedAbility
      ? 'Slot changed' : solution.reason
    if (!solution || !ability || reason) {
      state.stats.rejected++
      state.rejection = { slot: input.abilitySlot, reason: reason ?? 'Slot changed', at: this.tick }
      return
    }
    state.rejection = undefined
    const definition = pilotAbilities[ability]
    const { from, to, direction } = solution
    switch (definition.kind) {
      case 'projectile':
        if (ability !== 'rail') {
          this.launchAbility('bankShot', from, direction)
          break
        }
        state.rail = { from, direction, at: this.tick + ticks(definition.windup),
          lockAt: this.tick + ticks(definition.windup - definition.lockTime) }
        this.abilityCue(ability, 'charge', from, { duration: definition.windup })
        break
      case 'mirror':
        state.mirrorUntil = this.tick + ticks(definition.duration)
        this.abilityCue(ability, 'cast', to)
        break
      case 'easyCast': {
        const id = solution.target!.id
        const peer = this.options.opponents?.().find(other => other.id === id)
        const mark = { source: this.id, revision: this.revision, at: this.tick + ticks(definition.delay) }
        if (peer) peer.abilities.mark = mark
        else {
          const dummy = this.targets.find(target => target.id === id)
          if (dummy) dummy.mark = mark
        }
        this.abilityCue(ability, 'marked', to, { duration: definition.delay })
        break
      }
      case 'impulse':
        this.receiveImpulse(scale(direction, -definition.recoil), false, true)
        this.abilityArea('kickback', from, { direction })
        break
      case 'pad':
        state.pad = { source: this.id, point: to, direction: solution.exit!, normal: solution.normal!,
          until: this.tick + ticks(definition.duration) }
        this.abilityCue(ability, 'cast', to, { radius: definition.radius })
        break
      case 'field':
        state.field = { point: to, until: this.tick + ticks(definition.duration) }
        this.abilityCue(ability, 'cast', to, { radius: definition.radius })
        break
      case 'dash':
        state.dash = { direction, distance: length(minus(to, from)), until: this.tick + ticks(definition.duration) }
        this.movement.velocity = scale(this.movement.velocity, 0.25)
        this.abilityCue(ability, 'cast', from, { to, duration: definition.duration })
        break
      case 'plunge':
        this.movement.startPlunge(direction)
        state.landing = to
        this.abilityCue(ability, 'cast', from, { to, radius: definition.radius })
        break
    }
    state.readyAt[ability] = this.tick + ticks(definition.cooldown)
    state.stats.casts[ability] = (state.stats.casts[ability] ?? 0) + 1
  }

  private advanceMark() {
    const { knockdown } = pilotAbilities
    const pending = (mark: KnockdownMark, source: CombatArena, point: Vec3) => {
      if (source.player.dead || source.revision !== mark.revision) return false
      const exposed = source.visible(source.chest(), point)
      if (exposed) mark.hiddenSince = undefined
      else {
        mark.hiddenSince ??= this.tick
        if (this.tick - mark.hiddenSince + 1 >= ticks(knockdown.coverTime)) return false
      }
      if (this.tick >= mark.at && !exposed) return false
      return true
    }
    const mark = this.abilities.mark
    if (mark) {
      const source = this.options.opponents?.().find(peer => peer.id === mark.source)
      if (!source) {
        if (this.options.opponents || this.tick >= mark.at) this.abilities.mark = undefined
      } else if (!pending(mark, source, this.chest())) {
        this.abilities.mark = undefined
        source.abilities.stats.misses++
      } else if (this.tick >= mark.at) {
        this.abilities.mark = undefined
        source.abilities.stats.hits++
        this.applyKnockdown()
      }
    }
    for (const dummy of this.targets) {
      const mark = dummy.mark
      if (!mark) continue
      if (dummy.health.dead || !pending(mark, this, dummy.strikeOrigin)) {
        dummy.mark = undefined
        this.abilities.stats.misses++
      } else if (this.tick >= mark.at) {
        dummy.mark = undefined
        dummy.knockedDownUntil = this.tick + ticks(launchTuning.resistance)
        const airborne = !this.groundPosition(dummy.position, 0.5)
        dummy.velocity = scale(flat(dummy.velocity), 0.22)
        if (airborne) dummy.knockback(vec(0, -knockdown.strength))
        this.abilities.stats.hits++
        this.abilityCue('knockdown', 'knockdown', dummy.strikeOrigin)
      }
    }
  }

  private applyKnockdown() {
    const { knockdown } = pilotAbilities
    const resistance = this.movement.tuning.propulsionResistance
    const grounded = this.movement.grounded
    const duration = grounded ? knockdown.groundDuration : knockdown.duration
    const accepted = acceptLaunch(this.recovery, this.tick, duration, launchTuning.resistance + resistance * 1.7)
    if (accepted) {
      this.recovery.canRebound = false
      this.abilities.knockedDownUntil = this.recovery.until
      const velocity = this.movement.velocity
      this.movement.velocity = { ...scale(flat(velocity), 0.22 + resistance * 0.78), y: Math.min(velocity.y, 0) }
      if (this.role === 'pilot') {
        this.attackLockUntil = Math.max(this.attackLockUntil, this.recovery.until)
        this.meleeSince = 0
        this.swordSwing = undefined
      }
    }
    if (!grounded) this.receiveImpulse(vec(0, -knockdown.strength * (accepted ? 1 : launchTuning.repeatedScale)))
    this.abilityCue('knockdown', 'knockdown', this.chest())
  }

  private launchAbility(ability: ProjectileAbility, point: Vec3, direction: Vec3) {
    const state = this.abilities
    state.projectiles.push({ id: ++state.projectileSequence, position: point, direction, ability,
      distance: 0, owner: this.id, struck: [],
      ...(ability === 'bankShot' && { velocity: scale(direction, pilotAbilities.bankShot.speed) }) })
    this.abilityCue(ability, 'cast', point, { to: plus(point, scale(direction, 0.7)) })
  }

  private abilityArea(ability: AbilityOfKind<'impulse' | 'plunge'>, point: Vec3, { direction, damage }: { direction?: Vec3; damage?: number }) {
    const definition = pilotAbilities[ability]
    const { kind, radius } = definition
    this.abilityCue(ability, kind === 'plunge' ? 'impact' : 'cast', point,
      { radius, to: direction && plus(point, scale(direction, radius)) })
    let hits = 0
    for (const target of this.combatTargets()) {
      if (target.health.dead || !this.canAffect(target)) continue
      const center = this.areaTargetPoint(target, point)
      const offset = minus(center, point)
      const distance = length(offset)
      if (distance > radius || !this.visible(point, center)) continue
      if (kind === 'impulse' && (!direction || dot(unit(offset), direction) < Math.cos(definition.halfAngle)
        || target.structure)) continue
      hits++
      const away = unit(flat(offset))
      if (kind === 'plunge') {
        this.applyDamage({ source: this.id, target: target.id, point: center, amount: damage ?? definition.damage,
          damageType: 'true', delivery: 'ability' })
        if (!target.health.dead) this.abilityImpulse(target, plus(scale(away, 3), vec(0, definition.lift)), true)
      } else {
        this.abilityImpulse(target, scale(unit(plus(away, vec(0, 0.36))), definition.strength), true)
        this.abilityCue(ability, 'impact', center)
      }
    }
    this.abilities.stats.hits += hits
    if (!hits) this.abilities.stats.misses++
  }

  private areaTargetPoint(target: CombatTarget, point: Vec3) {
    if (!target.peer) return target.strikeOrigin
    const { height, position } = target.peer.movement
    return vec(position.x, clamp(point.y, position.y + height * 0.45, position.y + height * 0.8), position.z)
  }

  private canAffect(target: CombatTarget) {
    return (!target.peer || target.peer.spawnProtectedUntil <= this.tick)
      && (this.options.canDamage?.(this.id, target.id) ?? true)
  }

  private abilityImpulse(target: CombatTarget, push: Vec3, strong = false) {
    if (target.peer) target.peer.receiveImpulse(push, strong)
    else target.knockback(push)
  }

  private receiveImpulse(push: Vec3, strong = false, self = false) {
    const state = this.recovery
    if (state.impulseTick !== this.tick) {
      state.impulseTick = this.tick
      state.impulseUsed = 0
    }
    const mass = this.movement.tuning.mass
    const resisted = strong && this.tick < state.resistUntil
    const magnitude = Math.min(launchTuning.maximumImpulse - state.impulseUsed,
      length(push) / mass * (resisted ? launchTuning.repeatedScale : 1))
    if (magnitude <= cut) return
    const accepted = strong && acceptLaunch(state, this.tick, launchTuning.recovery / Math.sqrt(mass), launchTuning.resistance)
    if (accepted) state.canRebound = this.role === 'pilot'
    state.impulseUsed += magnitude
    this.movement.impulse(scale(unit(push), magnitude))
    if (accepted && !self) {
      this.abilities.dash = undefined
      this.movement.cancelPlunge()
      this.abilities.landing = undefined
      this.meleeSince = 0
      this.swordSwing = undefined
      this.emit({ type: 'launch', point: this.chest(), target: this.id, direction: unit(push) })
    }
  }

  private tryBouncePad(before: Vec3) {
    const { bouncePad: tuning } = pilotAbilities
    const ownPad = this.abilities.pad
    if (ownPad && this.tick >= ownPad.until) this.abilities.pad = undefined
    const pads = [...this.options.externalPads?.() ?? []]
    if (this.abilities.pad) pads.push(this.abilities.pad)
    for (const peer of this.options.opponents?.() ?? []) {
      if (peer.abilities.pad) pads.push(peer.abilities.pad)
    }
    if (!pads.length) return
    for (const pad of pads.sort((a, b) => a.source.localeCompare(b.source))) {
      if (this.tick >= pad.until || this.tick < (this.abilities.padReadyAt[pad.source] ?? 0)) continue
      const movement = this.movement
      const radius = movement.tuning.radius
      const height = movement.height
      const anchor = vec(0, pad.normal.y > 0.6 ? radius : pad.normal.y < -0.6 ? height - radius : height * 0.62)
      const from = minus(plus(before, anchor), pad.point)
      const to = minus(plus(movement.position, anchor), pad.point)
      const entry = dot(from, pad.normal)
      const exit = dot(to, pad.normal)
      const depth = radius + 0.36
      if (entry <= 0 || exit > depth || entry - exit < cut) continue
      const progress = entry <= depth ? 1 : clamp((entry - depth) / (entry - exit), 0, 1)
      const point = plus(from, scale(minus(to, from), progress))
      const across = minus(point, scale(pad.normal, dot(point, pad.normal)))
      if (length(across) > tuning.radius) continue
      this.abilities.padReadyAt[pad.source] = this.tick + ticks(tuning.reuse)
      movement.cancelPlunge()
      movement.rocket.recovery = 0
      this.abilities.dash = undefined
      movement.velocity = plus(scale(movement.velocity, 0.22), scale(pad.direction, tuning.speed / Math.sqrt(movement.tuning.mass)))
      if (length(movement.velocity) > tuning.speed) movement.velocity = scale(unit(movement.velocity), tuning.speed)
      if (movement.velocity.y > 0) {
        const lift = movement.velocity.y
        movement.velocity.y = 0
        movement.impulse(vec(0, lift))
      }
      this.abilityCue('bouncePad', 'bounce', pad.point, { to: plus(pad.point, scale(pad.direction, 1.8)) })
      break
    }
  }

  private fieldForce() {
    const fields: GravityField[] = []
    if (this.abilities.field) fields.push(this.abilities.field)
    if (this.tick >= this.spawnProtectedUntil) {
      for (const peer of this.options.opponents?.() ?? []) {
        if (peer.abilities.field) fields.push(peer.abilities.field)
      }
      fields.push(...this.options.externalFields?.() ?? [])
    }
    if (!fields.length) return
    const center = this.chest()
    let force = vec()
    for (const field of fields) force = plus(force, this.gravityPull(center, field))
    const impulse = scale(force, 1 / this.movement.tuning.mass)
    return length(impulse) > launchTuning.maximumImpulse ? scale(unit(impulse), launchTuning.maximumImpulse) : impulse
  }

  private advanceField() {
    const field = this.abilities.field
    if (!field) return
    if (this.tick >= field.until) this.abilities.field = undefined
    else for (const target of this.targets) {
      if (!target.health.dead) {
        const push = this.gravityPull(target.strikeOrigin, field)
        if (length(push) > cut) target.knockback(push)
      }
    }
  }

  private gravityPull(center: Vec3, field: GravityField) {
    const { radius, strength } = pilotAbilities.gravity
    const offset = minus(field.point, center)
    const distance = length(offset)
    if (this.tick >= field.until || distance >= radius || !this.visible(field.point, center)) return vec()
    const edge = 1 - distance / radius
    return scale(offset, strength * edge * edge / Math.max(1.6, distance) * TICK)
  }

  private pilotFire(chest: Vec3, arsenal: PilotCombatState) {
    const weaponId = activeSlot(arsenal).weapon
    const weapon = pilotWeapons[weaponId]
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
      this.emit({ type: 'shot', from, to: plus(from, scale(heading, 0.7)), source: this.id, surface: false, weapon: weaponId })
      return
    }
    for (let pellet = 0; pellet < weapon.pellets; pellet++) {
      const trace = blocked ? clearance : this.trace(from, this.spreadDirection(direction, spread), weapon.range, targets)
      if (pellet < 3) this.emit({ type: 'shot', from, to: trace.point, source: this.id, surface: trace.surface, weapon: weaponId })
      if (!trace.target) continue
      const distance = length(minus(trace.point, from))
      const falloff = clamp((distance - weapon.falloff) / (weapon.range - weapon.falloff), 0, 1)
      this.applyDamage({ source: this.id, target: trace.target.id, delivery: 'weapon', damageType: 'ballistic',
        amount: weapon.damage * (1 - falloff * 0.55) * (trace.headshot ? 1.35 : 1),
        headshot: trace.headshot, point: trace.point })
    }
  }

  advanceProjectiles() {
    this.advanceField()
    if (this.abilities.projectiles.length) {
      this.abilities.projectiles = this.abilities.projectiles.filter(projectile => this.advanceAbilityProjectile(projectile))
    }
    if (this.mechRockets.length) this.mechRockets = this.mechRockets.filter(rocket => this.advanceMechRocket(rocket))
    if (!this.arsenal.projectiles.length) return
    const step = rocketTuning.speed * TICK
    this.arsenal.projectiles = this.arsenal.projectiles.filter(rocket => {
      const owner = this.projectileOwner(rocket.owner)
      if (!owner) return Boolean(this.options.opponents === undefined)
      const targets = owner.combatTargets().filter(target => owner.canAffect(target))
      const travel = Math.min(step, pilotWeapons.launcher.range - rocket.distance)
      if (travel <= cut) return false
      const { position, direction } = rocket
      const wall = this.projectileWall(rocket, rocketShape, travel)
      const impact = this.projectileTargets(rocket, rocketShape, targets, wall ?? travel)[0]
      const reflection = owner.projectileMirror(rocket, rocketTuning.sweepRadius, targets, impact?.time ?? wall ?? travel)
      if (reflection) {
        owner.reflectProjectile(rocket, reflection)
        return true
      }
      const time = impact?.time ?? wall ?? travel
      rocket.position = plus(position, scale(direction, time))
      rocket.distance += time
      if (impact || wall !== undefined || travel < step) {
        owner.rocketBlast(rocket.position, targets, impact?.target)
        return false
      }
      return true
    })
  }

  private projectileOwner(owner?: string) {
    if (!owner || owner === this.id) return this
    return this.options.opponents?.().find(peer => peer.id === owner)
  }

  private projectileTerrain(projectile: Pick<PilotProjectile, 'position' | 'direction'>, shape: RAPIER.Shape, travel: number) {
    return this.world.castShape(projectile.position, upright, projectile.direction, shape, 0, travel, true,
      undefined, undefined, this.movement.collider)
  }

  private projectileWall(projectile: Pick<PilotProjectile, 'position' | 'direction'>, shape: RAPIER.Shape, travel: number) {
    return this.projectileTerrain(projectile, shape, travel)?.time_of_impact
  }

  private projectileTargets(projectile: PilotProjectile, shape: RAPIER.Shape, targets: readonly CombatTarget[],
    limit: number, struck: readonly string[] = []) {
    const hits: { target: CombatTarget; time: number }[] = []
    for (const target of targets) {
      if (target.health.dead || struck.includes(target.id)) continue
      const time = this.sweepTarget(shape, projectile.position, projectile.direction, target, limit)
      if (time !== undefined && time < limit) hits.push({ target, time })
    }
    return hits.sort((a, b) => a.time - b.time || a.target.id.localeCompare(b.target.id))
  }

  private projectileMirror(projectile: PilotProjectile, radius: number, targets: readonly CombatTarget[], limit: number) {
    if ((projectile.reflections ?? 0) >= 2) return
    const { direction, position } = projectile
    let contact: { time: number; normal: Vec3; peer: CombatArena } | undefined
    for (const target of targets) {
      const peer = target.peer
      const mirror = peer?.mirror
      if (!peer || !mirror || !this.canAffect(target)) continue
      const alignment = dot(direction, mirror.direction)
      if (alignment >= -0.15) continue
      const front = dot(minus(position, mirror.point), mirror.direction)
      if (front < -cut) continue
      const time = Math.max(0, (front - radius) / -alignment)
      if (time >= (contact?.time ?? limit)) continue
      const point = plus(position, scale(direction, time))
      const offset = minus(point, mirror.point)
      if (length(minus(offset, scale(mirror.direction, dot(offset, mirror.direction)))) > pilotAbilities.mirror.radius + radius) continue
      if (!peer.visible(peer.chest(), point)) continue
      contact = { time, normal: mirror.direction, peer }
    }
    return contact
  }

  private reflectProjectile(projectile: PilotProjectile, { time, normal, peer }: {
    time: number; normal: Vec3; peer: CombatArena
  }) {
    const point = plus(projectile.position, scale(projectile.direction, time))
    projectile.owner = peer.id
    projectile.reflections = (projectile.reflections ?? 0) + 1
    projectile.distance += time + 0.025
    projectile.direction = unit(reflect(projectile.direction, normal))
    projectile.position = plus(point, scale(projectile.direction, 0.025))
    peer.abilityCue('mirror', 'reflect', point, { to: plus(point, scale(projectile.direction, 1.4)) })
  }

  private advanceAbilityProjectile(projectile: AbilityProjectile) {
    const owner = this.projectileOwner(projectile.owner)
    if (!owner) return Boolean(this.options.opponents === undefined)
    const { ability, position } = projectile
    const definition = pilotAbilities[ability]
    const bank = projectile.velocity && bankStep(projectile.velocity)
    if (bank) {
      projectile.direction = bank.direction
      projectile.velocity = bank.velocity
    }
    const direction = projectile.direction
    const step = bank?.distance ?? definition.speed * TICK
    const travel = Math.min(step, definition.range - projectile.distance)
    if (travel <= cut) return false
    const stats = this.abilities.stats
    const shape = abilityShapes.get(ability)!
    const terrain = this.projectileTerrain(projectile, shape, travel)
    const wall = terrain?.time_of_impact
    const limit = wall ?? travel
    const targets = owner.combatTargets().filter(target => owner.canAffect(target))
    const reflection = owner.projectileMirror(projectile, definition.radius, targets, limit)
    const hits = this.projectileTargets(projectile, shape, targets, reflection?.time ?? limit, projectile.struck)
    for (const { target, time } of hits) {
      const point = plus(position, scale(direction, time))
      owner.applyDamage({ source: owner.id, target: target.id, point, amount: definition.damage,
        damageType: 'true', delivery: 'ability' })
      owner.abilityCue(ability, 'impact', point)
      if (!target.health.dead) owner.abilityImpulse(target, scale(direction, definition.push))
      stats.hits++
      projectile.hit = true
      projectile.struck.push(target.id)
      if (target.structure || projectile.struck.length >= definition.maxHits) {
        stats.travel += time
        if (target.structure) stats.terrain++
        return false
      }
    }
    if (reflection) {
      stats.reflected++
      stats.travel += reflection.time
      owner.reflectProjectile(projectile, reflection)
      if (projectile.velocity) projectile.velocity = scale(projectile.direction, length(projectile.velocity))
      projectile.struck = []
      return true
    }
    const nearShape = ability === 'rail' ? railNearShape : bankNearShape
    projectile.near ||= !projectile.hit && targets.some(target => !target.health.dead
      && this.sweepTarget(nearShape, position, direction, target, limit) !== undefined
      && this.visible(position, target.strikeOrigin))
    projectile.position = plus(position, scale(direction, limit))
    projectile.distance += limit
    stats.travel += limit
    if (terrain) {
      stats.terrain++
      if (projectile.velocity && !projectile.bounced && projectile.distance + 0.025 < definition.range) {
        projectile.bounced = true
        projectile.velocity = bounce(projectile.velocity, terrain.normal1)
        projectile.direction = unit(projectile.velocity)
        projectile.struck = []
        owner.abilityCue(ability, 'bounce', projectile.position,
          { to: plus(projectile.position, scale(projectile.direction, 1.5)) })
        projectile.position = plus(projectile.position, scale(terrain.normal1, 0.025))
        projectile.distance += 0.025
        return true
      }
      owner.abilityCue(ability, 'impact', projectile.position)
    } else if (projectile.distance < definition.range - cut) return true
    else stats.expired++
    if (!projectile.hit) {
      stats.misses++
      if (projectile.near) stats.nearMisses++
    }
    return false
  }

  private sweepTarget(shape: RAPIER.Shape, origin: Vec3, direction: Vec3, target: CombatTarget, distance: number) {
    const sweep = (hitbox: RAPIER.Shape, center: Vec3) => shape.castShape(origin, upright, direction,
      hitbox, plus(target.position, center), upright, still, 0, distance, true)?.time_of_impact ?? Infinity
    const crouched = (target.height ?? this.movement.tuning.standingHeight) < this.movement.tuning.standingHeight
    const impact = target.structure ? sweep(target.structure.shape, target.structure.center)
      : target.mech ? sweep(mechBody, vec(0, target.height! / 2, 0))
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
      peer: this, knockback: push => this.movement.impulse(push) }
    for (const target of [...targets, self]) {
      const hit = target === direct
      const offset = minus(target.strikeOrigin, point)
      const distance = length(offset)
      if (target.health.dead || target !== self && !this.canAffect(target) || !hit && (distance >= radius || !this.visible(point, target.strikeOrigin))) continue
      const strength = hit ? 1 : 1 - distance / radius
      this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
        amount: pilotWeapons.launcher.damage * strength * (target === self ? selfScale : 1),
        damageType: 'ballistic', delivery: 'weapon' })
      if (!target.health.dead) this.abilityImpulse(target, scale(plus(unit(offset), vec(0, 0.42)), impulse * strength))
    }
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

  private enemyCombat(target: TargetDummy) {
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
      if (this.canParry(origin)) {
        this.parrySuccess()
        const direction = unit(plus(flat(minus(origin, chest)), vec(0, 1)))
        target.knockback(scale(direction, parryTuning.lightLaunch))
        this.emit({ type: 'parry', point: chest, source: this.id, attacker: target.id, heavy: false, direction })
        return
      }
      this.applyDamage({ source: target.id, target: this.id, amount: t.dummyDamage, damageType: 'true',
        delivery: 'melee', point: chest })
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
    this.emit({ type: 'shot', from, to: point, source: target.id, surface: !playerHit && trace.surface, weapon: 'rifle' })
    const victim = playerHit ? this.id : trace.target?.id
    const headshot = playerHit ? playerHit.headshot : trace.headshot
    if (victim) this.applyDamage({ source: target.id, target: victim, damageType: 'ballistic', delivery: 'weapon',
      amount: t.droneDamage * (headshot ? t.headshotMultiplier : 1), headshot, point })
  }

  private cancelStrike(target: TargetDummy) {
    target.strikeAt = 0
    target.aimPoint = undefined
  }

  environmentDamage(source: string, amount: number) {
    this.applyDamage({ source, target: this.id, amount, damageType: 'true', delivery: 'environment' })
  }

  hasClearPath(from: Vec3, to: Vec3) { return this.visible(from, to) }

  distanceToTerrain(origin: Vec3, direction: Vec3, range: number) { return this.wallDistance(origin, direction, range) }

  canPlace(position: Vec3, radius: number) {
    return !this.world.intersectionWithShape(position, upright, new RAPIER.Ball(radius),
      undefined, undefined, this.movement.collider)
  }

  hasClearSweep(position: Vec3, direction: Vec3, distance: number, shape: RAPIER.Shape) {
    return !this.world.castShape(position, upright, direction, shape, 0, distance, true,
      undefined, undefined, this.movement.collider)
  }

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
    if (!self && this.options.canDamage && !this.options.canDamage(damage.source, damage.target)) return
    const vitals = self ? this.player : target?.health
    if (!vitals || vitals.dead) return
    const receiver = self ? this : target?.peer
    if (receiver && damage.delivery !== 'environment' && receiver.spawnProtectedUntil > this.tick) return
    const playerDealt = damage.source === this.id && !self
    const point = damage.point ?? target?.strikeOrigin ?? this.chest()
    const amount = vitals.damage(damage, this.tick)
    if (!amount) return
    this.options.onDamaged?.(damage, amount)
    const killed = vitals.dead
    if (target?.structure) {
      target.structure.damaged(damage)
      this.emit({ type: 'hit', point, headshot: false, killed, amount, target: damage.target, ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }) })
      return
    }
    if (playerDealt) {
      this.emit({ type: 'hit', point, headshot: Boolean(damage.headshot), killed, amount, target: damage.target, ...(damage.delivery === 'melee' && { melee: true, heavy: damage.heavy }) })
      if (killed) this.kills++
    }
    if (target instanceof TargetDummy && killed) this.cancelStrike(target)
    if (receiver) {
      const from = playerDealt ? this.chest()
        : this.combatTargets().find(candidate => candidate.id === damage.source)?.strikeOrigin ?? point
      receiver.emit({ type: 'hurt', from, amount })
      if (!killed) {
        if (this.tick >= receiver.impactAt) {
          receiver.impactAt = this.tick + ticks(0.22)
          receiver.emit({ type: 'impact', point })
        }
        return
      }
      receiver.clearBufferedInput()
      receiver.clearAbilityEffects(false)
      receiver.killer = damage.source
      receiver.player.respawnAt = this.tick + (receiver.options.respawnTicks ?? ticks(t.respawnTime))
      receiver.deaths++
      receiver.options.onDeath?.(damage)
      receiver.emit({ type: 'death', point: receiver.movement.position })
    }
  }

  /** Authoritative boss attacks use the same target validation and vitals path as pilot weapons. */
  mechFire(amount: number) {
    if (this.role !== 'mech' || this.player.dead) return
    const targets = this.combatTargets()
    const aim = this.aimRig.pose(this.movement, this.movement.position, this.aim, this.recoil)
    const side = unit(vec(-aim.facing.z, 0, aim.facing.x))
    const chest = this.chest()
    const muzzle = plus(chest, scale(side, 2.5))
    const barrel = minus(muzzle, chest)
    const clearance = this.trace(chest, unit(barrel), length(barrel), targets)
    const blocked = clearance.surface || Boolean(clearance.target)
    const intended = this.trace(aim.origin, aim.direction, 48, targets)
    const delta = minus(intended.point, muzzle)
    const heading = blocked ? unit(barrel)
      : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
    const origin = blocked ? chest : muzzle
    const trace = blocked ? clearance : this.trace(origin, heading, 48, targets)
    let target = trace.target
    let point = trace.point
    let surface = trace.surface
    if (!target) {
      const wall = this.world.castShape(origin, upright, heading, mechCannonShape, 0, 48, true,
        undefined, undefined, this.movement.collider)
      let closest = wall?.time_of_impact ?? 48
      for (const candidate of targets) {
        if (candidate.height === undefined || candidate.health.dead) continue
        const impact = this.sweepTarget(mechCannonShape, origin, heading, candidate, closest)
        if (impact === undefined || impact >= closest) continue
        closest = impact
        target = candidate
      }
      if (target) {
        point = plus(origin, scale(heading, closest))
        surface = false
      } else if (wall) {
        point = plus(origin, scale(heading, closest))
        surface = true
      }
    }
    this.emit({ type: 'shot', from: origin, to: point, source: this.id, surface, weapon: 'launcher' })
    if (target && target.height !== undefined) {
      this.applyDamage({ source: this.id, target: target.id, point, amount,
        damageType: 'ballistic', delivery: 'weapon' })
    }
  }

  mechRocket(from: Vec3, to: Vec3, duration: number, radius: number, damage: number) {
    if (this.role !== 'mech' || this.player.dead) return
    const offset = minus(to, from)
    const range = length(offset)
    this.mechRockets.push({ id: ++this.arsenal.projectileSequence, position: from, direction: unit(offset),
      distance: 0, speed: range / duration, range: range * 2.3, radius, damage,
      arc: { from, to, start: this.tick, duration: ticks(duration) } })
  }

  private advanceMechRocket(rocket: MechProjectile) {
    const owner = this.projectileOwner(rocket.owner)
    if (!owner) return Boolean(this.options.opponents === undefined)
    const { arc } = rocket
    const fraction = arc ? Math.min(1, (this.tick - arc.start) / arc.duration) : 0
    const targets = owner.combatTargets()
    let step = rocket.speed * TICK
    if (arc) {
      const point = plus(plus(arc.from, scale(minus(arc.to, arc.from), fraction)), vec(0, Math.sin(fraction * Math.PI) * 2.8))
      const offset = minus(point, rocket.position)
      step = length(offset)
      if (step < cut && fraction < 1) return true
      if (step >= cut) rocket.direction = unit(offset)
    }
    const travel = Math.min(step, rocket.range - rocket.distance)
    if (travel <= cut) return false
    const wall = this.projectileWall(rocket, mechRocketShape, travel)
    const impact = this.projectileTargets(rocket, mechRocketShape,
      targets.filter(target => owner.canAffect(target)), wall ?? travel)[0]
    const time = impact?.time ?? wall ?? travel
    const reflection = owner.projectileMirror(rocket, mechRocketRadius, targets, time)
    if (reflection) {
      owner.reflectProjectile(rocket, reflection)
      rocket.arc = undefined
      return true
    }
    rocket.position = plus(rocket.position, scale(rocket.direction, time))
    rocket.distance += time
    if (impact || wall !== undefined || travel < step || fraction >= 1) {
      owner.mechImpact(rocket.position, rocket.radius, rocket.damage)
      return false
    }
    return true
  }

  mechSwing(direction: Vec3, range: number) {
    if (this.role !== 'mech' || this.player.dead) return
    const from = plus(this.movement.position, vec(0, this.movement.height * 0.72))
    this.emit({ type: 'melee', from, to: plus(from, scale(unit(direction), range)), source: this.id, heavy: true })
  }

  mechShockwave(point: Vec3, radius: number, amount: number) {
    if (this.role === 'mech' && !this.player.dead) this.mechImpact(point, radius, amount, true)
  }

  private mechImpact(point: Vec3, radius: number, amount: number, shockwave = false) {
    this.emit({ type: 'area', point, radius, authoritative: true })
    for (const target of this.combatTargets()) {
      if (target.height === undefined || target.health.dead || !this.canAffect(target)) continue
      const center = target.mech ? this.areaTargetPoint(target, point) : target.strikeOrigin
      const distance = length(minus(center, point))
      if (distance >= radius || !this.visible(point, center)) continue
      const fraction = 1 - distance / radius
      this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
        amount: amount * (shockwave ? 0.55 + fraction * 0.45 : fraction), damageType: 'ballistic',
        delivery: shockwave ? 'melee' : 'weapon' })
      if (target.health.dead) continue
      const away = unit(minus(center, point))
      const push = shockwave ? scale(unit(plus(away, vec(0, 0.42))), 12 * fraction) : scale(away, 7)
      this.abilityImpulse(target, push, shockwave && fraction > 0.25)
    }
  }

  mechTelegraph(point: Vec3, radius: number) {
    this.emit({ type: 'telegraph', source: this.id, from: point, attack: 'heavy' })
    this.emit({ type: 'area', point, radius })
  }

  private combatTargets(rewind = false): readonly CombatTarget[] {
    const peers = (this.options.opponents?.() ?? []).map((peer): CombatTarget => {
      const { position, height } = (rewind && this.options.rewind?.(peer)) || peer.movement
      return {
        id: peer.id, health: peer.player, position, height, mech: peer.role === 'mech', strikeOrigin: plus(position, vec(0, height * 0.74)),
        knockback: velocity => peer.movement.impulse(velocity), peer,
      }
    })
    const structures = (this.options.structures?.() ?? []).map((structure): CombatTarget => ({
      id: structure.id, health: structure.health, position: structure.position,
      strikeOrigin: plus(structure.position, structure.center), structure, knockback: () => {},
    }))
    return [...this.targets, ...peers, ...structures]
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
      if (target.mech) {
        const impact = mechBody.castRay(ray, plus(target.position, vec(0, target.height! / 2, 0)), upright, distance, true)
        if (impact >= 0 && impact < distance) { distance = impact; hit = target; headshot = false }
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
}

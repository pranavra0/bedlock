import RAPIER from '@dimforge/rapier3d-compat'
import { pilotWeapons, rocketTuning, swordTuning, type PilotWeapon, type SecondaryWeapon } from '../../content/weapons/pilot'
import { MovementController, type MovementInput, type MovementState } from '../movement/controller'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { pilotMovement } from '../movement/pilot'
import { mechMovement } from '../movement/mech'
import { AimRig, facingOf, validateAim, type AimInput, type AimState } from './aim'
import { clamp, combatTuning as t, seconds, ticks, Vitals, type Damage, type VitalsState } from './rules'
import { targetHitboxes, TargetDummy, targetZones, upright, type TargetDefinition } from './targets'
import { activeSlot, copyArsenal, droneMuzzle, freshArsenal, loadedSlot, switchSlot, type PilotCombatState } from './pilot'

export interface CombatInput {
  fire: boolean
  reload: boolean
  melee: boolean
  meleePressed: boolean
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
  respawnTicks?: number
  onDeath?: (damage: Damage) => void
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
  spawnProtectedUntil: number
  killer?: string
  role: 'pilot' | 'mech'
}

export type CombatEvent =
  | { type: 'shot'; from: Vec3; to: Vec3; source: string; surface: boolean; weapon: PilotWeapon }
  | { type: 'melee'; from: Vec3; to: Vec3; source: string; heavy: boolean }
  | { type: 'mechRocket'; from: Vec3; to: Vec3; duration: number }
  | { type: 'hit'; point: Vec3; headshot: boolean; killed: boolean; amount: number; target: string; melee?: boolean }
  | { type: 'hurt'; from: Vec3; amount: number }
  | { type: 'telegraph'; from: Vec3; source: string; attack: 'rifle' | 'melee' | 'heavy' }
  | { type: 'impact' | 'death' | 'respawn' | 'boost' | 'land'; point: Vec3 }
  | { type: 'footstep'; point: Vec3; heavy?: boolean }
  | { type: 'reload'; phase: 'start' | 'finish'; point: Vec3 }
  | { type: 'area'; point: Vec3; radius: number; authoritative?: boolean }

const cut = 0.002
const playerBody = new RAPIER.Cuboid(0.29, 0.61, 0.26)
const playerCrouchBody = new RAPIER.Cuboid(0.29, 0.35, 0.26)
const playerHead = new RAPIER.Cuboid(0.205, 0.2, 0.205)
const mechBody = new RAPIER.Cuboid(2.05, 3.15, 1.65)
const mechCannonShape = new RAPIER.Ball(0.28)
const rocketShape = new RAPIER.Ball(rocketTuning.sweepRadius)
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
  private meleeBufferedUntil = 0
  private swordSwing?: SwordSwing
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

  snapshot(): ArenaState {
    return {
      tick: this.tick, movement: this.movement.getSnapshot(), aim: { ...this.aim }, aimRig: this.aimRig.snapshot(),
      vitals: this.player.snapshot(), kills: this.kills, deaths: this.deaths, recoil: this.recoil, revision: this.revision,
      fireAt: this.fireAt, fireBufferedUntil: this.fireBufferedUntil, meleeAt: this.meleeAt,
      meleeBufferedUntil: this.meleeBufferedUntil,
      swordSwing: this.swordSwing && { ...this.swordSwing, struck: [...this.swordSwing.struck] },
      meleeSince: this.meleeSince, meleeConsumed: this.meleeConsumed, shots: this.shots, stride: this.stride,
      arsenal: copyArsenal(this.arsenal), spawnProtectedUntil: this.spawnProtectedUntil, killer: this.killer, role: this.role,
    }
  }

  restore(state: ArenaState) {
    const { tick, movement, aim, aimRig, vitals, arsenal, killer, role, swordSwing, meleeBufferedUntil, ...combat } = state
    this.tick = tick
    this.setRole(role ?? 'pilot')
    this.movement.restoreSnapshot(movement)
    this.aim = { ...aim }
    this.aimRig.restore(aimRig)
    this.player.restore(vitals)
    this.arsenal = copyArsenal(arsenal)
    this.killer = killer
    this.swordSwing = swordSwing && { ...swordSwing, struck: [...swordSwing.struck] }
    this.meleeBufferedUntil = meleeBufferedUntil ?? 0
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
    if (this.role === 'pilot') this.prepareSword(combat)
    const swing = this.swordSwing
    const lunge = swing && this.tick - swing.start < swordTuning.lungeTicks
      ? scale(unit(flat(swing.direction)), swordTuning.lunge * (grounded ? 1 : 0.72)) : undefined
    const before = m.position
    m.step(movement, lunge)
    if (m.position.y < -10) {
      this.applyDamage({ source: 'fall', target: this.id, amount: this.player.max,
        damageType: 'true', delivery: 'environment' })
      return false
    }
    this.movementEvents(before, grounded, mode)
    this.aimRig.step(m, this.aim, this.recoil)
    return true
  }

  resolve(combat: CombatInput) {
    if (this.player.dead) return
    if (this.role === 'mech') return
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

  private prepareSword(input: CombatInput) {
    const m = this.movement
    if (this.swordSwing && this.tick >= this.swordSwing.start + ticks(swordTuning.active)) this.swordSwing = undefined
    if (!input.melee) this.meleeConsumed = false
    if (input.meleePressed) this.meleeBufferedUntil = this.tick + ticks(swordTuning.buffer)
    if (this.tick < this.meleeAt || m.rocket.plunge > 0 || m.rocket.recovery > 0) return
    if (!this.meleeSince) {
      if (this.meleeBufferedUntil < this.tick && !(input.melee && !this.meleeConsumed)) return
      this.meleeBufferedUntil = 0
      this.meleeSince = this.tick
    }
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
    if (this.movement.plunged) this.pilotPlunge(point)
    if (this.swordSwing) this.pilotSlash(point, this.swordSwing)
    // Slashes and melee windup can overlap gunfire. Only a rocket plunge locks
    // the weapon, since that attack owns the pilot's full movement/action.
    if (this.movement.rocket.plunge > 0 || this.movement.rocket.recovery > 0) return

    if (input.fire) this.fireBufferedUntil = now + ticks(0.08)
    const firing = this.fireBufferedUntil >= now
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
    const { reach } = swordTuning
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
        source: this.id, heavy: false })
    }
    if (!targets.length) return
    for (const { sin, cos } of slashAngles) {
      const ray = vec(direction.x * cos + direction.z * sin, direction.y, direction.z * cos - direction.x * sin)
      const wall = this.world.castShape(origin, upright, ray, swordShape, 0, reach, true,
        undefined, undefined, this.movement.collider)
      for (const target of targets) {
        if (swing.struck.includes(target.id) || target.health.dead) continue
        const impact = this.sweepTarget(swordShape, origin, ray, target, reach)
        if (impact === undefined || wall && impact >= wall.time_of_impact) continue
        this.applyDamage({ source: this.id, target: target.id, point: plus(origin, scale(ray, impact)),
          amount: swordTuning.damage, damageType: 'true', delivery: 'melee' })
        swing.struck.push(target.id)
      }
    }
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

  private chest() {
    return plus(this.movement.position, vec(0, this.movement.height * 0.74))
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
    if (!this.arsenal.projectiles.length) return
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
      this.emit({ type: 'hit', point, headshot: false, killed, amount, target: damage.target, ...(damage.delivery === 'melee' && { melee: true }) })
      return
    }
    if (playerDealt) {
      this.emit({ type: 'hit', point, headshot: Boolean(damage.headshot), killed, amount, target: damage.target, ...(damage.delivery === 'melee' && { melee: true }) })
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

  mechRocket(from: Vec3, to: Vec3, duration: number) {
    if (this.role !== 'mech' || this.player.dead) return
    this.emit({ type: 'mechRocket', from, to, duration })
  }

  mechSwing(direction: Vec3, range: number) {
    if (this.role !== 'mech' || this.player.dead) return
    const from = plus(this.movement.position, vec(0, this.movement.height * 0.72))
    this.emit({ type: 'melee', from, to: plus(from, scale(unit(direction), range)), source: this.id, heavy: true })
  }

  mechSweep(direction: Vec3, range: number, amount: number) {
    if (this.role !== 'mech' || this.player.dead) return
    const origin = this.movement.position
    const facing = unit(vec(direction.x, 0, direction.z))
    for (const target of this.combatTargets()) {
      if (target.height === undefined || target.health.dead) continue
      const separation = length(flat(minus(target.strikeOrigin, origin)))
      if (separation >= range) continue
      const towards = unit(flat(minus(target.strikeOrigin, origin)))
      if (dot(facing, towards) < 0.15 || !this.visible(plus(origin, vec(0, 2.8, 0)), target.strikeOrigin)) continue
      const fraction = 1 - separation / range
      this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
        amount: amount * (0.55 + fraction * 0.45), damageType: 'ballistic', delivery: 'melee' })
      if (!target.health.dead) target.knockback(scale(plus(towards, vec(0, 0.35, 0)), 8 * fraction))
    }
  }

  mechImpact(point: Vec3, radius: number, amount: number) {
    if (this.role !== 'mech' || this.player.dead) return
    this.emit({ type: 'area', point, radius, authoritative: true })
    for (const target of this.combatTargets()) {
      const distance = length(minus(target.strikeOrigin, point))
      if (target.height === undefined || target.health.dead || distance >= radius || !this.visible(point, target.strikeOrigin)) continue
      this.applyDamage({ source: this.id, target: target.id, point: target.strikeOrigin,
        amount: amount * (1 - distance / radius), damageType: 'ballistic', delivery: 'weapon' })
      if (!target.health.dead) target.knockback(scale(unit(minus(target.strikeOrigin, point)), 7))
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

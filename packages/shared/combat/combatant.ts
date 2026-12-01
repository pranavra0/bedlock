import { cancelPlunge, stepMovement } from '../movement/locomotion'
import { createMotor, resetMovement, setMovementProfile, type MovementMotor } from '../movement/motor'
import { createAimRig, resetAim } from "./aim"
import { createVitals, resetVitals } from "./rules"
import { isMatch } from '../match/world'
import { respawnSite } from '../match/round'
import { seconds, ticks, type Vitals } from './rules'
import { pilotMovement } from '../movement/pilot'
import { type Vec3, vec, plus } from '../movement/math'
import { type CombatWorld, projectilesFor } from './world'
import { type AimInput, type AimState, facingOf, validateAim } from './aim'
import { type PilotCombatState, freshArsenal } from './pilot'
import { type GuardState, type RecoveryState, freshGuard, freshRecovery } from './recovery'
import { type AbilityState, freshAbilities } from './abilities'
import type { CombatEvent } from './combat-input'
import { mechMovement } from '../movement/mech'
import { cancelStrike } from './practice'

export interface PilotOptions {
  id?: string
  spawnYaw?: number
  spawnPitch?: number
  experimentalCombat?: boolean
  defensiveStarter?: boolean
  seed?: number
  pilotTuning?: typeof pilotMovement
}

export interface SwordSwing {
  start: number
  direction: Vec3
  struck: string[]
  heavy?: boolean
}

export interface Pilot {
  readonly id: string
  readonly world: CombatWorld
  readonly movement: MovementMotor
  readonly vitals: Vitals
  readonly experimentalCombat?: boolean
  readonly spawn: { position: Vec3; yaw: number; pitch: number }
  aim: { input: AimInput; rig: AimState; recoil: number }
  life: { revision: number; kills: number; deaths: number; protectedUntil: number; impactAt: number; killer?: string }
  weapon: { arsenal: PilotCombatState; seed: number; fireAt: number; bufferedUntil: number; shots: number }
  melee: { readyAt: number; heldSince: number; bufferedUntil: number; consumed: boolean; swing?: SwordSwing }
  defense: { guard: GuardState; recovery: RecoveryState; attackLockUntil: number }
  abilities: AbilityState
  role: 'pilot' | 'mech'
  stride: number
  meteorImpact?: { point: Vec3; damage: number }
}

export function createPilot(world: CombatWorld, position: Vec3, options: PilotOptions = {}): Pilot {
  const { id = 'player', spawnYaw: yaw = 0, spawnPitch: pitch = -0.07, seed = 0x4b39a221 } = options
  const movement = createMotor(world.terrain, position, options.pilotTuning ?? pilotMovement)
  stepMovement(movement, { wish: vec(), facing: facingOf(yaw), jump: false, crouch: false })
  world.projectiles.set(id, { launcher: [], ability: [], mech: [] })
  return {
    id, world, experimentalCombat: options.experimentalCombat, movement, spawn: { position, yaw, pitch },
    vitals: createVitals(),
    aim: { input: { yaw, pitch, ads: false, shoulder: 1 }, rig: createAimRig(), recoil: 0 },
    life: { revision: 0, kills: 0, deaths: 0, protectedUntil: 0, impactAt: 0 },
    weapon: { arsenal: freshArsenal(), seed, fireAt: 0, bufferedUntil: 0, shots: 0 },
    melee: { readyAt: 0, heldSince: 0, bufferedUntil: 0, consumed: false },
    defense: { guard: freshGuard(), recovery: freshRecovery(), attackLockUntil: 0 },
    abilities: freshAbilities(options.defensiveStarter), role: 'pilot', stride: 0,
  }
}

export function emitCombat(entity: Pilot, event: CombatEvent) {
  entity.world.events.push({ owner: entity.id, tick: entity.world.tick, revision: entity.life.revision, event })
}

export function otherPilots(entity: Pilot) { return [...entity.world.pilots.values()].filter(pilot => pilot !== entity) }

export function respawnRemaining(entity: Pilot) { return seconds(entity.vitals.respawnAt - entity.world.tick) }

export function clearAbilityEffects(entity: Pilot, clearProjectiles: boolean) {
  entity.abilities.rail = entity.abilities.field = entity.abilities.pad = undefined
  entity.abilities.padReadyAt = {}
  for (const target of entity.world.dummies.values()) target.mark = undefined
  entity.abilities.mark = entity.abilities.dash = entity.abilities.landing = entity.abilities.rejection = undefined
  entity.abilities.mirrorUntil = entity.abilities.knockedDownUntil = 0
  entity.meteorImpact = undefined
  cancelPlunge(entity.movement)
  entity.defense.guard = freshGuard()
  entity.defense.recovery = freshRecovery()
  entity.defense.attackLockUntil = 0
  if (clearProjectiles) {
    const projectiles = projectilesFor(entity)
    projectiles.ability = []
    projectiles.mech = []
  }
}

export function resetForPhase(entity: Pilot) {
  clearBufferedInput(entity)
  clearAbilityEffects(entity, true)
  entity.abilities.readyAt = {}
  projectilesFor(entity).launcher = []
  entity.weapon.arsenal.switchUntil = 0
  entity.weapon.arsenal.primary.fireAt = entity.weapon.arsenal.primary.reloadAt = 0
  if (entity.weapon.arsenal.secondary) entity.weapon.arsenal.secondary.fireAt = entity.weapon.arsenal.secondary.reloadAt = 0
  entity.aim.recoil = entity.stride = entity.weapon.fireAt = entity.melee.readyAt = entity.life.impactAt = 0
}

export function setRole(entity: Pilot, role: 'pilot' | 'mech') {
  if (entity.role === role) return
  entity.role = role
  if (role === 'mech') entity.aim.input.ads = false
  setMovementProfile(entity.movement, role === 'mech' ? mechMovement : pilotMovement)
}

export function setAim(entity: Pilot, aim: AimInput) {
  entity.aim.input = validateAim(aim)
  if (entity.role === 'mech') entity.aim.input.ads = false
  resetAim(entity.aim.rig, entity.aim.input.shoulder)
}

export function clearBufferedInput(entity: Pilot) {
  entity.melee.heldSince = entity.melee.bufferedUntil = entity.weapon.bufferedUntil = 0
  entity.melee.consumed = false
  entity.melee.swing = undefined
}

export function respawn(entity: Pilot) {
  entity.life.revision++
  resetVitals(entity.vitals)
  const site = isMatch(entity.world) ? respawnSite(entity.world, entity.id) : undefined
  resetMovement(entity.movement, site?.spawn ?? entity.spawn.position)
  entity.aim.input.yaw = site?.yaw ?? entity.spawn.yaw
  entity.aim.input.pitch = entity.spawn.pitch
  resetAim(entity.aim.rig, entity.aim.input.shoulder)
  entity.weapon.arsenal = { ...freshArsenal(entity.weapon.arsenal.secondary?.weapon),
    projectileSequence: entity.weapon.arsenal.projectileSequence }
  entity.life.protectedUntil = entity.world.tick + ticks(0.8)
  entity.life.killer = undefined
  entity.aim.recoil = entity.stride = entity.weapon.fireAt = entity.melee.readyAt = entity.life.impactAt = 0
  clearBufferedInput(entity)
  clearAbilityEffects(entity, false)
  for (const target of entity.world.dummies.values()) cancelStrike(target)
  emitCombat(entity, { type: 'respawn', point: entity.movement.position })
}

export function chestPoint(entity: Pilot) {
  return plus(entity.movement.position, vec(0, entity.movement.height * 0.74))
}

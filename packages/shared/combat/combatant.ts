import { stepMovement } from '../movement/locomotion'
import { cancelPlunge } from '../movement/plunge'
import { createMotor, resetMovement, setMovementProfile, type MovementMotor } from '../movement/motor'
import { createAimRig, resetAim, type AimInput, type AimState, facingOf, validateAim } from './aim'
import { createVitals, resetVitals, seconds, ticks, type Vitals } from './rules'
import { pilotMovement } from '../movement/pilot'
import { type Vec3, vec, plus } from '../movement/math'
import type { CombatWorld } from './world'
import type { Projectile } from './projectiles'
import { type PilotCombatState, freshArsenal } from './pilot'
import { type GuardState, type RecoveryState, freshGuard, freshRecovery } from './recovery'
import { type AbilityState, type MeteorLanding, freshAbilities } from './abilities'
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

export interface PilotState {
  aim: AimInput
  aimRig: AimState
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
  guard: GuardState
  recovery: RecoveryState
  attackLockUntil: number
  arsenal: PilotCombatState
  spawnProtectedUntil: number
  killer?: string
}

export interface Pilot {
  readonly kind: 'pilot'
  readonly id: string
  readonly world: CombatWorld
  readonly movement: MovementMotor
  readonly vitals: Vitals
  readonly experimentalCombat?: boolean
  readonly spawn: { position: Vec3; yaw: number; pitch: number }
  readonly weaponSeed: number
  state: PilotState
  projectiles: Projectile[]
  abilities: AbilityState
  role: 'pilot' | 'mech'
  impactAt: number
  meteorImpact?: MeteorLanding & { damage: number }
}

export const freshDefense = () => ({ guard: freshGuard(), recovery: freshRecovery(), attackLockUntil: 0 })

export function createPilot(world: CombatWorld, position: Vec3, options: PilotOptions = {}): Pilot {
  const { id = 'player', spawnYaw: yaw = 0, spawnPitch: pitch = -0.07, seed = 0x4b39a221 } = options
  const movement = createMotor(world.terrain, position, options.pilotTuning ?? pilotMovement)
  stepMovement(movement, { wish: vec(), facing: facingOf(yaw), jump: false, crouch: false })
  return {
    kind: 'pilot', id, world, experimentalCombat: options.experimentalCombat, movement, spawn: { position, yaw, pitch },
    vitals: createVitals(),
    weaponSeed: seed, impactAt: 0, role: 'pilot',
    projectiles: [], abilities: freshAbilities(options.defensiveStarter),
    state: {
      aim: { yaw, pitch, ads: false, shoulder: 1 }, aimRig: createAimRig(),
      kills: 0, deaths: 0, recoil: 0, revision: 0, fireAt: 0, fireBufferedUntil: 0,
      meleeAt: 0, meleeBufferedUntil: 0, swordSwing: undefined, meleeSince: 0, meleeConsumed: false,
      shots: 0, stride: 0, ...freshDefense(), arsenal: freshArsenal(), spawnProtectedUntil: 0,
    },
  }
}

export function emitCombat(entity: Pilot, event: CombatEvent) {
  entity.world.events.push({ owner: entity.id, tick: entity.world.tick, revision: entity.state.revision, event })
}

export function otherPilots(entity: Pilot) { return [...entity.world.pilots.values()].filter(pilot => pilot !== entity) }

export function respawnRemaining(entity: Pilot) { return seconds(entity.vitals.respawnAt - entity.world.tick) }

export function clearAbilityEffects(entity: Pilot) {
  entity.abilities.rail = entity.abilities.field = entity.abilities.pad = undefined
  entity.abilities.padReadyAt = {}
  for (const target of entity.world.dummies.values()) target.mark = undefined
  entity.abilities.mark = entity.abilities.dash = entity.abilities.landing = entity.abilities.rejection = undefined
  entity.abilities.grapple = undefined
  entity.abilities.mirrorUntil = entity.abilities.knockedDownUntil = 0
  entity.meteorImpact = undefined
  cancelPlunge(entity.movement)
  Object.assign(entity.state, freshDefense())
}

export function resetForPhase(entity: Pilot) {
  clearBufferedInput(entity)
  clearAbilityEffects(entity)
  entity.abilities.readyAt = {}
  entity.projectiles.length = 0
  entity.state.arsenal.switchUntil = 0
  entity.state.arsenal.primary.fireAt = entity.state.arsenal.primary.reloadAt = 0
  if (entity.state.arsenal.secondary) entity.state.arsenal.secondary.fireAt = entity.state.arsenal.secondary.reloadAt = 0
  resetActionTimers(entity)
}

function resetActionTimers(entity: Pilot) {
  entity.state.recoil = entity.state.stride = entity.state.fireAt = entity.state.meleeAt = entity.impactAt = 0
}

export function setRole(entity: Pilot, role: 'pilot' | 'mech') {
  if (entity.role === role) return
  entity.role = role
  if (role === 'mech') {
    entity.state.aim.ads = false
    entity.abilities.grapple = undefined
  }
  setMovementProfile(entity.movement, role === 'mech' ? mechMovement : pilotMovement)
}

export function setAim(entity: Pilot, aim: AimInput) {
  entity.state.aim = validateAim(aim)
  if (entity.role === 'mech') entity.state.aim.ads = false
  resetAim(entity.state.aimRig, entity.state.aim.shoulder)
}

export function clearBufferedInput(entity: Pilot) {
  entity.state.meleeSince = entity.state.meleeBufferedUntil = entity.state.fireBufferedUntil = 0
  entity.state.meleeConsumed = false
  entity.state.swordSwing = undefined
}

export function respawn(entity: Pilot) {
  entity.state.revision++
  resetVitals(entity.vitals)
  const site = entity.world.policy.respawn(entity.id)
  resetMovement(entity.movement, site?.spawn ?? entity.spawn.position)
  entity.state.aim.yaw = site?.yaw ?? entity.spawn.yaw
  entity.state.aim.pitch = entity.spawn.pitch
  resetAim(entity.state.aimRig, entity.state.aim.shoulder)
  entity.state.arsenal = { ...freshArsenal(entity.state.arsenal.secondary?.weapon),
    projectileSequence: entity.state.arsenal.projectileSequence }
  entity.state.spawnProtectedUntil = entity.world.tick + ticks(0.8)
  entity.state.killer = undefined
  resetActionTimers(entity)
  clearBufferedInput(entity)
  clearAbilityEffects(entity)
  for (const target of entity.world.dummies.values()) cancelStrike(target)
  emitCombat(entity, { type: 'respawn', point: entity.movement.position })
}

export function chestPoint(entity: Pilot) {
  return plus(entity.movement.position, vec(0, entity.movement.height * 0.74))
}

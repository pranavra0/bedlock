import { emitCombat } from './events'
import { stepMovement } from '../movement/locomotion'
import { cancelPlunge } from '../movement/plunge'
import { createMotor, resetMovement, type MovementMotor } from '../movement/motor'
import { createAimRig, resetAim, type AimInput, type AimState, facingOf, validateAim } from './aim'
import { createVitals, resetVitals, seconds, ticks, type Vitals } from './rules'
import { pilotMovement } from '../movement/pilot'
import { type Vec3, vec } from '../movement/math'
import type { CombatWorld } from './world'
import { dashControl, destroyOwned, grappleControl, loadout, operatorMotor, practiceMotor, swordControl, weaponControl } from './components'
import { clearSpatial } from './spatial'
import { clearEffects, tether } from './effects'
import { type PilotCombatState, enqueueCard, freshArsenal, weaponCard } from './pilot'
import { type GuardState, type RecoveryState, clearPursuit, dashState, freshGuard, freshRecovery } from './recovery'
import { type AbilityState, freshAbilities } from './abilities'
import { installTitanActions, restoreActions } from './operator-actions'
import { applyPilotBuild, clearFirmwareState, freshBuild, type PilotBuild } from './modifications'
import { starterEquipment } from '../../content/combat/equipment'
import { cancelStrike } from './practice-targets'

export interface PilotOptions {
  id?: string
  spawnYaw?: number
  spawnPitch?: number
  emptyCards?: boolean
  baseHealth?: number
  seed?: number
  pilotTuning?: typeof pilotMovement
}

export interface SwordSwing {
  actionId?: number
  start: number
  direction: Vec3
  struck: string[]
  heavy?: boolean
  momentum?: number
}

export interface LookState {
  aim: AimInput
  aimRig: AimState
  recoil: number
  stride: number
}

export interface LifeState {
  kills: number
  deaths: number
  revision: number
  spawnProtectedUntil: number
  impactAt: number
  killer?: string
}

export interface WeaponControl {
  fireAt: number
  fireBufferedUntil: number
  shots: number
  arsenal: PilotCombatState
}

export interface SwordControl {
  meleeAt: number
  meleeBufferedUntil: number
  swordSwing?: SwordSwing
  meleeSince: number
  meleeConsumed: boolean
}

export interface Defense {
  guard: GuardState
  recovery: RecoveryState
  attackLockUntil: number
}

export interface Pilot {
  readonly kind: 'pilot'
  readonly id: string
  readonly world: CombatWorld
  readonly movement: MovementMotor
  readonly vitals: Vitals
  readonly baseline: { movement: typeof pilotMovement; health: number }
  build: PilotBuild
  readonly spawn: { position: Vec3; yaw: number; pitch: number }
  readonly weaponSeed: number
  readonly look: LookState
  readonly life: LifeState
  readonly weaponControl: WeaponControl
  readonly swordControl: SwordControl
  readonly defense: Defense
  readonly abilities: AbilityState
  role: 'pilot' | 'mech'
}

export const freshDefense = () => ({ guard: freshGuard(), recovery: freshRecovery(), attackLockUntil: 0 })

export function createPilot(world: CombatWorld, position: Vec3, options: PilotOptions = {}): Pilot {
  const { id = 'player', spawnYaw: yaw = 0, spawnPitch: pitch = -0.07, seed = 0x4b39a221 } = options
  const arsenal = freshArsenal()
  if (!options.emptyCards) enqueueCard(arsenal, weaponCard(starterEquipment), undefined, true)
  const baseline = { movement: options.pilotTuning ?? pilotMovement, health: options.baseHealth ?? createVitals().max }
  const movement = createMotor(world.terrain, position, baseline.movement)
  stepMovement(movement, { wish: vec(), facing: facingOf(yaw), jump: false, crouch: false })
  return {
    kind: 'pilot', id, world, movement, spawn: { position, yaw, pitch },
    vitals: createVitals(baseline.health), baseline, build: freshBuild(),
    weaponSeed: seed, role: 'pilot',
    abilities: freshAbilities(),
    look: { aim: { yaw, pitch, ads: false, shoulder: 1 }, aimRig: createAimRig(), recoil: 0, stride: 0 },
    life: { kills: 0, deaths: 0, revision: 0, spawnProtectedUntil: 0, impactAt: 0 },
    weaponControl: { fireAt: 0, fireBufferedUntil: 0, shots: 0, arsenal },
    swordControl: { meleeAt: 0, meleeBufferedUntil: 0, meleeSince: 0, meleeConsumed: false },
    defense: freshDefense(),
  }
}


export function otherPilots(entity: Pilot) { return [...entity.world.entities.values(operatorMotor)].filter(pilot => pilot !== entity) }

export function respawnRemaining(entity: Pilot) { return seconds(entity.vitals.respawnAt - entity.world.tick) }

export function clearAbilityEffects(entity: Pilot) {
  clearSpatial(entity.world, entity.id)
  clearFirmwareState(entity.build)
  clearEffects(entity)
  const grapple = entity.world.entities.get(entity.id, grappleControl)
  if (grapple) grapple.readyAt = 0
  restoreActions(entity)
  entity.abilities.rejection = undefined
  cancelPlunge(entity.movement)
  if (dashState(entity)) entity.world.entities.set(entity.id, dashControl, { readyAt: 0 })
  Object.assign(entity.defense, freshDefense())
}

export function resetForPhase(entity: Pilot) {
  clearBufferedInput(entity)
  clearAbilityEffects(entity)
  destroyOwned(entity.world.entities, entity.id)
  entity.weaponControl.arsenal.switchUntil = 0
  entity.weaponControl.arsenal.primary.reloadAt = 0
  for (const card of entity.weaponControl.arsenal.cards) {
    card.reloadAt = 0
  }
  resetActionTimers(entity)
}

function resetActionTimers(entity: Pilot) {
  entity.look.recoil = entity.look.stride = entity.weaponControl.fireAt = entity.swordControl.meleeAt = entity.life.impactAt = 0
}

export function setRole(entity: Pilot, role: 'pilot' | 'mech') {
  if (entity.role === role) return
  entity.role = role
  const { entities } = entity.world
  const { id } = entity
  if (role === 'mech') {
    entity.look.aim.ads = false
    entities.remove(id, tether)
    entities.remove(id, grappleControl)
    entities.remove(id, dashControl)
    entities.remove(id, loadout)
    entities.remove(id, swordControl)
    entities.remove(id, weaponControl)
    clearBufferedInput(entity)
    entity.defense.recovery = freshRecovery()
    installTitanActions(entity)
  } else {
    clearAbilityEffects(entity)
    entities.set(id, loadout, entity.abilities)
    entities.set(id, grappleControl, { readyAt: 0 })
    entities.set(id, dashControl, { readyAt: 0 })
    entities.set(id, swordControl, entity.swordControl)
    entities.set(id, weaponControl, entity.weaponControl)
  }
  applyPilotBuild(entity)
}

export function setAim(entity: Pilot, aim: AimInput) {
  entity.look.aim = validateAim(aim)
  if (entity.role === 'mech') entity.look.aim.ads = false
  resetAim(entity.look.aimRig, entity.look.aim.shoulder)
}

export function clearBufferedInput(entity: Pilot) {
  entity.swordControl.meleeSince = entity.swordControl.meleeBufferedUntil = entity.weaponControl.fireBufferedUntil = 0
  entity.swordControl.meleeConsumed = false
  entity.swordControl.swordSwing = undefined
  const dash = dashState(entity)
  if (dash) delete dash.pending
}

export function interruptSword(entity: Pilot) {
  const { swordControl } = entity
  if (swordControl.meleeSince) swordControl.meleeConsumed = true
  if (swordControl.meleeSince || swordControl.swordSwing) swordControl.meleeBufferedUntil = 0
  swordControl.meleeSince = 0
  swordControl.swordSwing = undefined
  const dash = dashState(entity)
  if (dash?.commitment?.kind === 'heavy') {
    delete dash.commitment
    clearPursuit(entity)
  }
}

export function respawn(entity: Pilot) {
  entity.life.revision++
  applyPilotBuild(entity)
  resetVitals(entity.vitals)
  const site = entity.world.policy.respawn(entity.id)
  resetMovement(entity.movement, site?.spawn ?? entity.spawn.position)
  entity.look.aim.yaw = site?.yaw ?? entity.spawn.yaw
  entity.look.aim.pitch = entity.spawn.pitch
  resetAim(entity.look.aimRig, entity.look.aim.shoulder)
  const arsenal = entity.weaponControl.arsenal
  arsenal.primary = freshArsenal().primary
  arsenal.switchUntil = 0
  for (const card of arsenal.cards) card.reloadAt = 0
  entity.world.policy.refillEquipment?.(entity.id)
  entity.life.spawnProtectedUntil = entity.world.tick + ticks(0.8)
  entity.life.killer = undefined
  resetActionTimers(entity)
  clearBufferedInput(entity)
  clearAbilityEffects(entity)
  if (entity.role === 'mech') installTitanActions(entity)
  for (const target of entity.world.entities.values(practiceMotor)) cancelStrike(target)
  emitCombat(entity, { type: 'respawn', point: entity.movement.position })
}

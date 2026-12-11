import { emitCombat } from './events'
import { stepMovement } from '../movement/locomotion'
import { cancelPlunge } from '../movement/plunge'
import { createMotor, resetMovement, setMovementProfile, type MovementMotor } from '../movement/motor'
import { createAimRig, resetAim, type AimInput, type AimState, facingOf, validateAim } from './aim'
import { createVitals, resetVitals, seconds, ticks, type Vitals } from './rules'
import { pilotMovement } from '../movement/pilot'
import { mechMovement } from '../movement/mech'
import { type Vec3, vec } from '../movement/math'
import type { CombatWorld } from './world'
import { dashControl, destroyOwned, loadout, operatorMotor, practiceMotor, swordControl, weaponControl } from './components'
import { clearSpatial } from './spatial'
import { clearEffects } from './effects'
import { freshArsenal, type Arsenal } from './pilot'
import { type GuardState, type RecoveryState, dashState, freshGuard, freshRecovery } from './recovery'
import { type AbilityState, freshAbilities } from './abilities'
import { installTitanActions, restoreActions } from './operator-actions'
import { cancelStrike } from './practice-targets'
import { resetDrone } from './drone'
import { freshRig, type RigState } from './rig'
import { noPatches, type PatchCounts } from '../../content/patches/pilot'
import type { AirCharge } from './air-duel'
import { pilotHealth } from '../../content/combat/pilot'
import { effectivePatches, patchedMovement } from './patches'

export interface PilotOptions {
  id?: string
  spawnYaw?: number
  spawnPitch?: number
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
  /** A confirmed heavy contact plants the attacker for the rest of this swing. */
  stopped?: true
  momentum?: number
  /** Fraction of a base fuel tank spent on this heavy. */
  fuelCharge?: number
  airCharge?: AirCharge
  /** The heavy's camera aim at release. The launch follows it within a cone. */
  launch?: Vec3
  /**
   * A lunge ignites until `travelFrom`, then travels up to `step` per tick toward its target. It steers toward the
   * target until `guideUntil`, then holds its line until the strike starts.
   */
  lunge?: { target: string; direction: Vec3; step: number; travelFrom: number; guideUntil: number }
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
  projectileSequence: number
  arsenal: Arsenal
}

export interface SwordControl {
  meleeAt: number
  meleeBufferedUntil: number
  swordSwing?: SwordSwing
  meleeSince: number
  fuelCharge?: number
  airCharge?: AirCharge
  meleeConsumed: boolean
}

export interface Defense {
  guard: GuardState
  recovery: RecoveryState
  attackLockUntil: number
  /** A parried attacker has reduced steering until this tick. */
  staggerUntil?: number
  /** After a successful parry, the defender's strike on this target is easier to land for a short window. */
  punish?: { target: string; until: number }
  /** Air melee exchange. See `air-melee.ts`. */
  hang?: import('./air-melee').HangState
  /** A spiked pilot that lands before this tick is knocked down. */
  spikeUntil?: number
  knockdown?: import('./air-melee').KnockdownState
  /** Speed held by an Anchor brake or a parry, spent by the next heavy, lunge or dash. See `air-duel.ts`. */
  hoverBrake?: { tick: number; speed: number }
  stored?: import('./air-duel').StoredSpeed
  /** A whiffed heavy or lunge keeps its speed and turns sharper until this tick. */
  carryUntil?: number
  /** Next eligible tick for a confirmed air-combat fuel refund. */
  airFuelAt?: number
}

export interface Pilot {
  readonly kind: 'pilot'
  readonly id: string
  readonly world: CombatWorld
  readonly movement: MovementMotor
  readonly vitals: Vitals
  readonly baseline: { movement: typeof pilotMovement; health: number }
  readonly spawn: { position: Vec3; yaw: number; pitch: number }
  readonly weaponSeed: number
  readonly look: LookState
  readonly life: LifeState
  readonly weaponControl: WeaponControl
  readonly swordControl: SwordControl
  readonly defense: Defense
  readonly abilities: AbilityState
  /** The flight rig and its mechanic's state. See `rig.ts`. */
  readonly rig: RigState
  /** Stackable stat patches. See `patches.ts`. */
  readonly patches: PatchCounts
  role: 'pilot' | 'mech'
}

export const freshDefense = (): Defense => ({ guard: freshGuard(), recovery: freshRecovery(), attackLockUntil: 0,
  staggerUntil: undefined, punish: undefined, hang: undefined, spikeUntil: undefined, knockdown: undefined,
  stored: undefined, hoverBrake: undefined, carryUntil: undefined, airFuelAt: undefined })

export function createPilot(world: CombatWorld, position: Vec3, options: PilotOptions = {}): Pilot {
  const { id = 'player', spawnYaw: yaw = 0, spawnPitch: pitch = -0.07, seed = 0x4b39a221 } = options
  const baseline = { movement: options.pilotTuning ?? pilotMovement, health: options.baseHealth ?? pilotHealth }
  const movement = createMotor(world.terrain, position, baseline.movement)
  stepMovement(movement, { wish: vec(), facing: facingOf(yaw), jump: false, crouch: false })
  return {
    kind: 'pilot', id, world, movement, spawn: { position, yaw, pitch },
    vitals: createVitals(baseline.health), baseline,
    weaponSeed: seed, role: 'pilot',
    abilities: freshAbilities(),
    rig: freshRig(),
    patches: noPatches(),
    look: { aim: { yaw, pitch, ads: false, shoulder: 1 }, aimRig: createAimRig(), recoil: 0, stride: 0 },
    life: { kills: 0, deaths: 0, revision: 0, spawnProtectedUntil: 0, impactAt: 0 },
    weaponControl: { fireAt: 0, fireBufferedUntil: 0, shots: 0, projectileSequence: 0, arsenal: freshArsenal() },
    swordControl: { meleeAt: 0, meleeBufferedUntil: 0, meleeSince: 0, meleeConsumed: false },
    defense: freshDefense(),
  }
}


export function otherPilots(entity: Pilot) { return [...entity.world.entities.values(operatorMotor)].filter(pilot => pilot !== entity) }

export function respawnRemaining(entity: Pilot) { return seconds(entity.vitals.respawnAt - entity.world.tick) }

export function clearAbilityEffects(entity: Pilot) {
  clearSpatial(entity.world, entity.id)
  clearEffects(entity)
  restoreActions(entity)
  resetDrone(entity)
  entity.abilities.rejection = undefined
  cancelPlunge(entity.movement)
  if (dashState(entity)) entity.world.entities.set(entity.id, dashControl, { readyAt: 0 })
  Object.assign(entity.defense, freshDefense())
  delete entity.rig.tether
}

export function resetForPhase(entity: Pilot) {
  clearBufferedInput(entity)
  clearAbilityEffects(entity)
  destroyOwned(entity.world.entities, entity.id)
  entity.weaponControl.arsenal.switchUntil = 0
  for (const slot of entity.weaponControl.arsenal.slots) slot.reloadAt = 0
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
    entities.set(id, dashControl, { readyAt: 0 })
    entities.remove(id, loadout)
    entities.remove(id, swordControl)
    entities.remove(id, weaponControl)
    clearBufferedInput(entity)
    entity.defense.recovery = freshRecovery()
    installTitanActions(entity)
  } else {
    clearAbilityEffects(entity)
    entities.set(id, loadout, entity.abilities)
    entities.set(id, dashControl, { readyAt: 0 })
    entities.set(id, swordControl, entity.swordControl)
    entities.set(id, weaponControl, entity.weaponControl)
  }
  applyRoleProfile(entity)
}

/** Restores the role's movement profile (a pilot's follows its rig and patches) and, for pilots, the health ceiling. */
export function applyRoleProfile(entity: Pilot) {
  if (entity.role === 'mech') {
    setMovementProfile(entity.movement, mechMovement)
    return
  }
  setMovementProfile(entity.movement, patchedMovement(entity.baseline.movement, entity.rig.id, effectivePatches(entity)))
  entity.vitals.max = entity.baseline.health
  entity.vitals.value = Math.min(entity.vitals.max, entity.vitals.value)
}

export function setAim(entity: Pilot, aim: AimInput) {
  entity.look.aim = validateAim(aim)
  if (entity.role === 'mech') entity.look.aim.ads = false
  resetAim(entity.look.aimRig, entity.look.aim.shoulder)
}

export function clearBufferedInput(entity: Pilot) {
  entity.swordControl.meleeSince = entity.swordControl.meleeBufferedUntil = entity.weaponControl.fireBufferedUntil = 0
  entity.swordControl.meleeConsumed = false
  delete entity.defense.guard.bufferedUntil
  const dash = dashState(entity)
  if (dash) {
    delete dash.bufferedUntil
    delete dash.bufferedWish
    delete dash.bufferedFacing
    delete dash.bufferedActionId
  }
  delete entity.swordControl.fuelCharge
  delete entity.swordControl.airCharge
  entity.swordControl.swordSwing = undefined
}

export function interruptSword(entity: Pilot) {
  const { swordControl } = entity
  if (swordControl.meleeSince) swordControl.meleeConsumed = true
  if (swordControl.meleeSince || swordControl.swordSwing) swordControl.meleeBufferedUntil = 0
  swordControl.meleeSince = 0
  delete swordControl.fuelCharge
  delete swordControl.airCharge
  swordControl.swordSwing = undefined
  const dash = dashState(entity)
  if (dash?.commitment?.kind === 'heavy') delete dash.commitment
}

export function respawn(entity: Pilot) {
  entity.life.revision++
  applyRoleProfile(entity)
  resetVitals(entity.vitals)
  const site = entity.world.policy.respawn(entity.id)
  resetMovement(entity.movement, site?.spawn ?? entity.spawn.position)
  entity.look.aim.yaw = site?.yaw ?? entity.spawn.yaw
  entity.look.aim.pitch = entity.spawn.pitch
  resetAim(entity.look.aimRig, entity.look.aim.shoulder)
  for (const slot of entity.weaponControl.arsenal.slots) slot.reloadAt = 0
  entity.weaponControl.arsenal.switchUntil = 0
  entity.life.spawnProtectedUntil = entity.world.tick + ticks(entity.world.policy.spawnProtection?.(entity.id) ?? 0.8)
  entity.life.killer = undefined
  resetActionTimers(entity)
  clearBufferedInput(entity)
  clearAbilityEffects(entity)
  if (entity.role === 'mech') installTitanActions(entity)
  for (const target of entity.world.entities.values(practiceMotor)) cancelStrike(target)
  emitCombat(entity, { type: 'respawn', point: entity.movement.position })
}

import type { FractureState } from '../combat/fracture'
import type { PilotViewState } from '../combat/presentation'
import type { ArenaInput, CombatEventRecord } from '../combat/combat-input'
import type { EntitySnapshot } from '../combat/entity-snapshot'
import type { ArenaState } from '../combat/combat-snapshot'
import { isSecondaryWeapon, type SecondaryWeapon } from '../../content/weapons/pilot'
import { isEquippableAbility, isAbilitySlot, type EquippableAbility } from '../../content/abilities/pilot'
import { facingOf, validateAim, type AimInput } from '../combat/aim'
import { clamp, ticks } from '../combat/rules'
import type { FfaState, ProgressEvent } from './ffa'
import { vec } from '../movement/math'

export const SNAPSHOT_INTERVAL = 3
export const INTERPOLATION_TICKS = ticks(0.1)
export const MAX_REWIND_TICKS = ticks(0.15)
export const SPAWN_PITCH = -0.021

export interface InputCommand {
  sequence: number
  viewTick: number
  moveX: number
  moveZ: number
  yaw: number
  pitch: number
  shoulder: number
  buttons: number
  revision: number
  abilityTarget?: string
  abilityAim?: AimInput
  expectedAbility?: EquippableAbility
}

const button = {
  active: 1 << 0, jump: 1 << 1, jumpHeld: 1 << 2, ads: 1 << 3, fire: 1 << 4,
  reload: 1 << 5, melee: 1 << 6, meleePressed: 1 << 7, boost: 1 << 8,
  switchWeapon: 1 << 9, dropWeapon: 1 << 10, parryPressed: 1 << 11,
  replaceAbility: 1 << 12, abilitySlot: 1 << 13, crouch: 1 << 16, grappleHeld: 1 << 17, grappleReleased: 1 << 18,
  fireHeld: 1 << 19, chargePressed: 1 << 20, slamPressed: 1 << 21, overdrivePressed: 1 << 22, grapplePressed: 1 << 23,
  boostPressed: 1 << 24, dashPressed: 1 << 25,
}
const abilitySlotShift = 14
const abilitySlotMask = 0b11
const maxButtons = (1 << 26) - 1

export function encodeInput(sequence: number, viewTick: number, input: ArenaInput, active: boolean, revision: number): InputCommand {
  const { movement, combat, aim } = input
  let buttons = 0
  if (active) {
    buttons = button.active
    const flags = { ...movement, ...combat, ads: aim.ads }
    for (const key of ['jump', 'jumpHeld', 'ads', 'fire', 'reload', 'melee', 'meleePressed',
      'boost', 'boostPressed', 'crouch', 'switchWeapon', 'dropWeapon', 'parryPressed', 'dashPressed', 'replaceAbility', 'grapplePressed', 'grappleHeld', 'grappleReleased', 'fireHeld', 'chargePressed', 'slamPressed', 'overdrivePressed'] as const) {
      if (flags[key]) buttons |= button[key]
    }
    if (isAbilitySlot(combat.abilitySlot)) buttons |= button.abilitySlot | (combat.abilitySlot << abilitySlotShift)
  }
  return { sequence, viewTick, moveX: active ? movement.wish.x : 0, moveZ: active ? movement.wish.z : 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, revision,
    ...(buttons & button.abilitySlot && !combat.replaceAbility && {
      abilityTarget: combat.abilityTarget, abilityAim: combat.abilityAim, expectedAbility: combat.expectedAbility,
    }),
  }
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const integer = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value)

export function validateInput(value: unknown): InputCommand | undefined {
  if (!record(value)) return
  const { sequence, viewTick, moveX, moveZ, yaw, pitch, shoulder, buttons, revision, abilityTarget, abilityAim, expectedAbility } = value
  if (!integer(sequence) || sequence < 1 || !finite(viewTick) || viewTick < 0
    || !finite(moveX) || !finite(moveZ) || !finite(yaw) || !finite(pitch) || !finite(shoulder)
    || !integer(buttons) || buttons < 0 || buttons > maxButtons || !integer(revision) || revision < 0
    || (abilityTarget !== undefined && (typeof abilityTarget !== 'string' || !abilityTarget.length || abilityTarget.length > 64))) return
  if (expectedAbility !== undefined && !isEquippableAbility(expectedAbility)) return
  let capturedAim: AimInput | undefined
  if (abilityAim !== undefined) {
    if (!record(abilityAim) || !finite(abilityAim.yaw) || !finite(abilityAim.pitch)
      || !finite(abilityAim.shoulder) || typeof abilityAim.ads !== 'boolean') return
    capturedAim = validateAim({ yaw: abilityAim.yaw, pitch: abilityAim.pitch, shoulder: abilityAim.shoulder, ads: abilityAim.ads })
  }
  const aim = validateAim({ yaw, pitch, shoulder, ads: false })
  return { sequence, viewTick, moveX: clamp(moveX, -1, 1), moveZ: clamp(moveZ, -1, 1),
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, revision, abilityTarget, abilityAim: capturedAim, expectedAbility }
}

export function decodeInput(command: InputCommand, hold = false): ArenaInput & { active: boolean } {
  const active = Boolean(command.buttons & button.active)
  const pressed = (flag: number) => active && (command.buttons & flag) !== 0
  const edge = (flag: number) => !hold && pressed(flag)
  return {
    active,
    movement: {
      wish: active ? vec(command.moveX, 0, command.moveZ) : vec(),
      facing: facingOf(command.yaw), jump: edge(button.jump), jumpHeld: pressed(button.jumpHeld),
      crouch: pressed(button.crouch), boost: pressed(button.boost), boostPressed: edge(button.boostPressed),
    },
    combat: {
      fire: edge(button.fire), actionSequence: active ? command.sequence : undefined, fireHeld: pressed(button.fireHeld), chargePressed: edge(button.chargePressed),
      slamPressed: edge(button.slamPressed), overdrivePressed: edge(button.overdrivePressed), reload: edge(button.reload), melee: pressed(button.melee),
      meleePressed: edge(button.meleePressed), switchWeapon: edge(button.switchWeapon), dropWeapon: edge(button.dropWeapon),
      parryPressed: edge(button.parryPressed), dashPressed: edge(button.dashPressed), replaceAbility: edge(button.replaceAbility),
      grapplePressed: edge(button.grapplePressed), grappleHeld: pressed(button.grappleHeld), grappleReleased: edge(button.grappleReleased),
      abilitySlot: edge(button.abilitySlot) ? (command.buttons >> abilitySlotShift) & abilitySlotMask : undefined,
      abilityTarget: edge(button.abilitySlot) ? command.abilityTarget : undefined,
      abilityAim: edge(button.abilitySlot) ? command.abilityAim : undefined,
      expectedAbility: edge(button.abilitySlot) ? command.expectedAbility : undefined,
    },
    aim: { yaw: command.yaw, pitch: command.pitch, shoulder: command.shoulder, ads: pressed(button.ads) },
  }
}

export function idleInput(aim: Pick<AimInput, 'yaw' | 'pitch' | 'shoulder'>, revision: number): InputCommand {
  return { sequence: 0, viewTick: 0, moveX: 0, moveZ: 0, buttons: 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, revision }
}

export type ShopItem = { weapon: SecondaryWeapon; ability?: never }
  | { ability: EquippableAbility; slot?: number; weapon?: never }
export type ShopRequest = { id: number; revision: number } & ShopItem
export interface ShopReply { id: number; ok: boolean }

export function validateShop(value: unknown): ShopRequest | undefined {
  if (!record(value) || !integer(value.id) || value.id < 1 || !integer(value.revision) || value.revision < 0) return
  const { id, revision, weapon, ability, slot } = value
  if (isSecondaryWeapon(weapon) && ability === undefined) return { id, revision, weapon }
  if (isEquippableAbility(ability) && weapon === undefined && (slot === undefined || isAbilitySlot(slot))) {
    return { id, revision, ability, slot }
  }
}

export type OperatorState = Omit<PilotViewState, 'rockets' | 'abilities' | 'pads' | 'fields' | 'mirror'> & {
  seat: number
  spawnProtectedUntil?: number
}

export interface MatchSnapshot {
  tick: number
  ack: number
  self: ArenaState
  operators: OperatorState[]
  entities: EntitySnapshot[]
  fractures?: FractureState[]
  events: CombatEventRecord[]
  shop: ShopReply[]
  credits: number
  progression: ProgressEvent[]
  ffa: FfaState
}

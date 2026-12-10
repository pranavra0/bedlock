import type { FractureState } from '../combat/fracture'
import type { TerrainHole } from '../physics/holes'
import type { PilotViewState } from '../combat/presentation'
import type { ArenaInput, CombatEventRecord } from '../combat/combat-input'
import type { EntitySnapshot } from '../combat/entity-snapshot'
import type { ArenaState } from '../combat/combat-snapshot'
import { facingOf, validateAim, type AimInput } from '../combat/aim'
import { clamp, ticks } from '../combat/rules'
import type { FfaState, ProgressEvent } from './ffa'
import { vec } from '../movement/math'
import { isWeapon, weaponSlots, type PilotWeapon } from '../../content/weapons/pilot'
import { isAbility, type Ability } from '../../content/abilities/pilot'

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
  /** Direct weapon slot selection, sent on the press. */
  selectSlot?: number
}

const button = {
  active: 1 << 0, jump: 1 << 1, jumpHeld: 1 << 2, ads: 1 << 3, fire: 1 << 4, strikePressed: 1 << 5,
  melee: 1 << 6, meleePressed: 1 << 7, boost: 1 << 8,
  parryPressed: 1 << 11,
  deployPressed: 1 << 12, reload: 1 << 13, cycleWeapon: 1 << 14, dropWeapon: 1 << 15, crouch: 1 << 16,
  fireHeld: 1 << 19, pounceHeld: 1 << 20, roarPressed: 1 << 22,
  boostPressed: 1 << 24, dashPressed: 1 << 25,
}
const maxButtons = (1 << 26) - 1

export function encodeInput(sequence: number, viewTick: number, input: ArenaInput, active: boolean, revision: number): InputCommand {
  const { movement, combat, aim } = input
  let buttons = 0
  if (active) {
    buttons = button.active
    const flags = { ...movement, ...combat, ads: aim.ads }
    for (const key of ['jump', 'jumpHeld', 'ads', 'fire', 'melee', 'meleePressed',
      'boost', 'boostPressed', 'crouch', 'deployPressed', 'parryPressed', 'dashPressed', 'reload', 'cycleWeapon', 'dropWeapon', 'fireHeld', 'pounceHeld', 'roarPressed', 'strikePressed'] as const) {
      if (flags[key]) buttons |= button[key]
    }
  }
  return { sequence, viewTick, moveX: active ? movement.wish.x : 0, moveZ: active ? movement.wish.z : 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, revision,
    ...(active && combat.selectSlot !== undefined && { selectSlot: combat.selectSlot }) }
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const integer = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value)

export function validateInput(value: unknown): InputCommand | undefined {
  if (!record(value)) return
  const { sequence, viewTick, moveX, moveZ, yaw, pitch, shoulder, buttons, revision, selectSlot } = value
  if (!integer(sequence) || sequence < 1 || !finite(viewTick) || viewTick < 0
    || !finite(moveX) || !finite(moveZ) || !finite(yaw) || !finite(pitch) || !finite(shoulder)
    || !integer(buttons) || buttons < 0 || buttons > maxButtons || !integer(revision) || revision < 0
    || selectSlot !== undefined && (!integer(selectSlot) || selectSlot < 0 || selectSlot >= weaponSlots)) return
  const aim = validateAim({ yaw, pitch, shoulder, ads: false })
  return { sequence, viewTick, moveX: clamp(moveX, -1, 1), moveZ: clamp(moveZ, -1, 1),
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, revision,
    ...(selectSlot !== undefined && { selectSlot }) }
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
      fire: edge(button.fire), actionSequence: active ? command.sequence : undefined, fireHeld: pressed(button.fireHeld),
      pounceHeld: pressed(button.pounceHeld), roarPressed: edge(button.roarPressed), melee: pressed(button.melee),
      meleePressed: edge(button.meleePressed),
      parryPressed: edge(button.parryPressed), dashPressed: edge(button.dashPressed), deployPressed: edge(button.deployPressed),
      strikePressed: edge(button.strikePressed),
      reload: edge(button.reload), cycleWeapon: edge(button.cycleWeapon), dropWeapon: edge(button.dropWeapon),
      selectSlot: active && !hold ? command.selectSlot : undefined,
    },
    aim: { yaw: command.yaw, pitch: command.pitch, shoulder: command.shoulder, ads: pressed(button.ads) },
  }
}

export function idleInput(aim: Pick<AimInput, 'yaw' | 'pitch' | 'shoulder'>, revision: number): InputCommand {
  return { sequence: 0, viewTick: 0, moveX: 0, moveZ: 0, buttons: 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, revision }
}

export type OperatorState = Omit<PilotViewState, 'rockets' | 'abilities' | 'pads' | 'fields'> & {
  seat: number
  /** Upgrade chips, which raise maximum health and rank the FFA. */
  chips: number
  armor: number
  spawnProtectedUntil?: number
  /** Orbital strikes left, while the pilot holds a barrage. */
  barrage?: number
}

/** The between-life store sells weapons and abilities, handed over on respawn. */
export type ShopItem = { kind: 'weapon'; weapon: PilotWeapon } | { kind: 'ability'; ability: Ability }
export type ShopRequest = { id: number; revision: number } & ShopItem
export type ShopFailure = 'invalid' | 'closed' | 'stale' | 'late' | 'funds' | 'timeout' | 'disconnected'
export type ShopReply = { id: number; revision: number } & ({ ok: true } | { ok: false; reason: ShopFailure })

export function validateShop(value: unknown): ShopRequest | undefined {
  const receipt = shopReceipt(value)
  if (!receipt || !record(value)) return
  if (value.kind === 'weapon' && isWeapon(value.weapon) && value.weapon !== 'pistol') return { ...receipt, kind: 'weapon', weapon: value.weapon }
  if (value.kind === 'ability' && isAbility(value.ability)) return { ...receipt, kind: 'ability', ability: value.ability }
  return undefined
}

export function shopReceipt(value: unknown) {
  if (!record(value) || !integer(value.id) || value.id < 1 || !integer(value.revision) || value.revision < 0) return
  return { id: value.id, revision: value.revision }
}

export interface MatchSnapshot {
  tick: number
  ack: number
  self: ArenaState
  operators: OperatorState[]
  entities: EntitySnapshot[]
  fractures?: FractureState[]
  holes: TerrainHole[]
  events: CombatEventRecord[]
  credits: number
  nextLife: ShopItem[]
  shop: ShopReply[]
  progression: ProgressEvent[]
  ffa: FfaState
}

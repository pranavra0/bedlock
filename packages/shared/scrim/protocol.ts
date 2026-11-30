import type { MatchState } from '../match/protocol'
import type { FfaState } from '../match/ffa'
import type { PilotProjectile } from '../combat/pilot'
import type { PilotWeapon } from '../../content/weapons/pilot'
import type { AimInput } from '../combat/aim'
import { facingOf, validateAim } from '../combat/aim'
import type { ArenaInput, ArenaState, CombatEvent } from '../combat/arena'
import { clamp, ticks } from '../combat/rules'
import { ACTIVE_SLOTS, EQUIPMENT_SLOTS, type LoadoutCommand, type ShopResult } from '../items/loadout'
import type { MovementMode } from '../movement/controller'
import { vec, type Vec3 } from '../movement/math'

export const SCRIM_ROOM = 'lambda_scrim'
export const SNAPSHOT_INTERVAL = 3
export const INTERPOLATION_TICKS = ticks(0.1)
export const MAX_REWIND_TICKS = ticks(0.15)
export const SCRIM_SPAWN_PITCH = -0.021

export const scrimSeats = [
  { name: 'Amber', marker: '◆', color: 0xffaa67, spawn: vec(0, 0.018, 9), yaw: 0 },
  { name: 'Mint', marker: '▲', color: 0x83ffdf, spawn: vec(0.72, 0.018, -9), yaw: Math.PI },
] as const

export interface InputCommand {
  sequence: number
  viewTick: number
  moveX: number
  moveZ: number
  yaw: number
  pitch: number
  shoulder: number
  buttons: number
  revision?: number
}

const button = {
  active: 1 << 0, jump: 1 << 1, jumpHeld: 1 << 2, dash: 1 << 3, crouch: 1 << 4,
  ads: 1 << 5, fire: 1 << 6, reload: 1 << 7, melee: 1 << 8, meleePressed: 1 << 9, parry: 1 << 10,
  ability1: 1 << 11, boost: 1 << (11 + ACTIVE_SLOTS), switchWeapon: 1 << (12 + ACTIVE_SLOTS),
  dropWeapon: 1 << (13 + ACTIVE_SLOTS),
}
const maxButtons = (button.dropWeapon << 1) - 1

export function encodeInput(sequence: number, viewTick: number, input: ArenaInput, active: boolean): InputCommand {
  const { movement, combat, aim } = input
  let buttons = 0
  if (active) {
    buttons = button.active
    const flags = { ...movement, ...combat, ads: aim.ads }
    for (const key of ['jump', 'jumpHeld', 'dash', 'crouch', 'ads', 'fire', 'reload', 'melee', 'meleePressed', 'parry',
      'boost', 'switchWeapon', 'dropWeapon'] as const) {
      if (flags[key]) buttons |= button[key]
    }
    for (const slot of combat.abilities) buttons |= button.ability1 << slot
  }
  return { sequence, viewTick, moveX: active ? movement.wish.x : 0, moveZ: active ? movement.wish.z : 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons }
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const integer = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value)

export function validateInput(value: unknown): InputCommand | undefined {
  if (!record(value)) return
  const { sequence, viewTick, moveX, moveZ, yaw, pitch, shoulder, buttons, revision } = value
  if (!integer(sequence) || sequence < 1 || !finite(viewTick) || viewTick < 0
    || !finite(moveX) || !finite(moveZ) || !finite(yaw) || !finite(pitch) || !finite(shoulder)
    || !integer(buttons) || buttons < 0 || buttons > maxButtons
    || revision !== undefined && (!integer(revision) || revision < 0)) return
  const aim = validateAim({ yaw, pitch, shoulder, ads: false })
  return { sequence, viewTick, moveX: clamp(moveX, -1, 1), moveZ: clamp(moveZ, -1, 1),
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, ...(revision !== undefined && { revision }) }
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
      dash: edge(button.dash), crouch: pressed(button.crouch), boost: pressed(button.boost),
    },
    combat: {
      fire: edge(button.fire), reload: edge(button.reload), melee: pressed(button.melee),
      meleePressed: edge(button.meleePressed), parry: edge(button.parry),
      switchWeapon: edge(button.switchWeapon), dropWeapon: edge(button.dropWeapon),
      abilities: Array.from({ length: ACTIVE_SLOTS }, (_, slot) => slot).filter(slot => edge(button.ability1 << slot)),
    },
    aim: { yaw: command.yaw, pitch: command.pitch, shoulder: command.shoulder, ads: pressed(button.ads) },
  }
}

export function idleInput(aim: Pick<AimInput, 'yaw' | 'pitch' | 'shoulder'>): InputCommand {
  return { sequence: 0, viewTick: 0, moveX: 0, moveZ: 0, buttons: 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder }
}

export interface ShopRequest { id: number; command: LoadoutCommand }
export interface ShopReply { id: number; result: ShopResult }

export function validateShop(value: unknown): ShopRequest | undefined {
  if (!record(value) || !integer(value.id) || value.id < 1 || !record(value.command)) return
  const { type, item, slot, items, slots } = value.command
  const itemId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64
  let command: LoadoutCommand
  if ((type === 'buy' || type === 'sell') && itemId(item)) command = { type, item }
  else if (type === 'assign' && itemId(item) && integer(slot) && slot >= 0 && slot < ACTIVE_SLOTS) {
    command = { type, item, slot }
  } else if (type === 'replace' && Array.isArray(items) && items.length <= EQUIPMENT_SLOTS && items.every(itemId)
    && (slots === undefined || (Array.isArray(slots) && slots.length === ACTIVE_SLOTS
      && slots.every(id => id === null || itemId(id))))) {
    command = { type, items, slots }
  } else return
  return { id: value.id, command }
}

export interface OperatorState {
  id: string
  seat: number
  position: Vec3
  velocity: Vec3
  height: number
  grounded: boolean
  sliding: boolean
  mode: MovementMode
  aim: AimInput
  charging: boolean
  parrying: boolean
  reloading: boolean
  tether?: Vec3
  diving: boolean
  shield: number
  health: number
  maxHealth: number
  revision: number
  equipment: readonly string[]
  kills: number
  deaths: number
  weapon?: PilotWeapon
  rockets?: readonly PilotProjectile[]
}

export interface ScrimEvent { owner: string; tick: number; event: CombatEvent }

export interface ScrimSnapshot {
  tick: number
  ack: number
  self: ArenaState
  operators: OperatorState[]
  events: ScrimEvent[]
  shop: ShopReply[]
  match?: MatchState
  ffa?: FfaState
}

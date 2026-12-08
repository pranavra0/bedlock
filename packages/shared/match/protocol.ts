import { isHardware, isFirmware } from '../../content/combat/modifications'
import type { Modification, Socket } from '../combat/modifications'
import { isEquipment, type EquipmentId } from '../../content/combat/equipment'
import type { FractureState } from '../combat/fracture'
import type { PilotViewState } from '../combat/presentation'
import type { ArenaInput, CombatEventRecord } from '../combat/combat-input'
import type { EntitySnapshot } from '../combat/entity-snapshot'
import type { ArenaState } from '../combat/combat-snapshot'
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
  cardId?: number
  selectCard?: number
}

const button = {
  active: 1 << 0, jump: 1 << 1, jumpHeld: 1 << 2, ads: 1 << 3, fire: 1 << 4,
  reload: 1 << 5, melee: 1 << 6, meleePressed: 1 << 7, boost: 1 << 8,
  parryPressed: 1 << 11,
  castCard: 1 << 12, crouch: 1 << 16, grappleHeld: 1 << 17, grappleReleased: 1 << 18,
  fireHeld: 1 << 19, chargePressed: 1 << 20, slamPressed: 1 << 21, overdrivePressed: 1 << 22, grapplePressed: 1 << 23,
  boostPressed: 1 << 24, dashPressed: 1 << 25,
}
const maxButtons = (1 << 26) - 1

export function encodeInput(sequence: number, viewTick: number, input: ArenaInput, active: boolean, revision: number): InputCommand {
  const { movement, combat, aim } = input
  let buttons = 0
  if (active) {
    buttons = button.active
    const flags = { ...movement, ...combat, ads: aim.ads }
    for (const key of ['jump', 'jumpHeld', 'ads', 'fire', 'reload', 'melee', 'meleePressed',
      'boost', 'boostPressed', 'crouch', 'castCard', 'parryPressed', 'dashPressed', 'grapplePressed', 'grappleHeld', 'grappleReleased', 'fireHeld', 'chargePressed', 'slamPressed', 'overdrivePressed'] as const) {
      if (flags[key]) buttons |= button[key]
    }
  }
  return { sequence, viewTick, moveX: active ? movement.wish.x : 0, moveZ: active ? movement.wish.z : 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, revision,
    ...(active && { cardId: combat.cardId, selectCard: combat.selectCard }),
    ...(buttons & button.castCard && { abilityTarget: combat.abilityTarget, abilityAim: combat.abilityAim }),
  }
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const integer = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value)

export function validateInput(value: unknown): InputCommand | undefined {
  if (!record(value)) return
  const { sequence, viewTick, moveX, moveZ, yaw, pitch, shoulder, buttons, revision, abilityTarget, abilityAim, cardId, selectCard } = value
  if (!integer(sequence) || sequence < 1 || !finite(viewTick) || viewTick < 0
    || !finite(moveX) || !finite(moveZ) || !finite(yaw) || !finite(pitch) || !finite(shoulder)
    || !integer(buttons) || buttons < 0 || buttons > maxButtons || !integer(revision) || revision < 0
    || (abilityTarget !== undefined && (typeof abilityTarget !== 'string' || !abilityTarget.length || abilityTarget.length > 64))) return
  if (cardId !== undefined && (!integer(cardId) || cardId < 1)) return
  if (selectCard !== undefined && (!integer(selectCard) || selectCard < 0)) return
  let capturedAim: AimInput | undefined
  if (abilityAim !== undefined) {
    if (!record(abilityAim) || !finite(abilityAim.yaw) || !finite(abilityAim.pitch)
      || !finite(abilityAim.shoulder) || typeof abilityAim.ads !== 'boolean') return
    capturedAim = validateAim({ yaw: abilityAim.yaw, pitch: abilityAim.pitch, shoulder: abilityAim.shoulder, ads: abilityAim.ads })
  }
  const aim = validateAim({ yaw, pitch, shoulder, ads: false })
  return { sequence, viewTick, moveX: clamp(moveX, -1, 1), moveZ: clamp(moveZ, -1, 1),
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, buttons, revision, abilityTarget, abilityAim: capturedAim, cardId, selectCard }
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
      meleePressed: edge(button.meleePressed),
      parryPressed: edge(button.parryPressed), dashPressed: edge(button.dashPressed), castCard: edge(button.castCard),
      grapplePressed: edge(button.grapplePressed), grappleHeld: pressed(button.grappleHeld), grappleReleased: edge(button.grappleReleased),
      cardId: active ? command.cardId : undefined,
      abilityTarget: edge(button.castCard) ? command.abilityTarget : undefined,
      abilityAim: edge(button.castCard) ? command.abilityAim : undefined,
      selectCard: active && !hold ? command.selectCard : undefined,
    },
    aim: { yaw: command.yaw, pitch: command.pitch, shoulder: command.shoulder, ads: pressed(button.ads) },
  }
}

export function idleInput(aim: Pick<AimInput, 'yaw' | 'pitch' | 'shoulder'>, revision: number): InputCommand {
  return { sequence: 0, viewTick: 0, moveX: 0, moveZ: 0, buttons: 0,
    yaw: aim.yaw, pitch: aim.pitch, shoulder: aim.shoulder, revision }
}

export type ShopItem = { kind?: 'card'; equipment: EquipmentId } | (Modification & {
  socket: Socket
  incumbent: string | null
  price: number
})
export type ShopRequest = { id: number; revision: number } & ShopItem
export type ShopFailure = 'invalid' | 'closed' | 'stale' | 'late' | 'funds' | 'timeout' | 'disconnected'
export type ShopReply = { id: number; revision: number } & (
  { ok: true; installed?: Modification & { socket: Socket } } | { ok: false; reason: ShopFailure }
)

export function validateShop(value: unknown): ShopRequest | undefined {
  const receipt = shopReceipt(value)
  if (!receipt || !record(value)) return
  const { kind, equipment, modification, socket, incumbent, price } = value
  if (kind === 'card' || kind === undefined) {
    if (isEquipment(equipment)) return { ...receipt, kind, equipment }
    return
  }
  if ((socket !== 0 && socket !== 1) || (incumbent !== null && typeof incumbent !== 'string') || !integer(price)) return
  const order = { ...receipt, socket, incumbent, price } as const
  if (kind === 'hardware' && isHardware(modification)) return { ...order, kind, modification }
  if (kind === 'firmware' && isFirmware(modification)) return { ...order, kind, modification }
}

export function shopReceipt(value: unknown) {
  if (!record(value) || !integer(value.id) || value.id < 1 || !integer(value.revision) || value.revision < 0) return
  return { id: value.id, revision: value.revision }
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
  credits: number
  nextLife: EquipmentId[]
  shop: ShopReply[]
  progression: ProgressEvent[]
  ffa: FfaState
}

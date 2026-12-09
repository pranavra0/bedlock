import { getOperator, operators } from './world'
import { isDead, clamp, ticks } from '../combat/rules'
import { swordTuning } from '../../content/weapons/pilot'
import type { CombatPose } from '../combat/hitboxes'
import type { Pilot } from '../combat/combatant'
import { vec, plus, scale, minus } from '../movement/math'
import type { Match, Operator } from './world'
import { validateInput, validateShop, shopReceipt, type ShopFailure, type ShopItem, type ShopReply, type ShopRequest, decodeInput, idleInput, MAX_REWIND_TICKS } from './protocol'
import { canPlay } from './round'
import { shopDeadline } from './ffa'
import { pilotWeapons } from '../../content/weapons/pilot'
import { pilotAbilities } from '../../content/abilities/pilot'

const inputLimit = 12

const inputHoldTicks = Math.max(5, ticks(swordTuning.lightWindup))

export interface HistoryPose extends CombatPose { revision: number; warps: number }

export function idleFor(arena: Pilot) {
  return { movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: false, melee: false, meleePressed: false }, aim: arena.look.aim }
}

export function queueInput(match: Match, id: string, message: unknown) {
  const player = getOperator(match, id)
  const command = validateInput(message)
  if (!canPlay(match) || !player || !command || command.sequence <= player.lastSequence || player.queue.length >= inputLimit
    || command.revision !== player.life.revision || isDead(player.vitals)) return false
  player.lastSequence = command.sequence
  player.queue.push(command)
  return true
}

export const shopPrice = (item: ShopItem) => item.kind === 'weapon' ? pilotWeapons[item.weapon].price : pilotAbilities[item.ability].price

function shopFailure(match: Match, player: Operator, request: ShopRequest, tick: number): ShopFailure | undefined {
  if (player.life.revision !== request.revision) return 'stale'
  if (match.status !== 'live' || player.role !== 'pilot' || !isDead(player.vitals)) return 'closed'
  if (tick >= (shopDeadline(player.vitals.respawnAt, match.endAt) ?? 0)) return 'late'
  return undefined
}

/** Checks a store request now and queues it for the next tick. A reply comes back only on refusal. */
export function queuePurchase(match: Match, id: string, message: unknown): ShopReply | undefined {
  const receipt = shopReceipt(message)
  if (!receipt) return
  const player = getOperator(match, id)
  if (!player) return { ...receipt, ok: false, reason: 'closed' }
  if (receipt.revision !== player.life.revision || receipt.id <= player.lastShop) return { ...receipt, ok: false, reason: 'stale' }
  player.lastShop = receipt.id
  const request = validateShop(message)
  if (!request) return { ...receipt, ok: false, reason: 'invalid' }
  const reason = shopFailure(match, player, request, match.tick + 1)
  if (reason) return { ...receipt, ok: false, reason }
  player.shops.push(request)
  return undefined
}

function commitPurchases(match: Match, player: Operator, tick: number) {
  for (const request of player.shops.splice(0)) {
    const { id, revision, ...item } = request
    const cost = shopPrice(item)
    const reason = shopFailure(match, player, request, tick) ?? (player.progress.credits < cost ? 'funds' : undefined)
    if (reason) {
      player.replies.push({ id, revision, ok: false, reason })
      continue
    }
    player.progress.credits -= cost
    player.nextLife.push(item)
    player.replies.push({ id, revision, ok: true })
  }
}

export function applyCommands(match: Match, tick: number) {
  return operators(match).map(player => {
    commitPurchases(match, player, tick)
    const command = player.queue.shift()
    if (command) {
      player.ack = command.sequence
      player.lastInput = command
      player.lastInputAt = tick
    }
    const currentLife = player.lastInput.revision === player.life.revision
    const input = decodeInput(currentLife && tick - player.lastInputAt <= inputHoldTicks ? player.lastInput
      : idleInput(currentLife ? player.lastInput : player.look.aim, player.life.revision), !command)
    return { pilot: player, input, initiative: player.seat }
  })
}

export function recordHistory(match: Match) {
  for (const arena of operators(match)) {
    const { history } = arena
    history.set(match.tick, { position: { ...arena.movement.position }, height: arena.movement.height,
      revision: arena.life.revision, warps: arena.abilities.warps })
    history.delete(match.tick - MAX_REWIND_TICKS - 1)
  }
}

export function rewindPose(match: Match, source: string, opponent: Pilot): CombatPose | undefined {
  const viewTick = getOperator(match, source)?.lastInput.viewTick ?? 0
  if (viewTick === 0) return
  const at = clamp(viewTick, match.tick - MAX_REWIND_TICKS, match.tick)
  const history = getOperator(match, opponent.id)?.history
  const start = history?.get(Math.floor(at))
  const end = history?.get(Math.ceil(at))
  // A past life or the far side of a teleport must never receive the hit.
  if (!start || start.revision !== opponent.life.revision || start.warps !== opponent.abilities.warps) return
  if (!end || end.revision !== start.revision || end.warps !== start.warps) return start
  return { position: plus(start.position, scale(minus(end.position, start.position), at % 1)), height: start.height }
}

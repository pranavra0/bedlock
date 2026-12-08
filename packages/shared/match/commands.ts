import { getOperator, operators } from './world'
import { isDead, clamp, ticks } from '../combat/rules'
import { swordTuning } from '../../content/weapons/pilot'
import type { CombatPose } from '../combat/hitboxes'
import type { Pilot } from '../combat/combatant'
import { vec, plus, scale, minus } from '../movement/math'
import { equipment } from '../../content/combat/equipment'
import type { Match, Operator } from './world'
import { validateInput, validateShop, shopReceipt, type ShopFailure, type ShopReply, type ShopRequest, decodeInput, idleInput, MAX_REWIND_TICKS } from './protocol'
import { canPlay } from './round'
import { shopDeadline } from './ffa'
import { installModification, modificationIncumbent, modificationPrice, modificationSocket } from '../combat/modifications'

const inputLimit = 12

const inputHoldTicks = Math.max(5, ticks(swordTuning.lightWindup))

export interface HistoryPose extends CombatPose { revision: number; warps: number }

export function idleFor(arena: Pilot) {
  return { movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false }, aim: arena.look.aim }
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

function shopFailure(match: Match, player: Operator, request: ShopRequest, tick: number): ShopFailure | undefined {
  if (player.life.revision !== request.revision) return 'stale'
  if (match.status !== 'live' || player.role !== 'pilot' || !isDead(player.vitals)) return 'closed'
  if (tick >= (shopDeadline(player.vitals.respawnAt, match.endAt) ?? 0)) return 'late'
  if ('equipment' in request && !equipment[request.equipment].available) return 'invalid'
}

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
}

function commitPurchases(match: Match, player: Operator, tick: number) {
  for (const request of player.shops.splice(0)) {
    const { id, revision } = request
    const { build, progress } = player
    const cost = 'equipment' in request ? equipment[request.equipment].price : modificationPrice(build, request)
    let reason = shopFailure(match, player, request, tick)
    if (!reason && !('equipment' in request)) {
      const { kind, socket, incumbent, price } = request
      if (modificationIncumbent(build, kind, socket) !== incumbent || cost !== price) reason = 'stale'
      else if (modificationSocket(build, request, socket) !== socket) reason = 'invalid'
    }
    if (!reason && progress.credits < cost) reason = 'funds'
    if (reason) {
      player.replies.push({ id, revision, ok: false, reason })
      continue
    }
    if ('equipment' in request) {
      player.nextLife.push(request.equipment)
      player.replies.push({ id, revision, ok: true })
    } else {
      const { kind, socket } = request
      if (!installModification(player, request, socket)) {
        player.replies.push({ id, revision, ok: false, reason: 'invalid' })
        continue
      }
      const installed = kind === 'hardware' ? { kind, modification: request.modification, socket } as const
        : { kind, modification: request.modification, socket } as const
      player.replies.push({ id, revision, ok: true, installed })
    }
    progress.credits -= cost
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

import { getOperator, operators } from './world'
import { isDead, clamp, ticks } from '../combat/rules'
import { swordTuning } from '../../content/weapons/pilot'
import type { CombatPose } from '../combat/hitboxes'
import type { Pilot } from '../combat/combatant'
import { vec, plus, scale, minus } from '../movement/math'
import type { Match } from './world'
import { validateInput, validateShop, decodeInput, idleInput, MAX_REWIND_TICKS } from './protocol'
import { canPlay } from './round'
import { transact } from './loot'

const inputLimit = 12

const inputHoldTicks = Math.max(5, ticks(swordTuning.lightWindup))

const shopLimit = 6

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

export function queuePurchase(match: Match, id: string, message: unknown) {
  const player = getOperator(match, id)
  const request = validateShop(message)
  if (match.status !== 'live' || !player || !isDead(player.vitals) || !request || request.revision !== player.life.revision
    || request.id <= player.lastShop || player.shops.length >= shopLimit) return false
  player.lastShop = request.id
  player.shops.push(request)
  return true
}

export function applyCommands(match: Match, tick: number, active: boolean) {
  return operators(match).map(player => {
    const command = player.queue.shift()
    if (command) {
      player.ack = command.sequence
      player.lastInput = command
      player.lastInputAt = tick
    }
    const currentLife = player.lastInput.revision === player.life.revision
    const input = decodeInput(currentLife && tick - player.lastInputAt <= inputHoldTicks ? player.lastInput
      : idleInput(currentLife ? player.lastInput : player.look.aim, player.life.revision), !command)
    player.currentInput = input
    for (const request of player.shops.splice(0)) {
      player.replies.push({ id: request.id, ok: active && match.status === 'live' && transact(match, player, request) })
    }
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

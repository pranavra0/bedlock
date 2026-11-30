import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground } from '../../packages/content/maps/playground'
import { CombatArena, type CombatEvent, type CombatPose } from '../../packages/shared/combat/arena'
import { clamp } from '../../packages/shared/combat/rules'
import { minus, plus, scale } from '../../packages/shared/movement/math'
import { createStage } from '../../packages/shared/physics/stage'
import {
  decodeInput, idleInput, MAX_REWIND_TICKS, SCRIM_SPAWN_PITCH, scrimSeats, validateInput, validateShop,
  type InputCommand, type OperatorState, type ScrimEvent, type ScrimSnapshot, type ShopReply, type ShopRequest,
} from '../../packages/shared/scrim/protocol'

const inputLimit = 12
const inputHoldTicks = 5
const shopLimit = 6

interface HistoryPose extends CombatPose { revision: number }

interface Operator {
  arena: CombatArena
  seat: number
  queue: InputCommand[]
  lastInput: InputCommand
  lastInputAt: number
  lastSequence: number
  ack: number
  shops: ShopRequest[]
  lastShop: number
  replies: ShopReply[]
  history: Map<number, HistoryPose>
}

export class Scrim {
  private readonly operators = new Map<string, Operator>()
  private events: ScrimEvent[] = []
  tick = 0

  join(id: string) {
    const seat = scrimSeats.findIndex((_, index) => ![...this.operators.values()].some(player => player.seat === index))
    if (seat < 0 || this.operators.has(id)) return false
    const { spawn, yaw } = scrimSeats[seat]
    const arena = new CombatArena(createStage(playground), spawn, [], sandboxItems,
      event => this.events.push({ owner: id, tick: this.tick, event }), true, undefined, {
        id, spawnYaw: yaw, spawnPitch: SCRIM_SPAWN_PITCH,
        opponents: () => [...this.operators.values()].map(operator => operator.arena).filter(other => other.id !== id),
        rewind: other => this.rewind(other, this.operators.get(id)?.lastInput.viewTick ?? 0),
      })
    arena.tick = this.tick
    this.operators.set(id, {
      arena, seat, queue: [], lastInput: idleInput(arena.aimInput), lastInputAt: this.tick, lastSequence: 0,
      ack: 0, shops: [], lastShop: 0, replies: [], history: new Map(),
    })
    return true
  }

  leave(id: string) {
    const operator = this.operators.get(id)
    if (!operator) return
    this.operators.delete(id)
    operator.arena.dispose()
  }

  dispose() {
    for (const id of this.operators.keys()) this.leave(id)
  }

  input(id: string, message: unknown) {
    const player = this.operators.get(id)
    const command = validateInput(message)
    if (!player || !command || command.sequence <= player.lastSequence || player.queue.length >= inputLimit) return false
    player.lastSequence = command.sequence
    player.queue.push(command)
    return true
  }

  shop(id: string, message: unknown) {
    const player = this.operators.get(id)
    const request = validateShop(message)
    if (!player || !request || request.id <= player.lastShop || player.shops.length >= shopLimit) return false
    player.lastShop = request.id
    player.shops.push(request)
    return true
  }

  step() {
    this.tick++
    const turns = [...this.operators.values()].map(player => {
      player.arena.beginTick()
      const command = player.queue.shift()
      if (command) {
        player.ack = command.sequence
        player.lastInput = command
        player.lastInputAt = this.tick
      }
      const input = decodeInput(this.tick - player.lastInputAt <= inputHoldTicks ? player.lastInput
        : idleInput(player.lastInput), !command)
      return { player, input }
    })
    const ready = turns.filter(({ player, input }) => {
      const { arena } = player
      for (const { id, command } of player.shops.splice(0)) {
        player.replies.push({ id, result: arena.shop(command) })
      }
      if (!input.active) arena.clearBufferedInput()
      const advance = arena.advance(input)
      player.history.set(this.tick, {
        position: { ...arena.movement.position }, height: arena.movement.height, revision: arena.revision,
      })
      player.history.delete(this.tick - MAX_REWIND_TICKS - 1)
      return advance
    })
    // Alternate who resolves first so a simultaneous lethal hit has no fixed seat advantage.
    if (this.tick % 2) ready.reverse()
    for (const { player, input } of ready) player.arena.resolve(input.combat)
  }

  snapshots(): Map<string, ScrimSnapshot> {
    const operators = [...this.operators.values()].map(({ seat, arena }): OperatorState => ({
      id: arena.id, seat, position: arena.movement.position, velocity: arena.movement.velocity,
      height: arena.movement.height, grounded: arena.movement.grounded, sliding: arena.movement.sliding,
      mode: arena.movement.mode, aim: arena.aimInput, charging: arena.chargingMelee, parrying: arena.parrying,
      reloading: arena.reloadRemaining > 0, health: arena.player.value, maxHealth: arena.player.max,
      tether: arena.effects.tether, diving: arena.effects.diving,
      shield: arena.player.shield, revision: arena.revision, equipment: [...arena.loadout.owned],
      kills: arena.kills, deaths: arena.deaths,
    }))
    const events = this.events
    this.events = []
    return new Map([...this.operators].map(([id, player]) => [id, {
      tick: this.tick, ack: player.ack, self: player.arena.snapshot(), operators,
      events: events.filter(({ owner, event }) => owner === id || this.publicEvent(event)),
      shop: player.replies.splice(0),
    }]))
  }

  private publicEvent(event: CombatEvent) {
    return event.type !== 'hurt' && event.type !== 'hit' && event.type !== 'abilityDenied'
  }

  private rewind(opponent: CombatArena, viewTick: number): CombatPose | undefined {
    if (viewTick === 0) return
    const at = clamp(viewTick, this.tick - MAX_REWIND_TICKS, this.tick)
    const history = this.operators.get(opponent.id)?.history
    const start = history?.get(Math.floor(at))
    const end = history?.get(Math.ceil(at))
    // A past life or the far side of a teleport must never receive the hit.
    if (!start || start.revision !== opponent.revision) return
    if (!end || end.revision !== start.revision) return start
    return { position: plus(start.position, scale(minus(end.position, start.position), at % 1)), height: start.height }
  }
}

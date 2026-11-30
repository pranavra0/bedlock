import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground } from '../../packages/content/maps/playground'
import { CombatArena, type CombatEvent, type CombatPose, type ArenaOptions } from '../../packages/shared/combat/arena'
import type { ItemDefinition, LoadoutCommand, ShopResult } from '../../packages/shared/items/loadout'
import type { StageBox } from '../../packages/shared/physics/stage'
import type { Vec3 } from '../../packages/shared/movement/math'
import { clamp } from '../../packages/shared/combat/rules'
import { minus, plus, scale } from '../../packages/shared/movement/math'
import { createStage } from '../../packages/shared/physics/stage'
import { activeSlot } from '../../packages/shared/combat/pilot'
import {
  decodeInput, idleInput, MAX_REWIND_TICKS, SCRIM_SPAWN_PITCH, scrimSeats, validateInput, validateShop,
  type InputCommand, type OperatorState, type ScrimEvent, type ScrimSnapshot, type ShopReply, type ShopRequest,
} from '../../packages/shared/scrim/protocol'

const inputLimit = 12
const inputHoldTicks = 5
const shopLimit = 6

interface HistoryPose extends CombatPose { revision: number }

export interface Operator {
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

interface SessionMap {
  seats: readonly { spawn: Vec3; yaw: number }[]
  boxes: StageBox[]
  items: readonly ItemDefinition[]
  sandbox: boolean
  seed?: number
}

const practice: SessionMap = { seats: scrimSeats, boxes: playground, items: sandboxItems, sandbox: true }

export class ArenaSession {
  protected readonly operators = new Map<string, Operator>()
  private events: ScrimEvent[] = []
  tick = 0

  constructor(private readonly map: SessionMap = practice) {}

  protected arenaOptions(_id: string, _seat: number): ArenaOptions { return {} }
  protected canPlay() { return true }
  protected transact(player: Operator, command: LoadoutCommand): ShopResult { return player.arena.shop(command) }
  protected beforeStep() {}
  protected afterStep() {}

  join(id: string, assignedSeat?: number) {
    const seat = assignedSeat ?? this.map.seats.findIndex((_, index) =>
      ![...this.operators.values()].some(player => player.seat === index))
    if (!this.map.seats[seat] || this.operators.has(id) || [...this.operators.values()].some(player => player.seat === seat)) return false
    const { spawn, yaw } = this.map.seats[seat]
    const arena = new CombatArena(createStage(this.map.boxes), spawn, [], this.map.items,
      event => this.events.push({ owner: id, tick: this.tick, event }), this.map.sandbox, this.map.seed, {
        id, spawnYaw: yaw, spawnPitch: SCRIM_SPAWN_PITCH, ...this.arenaOptions(id, seat),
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
    if (!this.canPlay() || !player || !command || command.sequence <= player.lastSequence || player.queue.length >= inputLimit
      || player.arena.arsenal && command.revision !== player.arena.revision) return false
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
    this.beforeStep()
    const active = this.canPlay()
    const turns = [...this.operators.values()].map(player => {
      player.arena.beginTick()
      const command = player.queue.shift()
      if (command) {
        player.ack = command.sequence
        player.lastInput = command
        player.lastInputAt = this.tick
      }
      const currentLife = !player.arena.arsenal || player.lastInput.revision === player.arena.revision
      const input = decodeInput(currentLife && this.tick - player.lastInputAt <= inputHoldTicks ? player.lastInput
        : idleInput(currentLife ? player.lastInput : player.arena.aimInput), !command)
      return { player, input }
    })
    const ready = turns.filter(({ player, input }) => {
      const { arena } = player
      for (const { id, command } of player.shops.splice(0)) {
        player.replies.push({ id, result: this.transact(player, command) })
      }
      if (!active) return false
      if (!input.active) arena.clearBufferedInput()
      const advance = arena.advance(input)
      player.history.set(this.tick, {
        position: { ...arena.movement.position }, height: arena.movement.height, revision: arena.revision,
      })
      player.history.delete(this.tick - MAX_REWIND_TICKS - 1)
      return advance
    })
    // Rotate resolution order so one seat does not always resolve a simultaneous lethal hit first.
    if (ready.length > 1) {
      const first = this.tick % ready.length
      ready.push(...ready.splice(0, first))
    }
    for (const { player, input } of ready) player.arena.resolve(input.combat)
    if (active) for (const { arena } of this.operators.values()) arena.advanceProjectiles()
    this.afterStep()
  }

  protected receivesSnapshots(_id: string) { return true }

  snapshots(): Map<string, ScrimSnapshot> {
    const operators = [...this.operators.values()].map(({ seat, arena }): OperatorState => ({
      id: arena.id, seat, position: arena.movement.position, velocity: arena.movement.velocity,
      height: arena.movement.height, grounded: arena.movement.grounded, sliding: arena.movement.sliding,
      mode: arena.movement.mode, aim: arena.aimInput, charging: arena.chargingMelee, parrying: arena.parrying,
      reloading: arena.reloadRemaining > 0, health: arena.player.value, maxHealth: arena.player.max,
      tether: arena.effects.tether, diving: arena.effects.diving,
      shield: arena.player.shield, revision: arena.revision, equipment: [...arena.loadout.owned],
      kills: arena.kills, deaths: arena.deaths,
      ...(arena.arsenal && { weapon: activeSlot(arena.arsenal).weapon,
        rockets: arena.arsenal.projectiles.map(rocket => ({ ...rocket })) }),
    }))
    const events = this.events
    this.events = []
    const snapshots = new Map<string, ScrimSnapshot>()
    for (const [id, player] of this.operators) {
      const shop = player.replies.splice(0)
      if (!this.receivesSnapshots(id)) continue
      snapshots.set(id, {
        tick: this.tick, ack: player.ack, self: player.arena.snapshot(), operators,
        events: events.filter(({ owner, event }) => owner === id || this.publicEvent(event)), shop,
      })
    }
    return snapshots
  }

  protected publicEvent(event: CombatEvent) {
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

export class Scrim extends ArenaSession {}

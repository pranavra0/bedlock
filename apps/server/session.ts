import { sluiceSolids, sluiceSeats } from '../../packages/content/maps/sluice'
import type { CombatArena, CombatEvent, CombatPose, ArenaOptions } from '../../packages/shared/combat/arena'
import { clamp } from '../../packages/shared/combat/rules'
import { minus, plus, scale } from '../../packages/shared/movement/math'
import { createCombatWorld, disposeCombatWorld, removePilot, spawnPilot, stepCombat } from '../../packages/shared/combat/world'
import { activeSlot } from '../../packages/shared/combat/pilot'
import {
  decodeInput, idleInput, MAX_REWIND_TICKS, SPAWN_PITCH, validateInput, validateShop,
  type InputCommand, type OperatorState, type MatchSnapshot, type ShopReply, type ShopRequest,
} from '../../packages/shared/match/protocol'

const inputLimit = 12
const inputHoldTicks = 5
const shopLimit = 6

interface HistoryPose extends CombatPose { revision: number; warps: number }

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
  currentInput: ReturnType<typeof decodeInput>
}

export abstract class ArenaSession {
  protected readonly operators = new Map<string, Operator>()
  protected readonly combat = createCombatWorld(sluiceSolids, true)
  tick = 0

  constructor(private readonly combatSeed: number) {
    this.combat.rewind = (source, target) => this.rewind(target, this.operators.get(source)?.lastInput.viewTick ?? 0)
  }

  protected abstract arenaOptions(id: string, seat: number): ArenaOptions
  protected abstract canPlay(): boolean
  protected abstract transact(player: Operator, request: ShopRequest): boolean
  protected abstract beforeStep(): void
  protected abstract afterStep(): void
  protected abstract progressFor(id: string): Pick<MatchSnapshot, 'ffa' | 'credits' | 'progression'>

  join(id: string, assignedSeat?: number) {
    const seat = assignedSeat ?? sluiceSeats.findIndex((_, index) =>
      ![...this.operators.values()].some(player => player.seat === index))
    if (!sluiceSeats[seat] || this.operators.has(id) || [...this.operators.values()].some(player => player.seat === seat)) return false
    const { spawn, yaw } = sluiceSeats[seat]
    const arena = spawnPilot(this.combat, spawn, {
      id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH, ...this.arenaOptions(id, seat),
    }, [], false, this.combatSeed ^ Math.imul(seat + 1, 0x4e5b361d))
    this.operators.set(id, {
      arena, seat, queue: [], lastInput: idleInput(arena.aimInput, arena.revision), lastInputAt: this.tick, lastSequence: 0,
      ack: 0, shops: [], lastShop: 0, replies: [], history: new Map(),
      currentInput: decodeInput(idleInput(arena.aimInput, arena.revision)),
    })
    return true
  }

  leave(id: string) {
    const operator = this.operators.get(id)
    if (!operator) return
    this.operators.delete(id)
    removePilot(this.combat, id)
  }

  dispose() {
    this.operators.clear()
    disposeCombatWorld(this.combat)
  }

  input(id: string, message: unknown) {
    const player = this.operators.get(id)
    const command = validateInput(message)
    if (!this.canPlay() || !player || !command || command.sequence <= player.lastSequence || player.queue.length >= inputLimit
      || command.revision !== player.arena.revision || player.arena.player.dead) return false
    player.lastSequence = command.sequence
    player.queue.push(command)
    return true
  }

  shop(id: string, message: unknown) {
    const player = this.operators.get(id)
    const request = validateShop(message)
    if (!this.canPlay() || !player || !player.arena.player.dead || !request || request.revision !== player.arena.revision
      || request.id <= player.lastShop || player.shops.length >= shopLimit) return false
    player.lastShop = request.id
    player.shops.push(request)
    return true
  }

  step() {
    this.tick++
    this.beforeStep()
    const active = this.canPlay()
    const turns = [...this.operators.values()].map(player => {
      const command = player.queue.shift()
      if (command) {
        player.ack = command.sequence
        player.lastInput = command
        player.lastInputAt = this.tick
      }
      const currentLife = player.lastInput.revision === player.arena.revision
      const input = decodeInput(currentLife && this.tick - player.lastInputAt <= inputHoldTicks ? player.lastInput
        : idleInput(currentLife ? player.lastInput : player.arena.aimInput, player.arena.revision), !command)
      player.currentInput = input
      return { player, input }
    })
    for (const { player } of turns) {
      for (const request of player.shops.splice(0)) {
        player.replies.push({ id: request.id, ok: active && this.transact(player, request) })
      }
    }
    stepCombat(this.combat, turns.map(({ player, input }) => ({ pilot: player.arena, input })), active)
    if (active) for (const { arena, history } of this.operators.values()) {
      history.set(this.tick, { position: { ...arena.movement.position }, height: arena.movement.height,
        revision: arena.revision, warps: arena.abilities.warps })
      history.delete(this.tick - MAX_REWIND_TICKS - 1)
    }
    this.afterStep()
  }

  protected abstract receivesSnapshots(id: string): boolean

  snapshots(): Map<string, MatchSnapshot> {
    const operators = [...this.operators.values()].map(({ seat, arena }): OperatorState => ({
      id: arena.id, seat, position: arena.movement.position, velocity: arena.movement.velocity,
      height: arena.movement.height, grounded: arena.movement.grounded,
      aim: arena.aimInput, charging: arena.chargingMelee, reloading: arena.reloadRemaining > 0,
      boost: arena.movement.rocket.direction, plunging: arena.movement.rocket.plunge > 0,
      health: arena.player.value, maxHealth: arena.player.max, revision: arena.revision,
      weapon: activeSlot(arena.arsenal).weapon, role: arena.role,
      rockets: arena.arsenal.projectiles.map(rocket => ({ ...rocket })),
      abilities: arena.abilities.projectiles.map(({ struck: _struck, ...projectile }) => projectile),
      mechRockets: arena.mechRockets.map(({ id, position, direction, distance, owner }) => ({ id, position, direction, distance, owner })),
      pad: arena.abilities.pad, gravity: arena.abilities.field, rail: arena.player.dead ? undefined : arena.abilities.rail,
      mirror: arena.mirror, guarding: arena.guarding, recovering: arena.recovering, mark: arena.abilities.mark,
      landing: arena.abilities.landing, knockedDown: arena.knockedDown && !arena.player.dead, warps: arena.abilities.warps,
      knockdownAvailableAt: arena.knockdownAvailableAt,
    }))
    const events = this.combat.events.splice(0)
    const snapshots = new Map<string, MatchSnapshot>()
    for (const [id, player] of this.operators) {
      const shop = player.replies.splice(0)
      if (!this.receivesSnapshots(id)) continue
      snapshots.set(id, {
        tick: this.tick, ack: player.ack, self: player.arena.snapshot(), operators,
        events: events.filter(({ owner, event }) => owner === id || this.publicEvent(event)), shop,
        ...this.progressFor(id),
      })
    }
    return snapshots
  }

  protected publicEvent(event: CombatEvent) {
    return event.type !== 'hurt' && event.type !== 'hit'
  }

  private rewind(opponent: CombatArena, viewTick: number): CombatPose | undefined {
    if (viewTick === 0) return
    const at = clamp(viewTick, this.tick - MAX_REWIND_TICKS, this.tick)
    const history = this.operators.get(opponent.id)?.history
    const start = history?.get(Math.floor(at))
    const end = history?.get(Math.ceil(at))
    // A past life or the far side of a teleport must never receive the hit.
    if (!start || start.revision !== opponent.revision || start.warps !== opponent.abilities.warps) return
    if (!end || end.revision !== start.revision || end.warps !== start.warps) return start
    return { position: plus(start.position, scale(minus(end.position, start.position), at % 1)), height: start.height }
  }
}


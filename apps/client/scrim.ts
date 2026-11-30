import type { Room } from '@colyseus/sdk'
import { Vector3 } from 'three'
import { vesperItems } from '../../packages/content/items/vesper'
import { vesperBoxes, vesperSeats, vesperTraversal } from '../../packages/content/maps/vesper'
import { MATCH_ROOM, type MatchState } from '../../packages/shared/match/protocol'
import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground } from '../../packages/content/maps/playground'
import { CombatArena, type ArenaInput, type CombatEvent } from '../../packages/shared/combat/arena'
import { clamp } from '../../packages/shared/combat/rules'
import type { LoadoutCommand, ShopResult } from '../../packages/shared/items/loadout'
import { length, minus, plus, scale } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { createStage } from '../../packages/shared/physics/stage'
import {
  decodeInput, encodeInput, INTERPOLATION_TICKS, SCRIM_ROOM, SCRIM_SPAWN_PITCH, scrimSeats,
  type InputCommand, type OperatorState, type ScrimEvent, type ScrimSnapshot,
} from '../../packages/shared/scrim/protocol'

export type OnlineMode = 'scrim' | 'match'
export type EventPhase = 'predicted' | 'confirmed' | 'remote'

interface Handlers {
  ready(arena: CombatArena): void
  snapshot(snapshot: ScrimSnapshot, snapped: boolean): void
  event(event: CombatEvent, phase: EventPhase, owner: string): void
  closed(): void
}

const predictedEvents = new Set<CombatEvent['type']>([
  'shot', 'melee', 'reload', 'dash', 'footstep', 'land', 'ability', 'telegraph', 'parry', 'area',
])

export function predicts(event: CombatEvent) {
  return predictedEvents.has(event.type) && !(event.type === 'ability' && event.presentation === 'repair')
}

export class ScrimConnection {
  private readonly pending: InputCommand[] = []
  private readonly frames: Pick<ScrimSnapshot, 'tick' | 'operators'>[] = []
  private readonly remoteEvents: ScrimEvent[] = []
  private receivedAt = 0
  private viewTick = 0
  private sequence = 0
  private shopSequence = 0
  private lastPingAt = -Infinity
  private replaying = false
  private leaving = false
  private readonly shops = new Map<number, (result: ShopResult) => void>()
  private startupTimer: number
  private readonly correction = new Vector3()
  arena?: CombatArena
  rtt?: number
  operators: OperatorState[] = []
  match?: MatchState

  private constructor(private readonly room: Room, private readonly handlers: Handlers, readonly mode: OnlineMode) {
    this.room.reconnection.enabled = false
    this.startupTimer = window.setTimeout(() => { void this.leave() }, 6000)
    room.onMessage<ScrimSnapshot>('snapshot', snapshot => this.receive(snapshot))
    room.onLeave(() => {
      window.clearTimeout(this.startupTimer)
      this.handlers.closed()
      this.arena?.dispose()
      this.arena = undefined
      for (const finish of this.shops.values()) finish({ ok: false, reason: 'Room disconnected.' })
      this.shops.clear()
    })
    room.send('ready')
  }

  static async connect(endpoint: string, invite: string | null, handlers: Handlers, mode: OnlineMode = 'scrim') {
    const { Client } = await import('@colyseus/sdk')
    const client = new Client(endpoint)
    const name = mode === 'match' ? MATCH_ROOM : SCRIM_ROOM
    const room = invite ? await client.joinById(invite) : await client.joinOrCreate(name)
    if (room.name !== name) {
      await room.leave()
      throw new Error('This invite is for a different game mode.')
    }
    return new ScrimConnection(room, handlers, mode)
  }

  get id() { return this.room.sessionId }
  get code() { return this.room.roomId }

  leave() {
    this.leaving = true
    return this.room.leave()
  }

  ready(value: boolean) { this.room.send('roundReady', value) }

  step(input: ArenaInput, active: boolean) {
    if (!this.arena || (this.match && (this.match.status !== 'live' || this.arena.player.dead))) return
    const command = encodeInput(++this.sequence, this.operators.length > 1 ? this.viewTick : 0, input, active)
    this.pending.push(command)
    if (this.pending.length > 120) this.pending.shift()
    this.room.send('input', command)
    this.predict(command)
  }

  shop(command: LoadoutCommand): Promise<ShopResult> {
    return new Promise(resolve => {
      const id = ++this.shopSequence
      const timeout = window.setTimeout(() => this.shops.get(id)?.({ ok: false, reason: 'Shop request timed out.' }), 4000)
      this.shops.set(id, result => {
        window.clearTimeout(timeout)
        this.shops.delete(id)
        resolve(result)
      })
      this.room.send('shop', { id, command })
    })
  }

  applyCorrection(position: Vector3, elapsed: number) {
    this.correction.multiplyScalar(Math.exp(-elapsed * 18))
    if (this.correction.lengthSq() < 0.000001) this.correction.set(0, 0, 0)
    position.add(this.correction)
  }

  advanceView(now: number) {
    const latest = this.frames.at(-1)
    if (!latest) return
    const age = now - this.receivedAt + (this.rtt ?? 0) / 2
    const estimated = latest.tick + age / (1000 * TICK) - INTERPOLATION_TICKS
    this.viewTick = clamp(Math.max(this.viewTick, estimated), this.frames[0].tick, latest.tick)
    const currentIds = new Set(this.operators.map(operator => operator.id))
    while (this.remoteEvents.length && this.remoteEvents[0].tick <= this.viewTick) {
      const { owner, event } = this.remoteEvents.shift()!
      if (currentIds.has(owner)) this.handlers.event(event, 'remote', owner)
    }
    if (now - this.lastPingAt >= 2000) {
      this.lastPingAt = now
      this.room.ping(ms => { this.rtt = Math.round(ms) })
    }
  }

  remoteOperators(): OperatorState[] {
    const next = this.frames.findIndex(frame => frame.tick > this.viewTick)
    const left = next === -1 ? this.frames.at(-1) : this.frames[next - 1]
    const right = this.frames[next]
    return this.operators.filter(live => live.id !== this.id).map(live => {
      const a = left?.operators.find(operator => operator.id === live.id)
      const b = right?.operators.find(operator => operator.id === live.id)
      if (!a || !left) return b ?? live
      if (!b || !right || a.revision !== b.revision || Boolean(a.health) !== Boolean(b.health)) return a
      const fraction = (this.viewTick - left.tick) / (right.tick - left.tick)
      const turn = b.aim.yaw - a.aim.yaw
      return {
        ...a,
        position: plus(a.position, scale(minus(b.position, a.position), fraction)),
        velocity: plus(a.velocity, scale(minus(b.velocity, a.velocity), fraction)),
        aim: { ...a.aim, yaw: a.aim.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction,
          pitch: a.aim.pitch + (b.aim.pitch - a.aim.pitch) * fraction },
      }
    })
  }

  private receive(snapshot: ScrimSnapshot) {
    if (this.leaving || snapshot.tick <= (this.frames.at(-1)?.tick ?? 0)) return
    const roundChanged = snapshot.match?.round !== this.match?.round
    if (roundChanged) {
      this.pending.length = this.remoteEvents.length = this.frames.length = 0
      this.viewTick = 0
    }
    this.match = snapshot.match
    this.receivedAt = performance.now()
    this.operators = snapshot.operators
    this.frames.push({ tick: snapshot.tick, operators: snapshot.operators })
    if (this.frames.length > 12) this.frames.shift()
    const starting = !this.arena
    if (!this.arena) {
      const local = snapshot.operators.find(operator => operator.id === this.id)
      if (!local) return
      window.clearTimeout(this.startupTimer)
      const relay = this.mode === 'match'
      const { spawn, yaw } = (relay ? vesperSeats : scrimSeats)[local.seat]
      this.arena = new CombatArena(createStage(relay ? vesperBoxes : playground), spawn, [], relay ? vesperItems : sandboxItems, event => {
        if (!this.replaying && predicts(event)) this.handlers.event(event, 'predicted', this.id)
      }, !relay, undefined, { id: this.id, spawnYaw: yaw, spawnPitch: SCRIM_SPAWN_PITCH,
        traversal: relay ? vesperTraversal : undefined,
        repairPatron: relay ? () => 'Waiting for the armory relay.' : undefined })
    }
    const before = this.arena.movement.position
    const revision = this.arena.revision
    this.arena.restore(snapshot.self)
    while (this.pending.length && this.pending[0].sequence <= snapshot.ack) this.pending.shift()
    this.replaying = true
    if (!this.match || (this.match.status === 'live' && !this.arena.player.dead)) {
      for (const command of this.pending) this.predict(command)
    }
    this.replaying = false
    const difference = minus(before, this.arena.movement.position)
    const snapped = starting || roundChanged || revision !== this.arena.revision || length(difference) > 2
    if (snapped) this.correction.set(0, 0, 0)
    else this.correction.add(difference).clampLength(0, 1)
    if (starting) this.handlers.ready(this.arena)
    this.handlers.snapshot(snapshot, snapped)
    for (const reply of snapshot.shop) this.shops.get(reply.id)?.(reply.result)
    for (const entry of snapshot.events) {
      if (entry.owner === this.id) this.handlers.event(entry.event, 'confirmed', entry.owner)
      else this.remoteEvents.push(entry)
    }
    while (this.remoteEvents.length && this.remoteEvents[0].tick < snapshot.tick - 30) this.remoteEvents.shift()
  }

  private predict(command: InputCommand) {
    const input = decodeInput(command)
    if (!input.active) this.arena!.clearBufferedInput()
    this.arena!.step(input)
  }
}

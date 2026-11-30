import type { Room } from '@colyseus/sdk'
import { Vector3 } from 'three'
import { vesperItems } from '../../packages/content/items/vesper'
import { vesperBoxes, vesperSeats, vesperTraversal } from '../../packages/content/maps/vesper'
import { yardBoxes, yardSeats } from '../../packages/content/maps/yard'
import { FFA_ROOM, type FfaState } from '../../packages/shared/match/ffa'
import { MATCH_ROOM, type MatchState, type SoloOptions } from '../../packages/shared/match/protocol'
import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground } from '../../packages/content/maps/playground'
import { CombatArena, type ArenaInput, type CombatEvent } from '../../packages/shared/combat/arena'
import { clamp } from '../../packages/shared/combat/rules'
import type { LoadoutCommand, ShopResult } from '../../packages/shared/items/loadout'
import { length, minus, plus, scale } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { createStage } from '../../packages/shared/physics/stage'
import {
  decodeInput, encodeInput, INTERPOLATION_TICKS, SCRIM_ROOM, SCRIM_SPAWN_PITCH, SNAPSHOT_INTERVAL, scrimSeats,
  type InputCommand, type OperatorState, type ScrimEvent, type ScrimSnapshot,
} from '../../packages/shared/scrim/protocol'
import { RelayMatch } from '../server/match'
import { PilotFfa } from '../server/ffa'

export type OnlineMode = 'scrim' | 'match' | 'ffa'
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
    && !(event.type === 'area' && event.authoritative)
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
  private startupTimer?: number
  private local?: RelayMatch | PilotFfa
  private debug = false
  speed = 1
  private readonly correction = new Vector3()
  arena?: CombatArena
  rtt?: number
  operators: OperatorState[] = []
  match?: MatchState
  ffa?: FfaState

  private constructor(private readonly handlers: Handlers, readonly mode: OnlineMode, private readonly room?: Room) {
    if (!room) return
    room.reconnection.enabled = false
    this.startupTimer = window.setTimeout(() => { void this.leave() }, 6000)
    room.onMessage<ScrimSnapshot>('snapshot', snapshot => this.receive(snapshot))
    room.onLeave(() => {
      window.clearTimeout(this.startupTimer)
      this.handlers.closed()
      this.arena?.dispose()
      this.arena = undefined
      this.cancelShops('Room disconnected.')
    })
    room.send('ready')
  }

  static async connect(endpoint: string, invite: string | null, handlers: Handlers, mode: OnlineMode = 'scrim') {
    const { Client } = await import('@colyseus/sdk')
    const client = new Client(endpoint)
    const name = mode === 'ffa' ? FFA_ROOM : mode === 'match' ? MATCH_ROOM : SCRIM_ROOM
    const room = invite ? await client.joinById(invite) : await client.joinOrCreate(name)
    if (room.name !== name) {
      await room.leave()
      throw new Error('This invite is for a different game mode.')
    }
    return new ScrimConnection(handlers, mode, room)
  }

  static solo(handlers: Handlers, mode: 'match' | 'ffa' = 'ffa') { return new ScrimConnection(handlers, mode) }

  get isSolo() { return !this.room }
  get id() { return this.room?.sessionId ?? 'local' }
  get code() { return this.room?.roomId ?? '' }

  restart(options: SoloOptions) {
    if (!this.isSolo) return
    this.cancelShops('Match restarted.')
    this.local?.dispose()
    this.local = this.mode === 'ffa' ? new PilotFfa(undefined, options, (this.ffa?.round ?? 0) + 1)
      : new RelayMatch(undefined, options, (this.match?.round ?? 0) + 1)
    this.local.debugBots = this.debug
    this.local.startSolo(this.id)
    this.receive(this.local.snapshots().get(this.id)!)
  }

  setBotDebug(value: boolean) {
    this.debug = value
    if (this.local) this.local.debugBots = value
  }

  leave() {
    this.leaving = true
    if (this.room) return this.room.leave()
    this.local?.dispose()
    this.local = undefined
    this.arena?.dispose()
    this.arena = undefined
    this.cancelShops('Match ended.')
  }

  private cancelShops(reason: string) {
    for (const finish of this.shops.values()) finish({ ok: false, reason })
  }

  ready(value: boolean) { this.room?.send('roundReady', value) }

  step(input: ArenaInput, active: boolean) {
    const round = this.ffa ?? this.match
    if (!this.arena || round && round.status !== 'live' || this.local && this.local.status !== 'live') return
    if (!round || !this.arena.player.dead) {
      const command = encodeInput(++this.sequence, this.operators.length > 1 ? this.viewTick : 0, input, active)
      if (this.ffa) command.revision = this.arena.revision
      this.pending.push(command)
      if (this.pending.length > 120) this.pending.shift()
      if (this.local) this.local.input(this.id, command)
      else this.room?.send('input', command)
      this.predict(command)
    }
    this.local?.step()
  }

  flushSolo() {
    if (!this.local) return
    const gap = this.local.tick - (this.frames.at(-1)?.tick ?? 0)
    if (gap >= SNAPSHOT_INTERVAL || (gap > 0 && this.local.status === 'finished')) {
      this.receive(this.local.snapshots().get(this.id)!)
    }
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
      if (this.local) this.local.shop(this.id, { id, command })
      else this.room?.send('shop', { id, command })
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
    const estimated = latest.tick + age * this.speed / (1000 * TICK) - INTERPOLATION_TICKS
    this.viewTick = clamp(Math.max(this.viewTick, estimated), this.frames[0].tick, latest.tick)
    const currentIds = new Set(this.operators.map(operator => operator.id))
    while (this.remoteEvents.length && this.remoteEvents[0].tick <= this.viewTick) {
      const { owner, event } = this.remoteEvents.shift()!
      if (currentIds.has(owner)) this.handlers.event(event, 'remote', owner)
    }
    if (now - this.lastPingAt >= 2000) {
      this.lastPingAt = now
      this.room?.ping(ms => { this.rtt = Math.round(ms) })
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
        ...(a.rockets?.length && { rockets: a.rockets.map(rocket => {
          const next = b.rockets?.find(candidate => candidate.id === rocket.id)
          return next ? { ...rocket, position: plus(rocket.position, scale(minus(next.position, rocket.position), fraction)) } : rocket
        }) }),
        aim: { ...a.aim, yaw: a.aim.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction,
          pitch: a.aim.pitch + (b.aim.pitch - a.aim.pitch) * fraction },
      }
    })
  }

  private receive(snapshot: ScrimSnapshot) {
    const roundChanged = (snapshot.ffa ?? snapshot.match)?.round !== (this.ffa ?? this.match)?.round
    const resetTick = this.isSolo && roundChanged
    if (this.leaving || (!resetTick && snapshot.tick <= (this.frames.at(-1)?.tick ?? -1))) return
    if (roundChanged) {
      this.pending.length = this.remoteEvents.length = this.frames.length = 0
      this.viewTick = 0
    }
    this.match = snapshot.match
    this.ffa = snapshot.ffa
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
      const pilot = this.mode === 'ffa'
      const { spawn, yaw } = (pilot ? yardSeats : relay ? vesperSeats : scrimSeats)[local.seat]
      this.arena = new CombatArena(createStage(pilot ? yardBoxes : relay ? vesperBoxes : playground), spawn, [],
        pilot ? [] : relay ? vesperItems : sandboxItems, event => {
        if (!this.replaying && predicts(event)) this.handlers.event(event, 'predicted', this.id)
      }, !relay && !pilot, undefined, { id: this.id, spawnYaw: yaw, spawnPitch: SCRIM_SPAWN_PITCH, pilot,
        traversal: relay ? vesperTraversal : undefined,
        repairPatron: relay ? () => 'Waiting for the armory relay.' : undefined })
    }
    const before = this.arena.movement.position
    const revision = this.arena.revision
    this.arena.restore(snapshot.self)
    while (this.pending.length && this.pending[0].sequence <= snapshot.ack) this.pending.shift()
    this.replaying = true
    const round = this.ffa ?? this.match
    if (!round || round.status === 'live' && !this.arena.player.dead) {
      for (const command of this.pending) {
        if (command.revision === undefined || command.revision === this.arena.revision) this.predict(command)
      }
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

import type { Room } from '@colyseus/sdk'
import { Vector3 } from 'three'
import { sluiceSolids, sluiceSeats } from '../../packages/content/maps/sluice'
import { FFA_ROOM, type FfaState, type SoloOptions } from '../../packages/shared/match/ffa'
import { easyCastPoint, type BouncePad, type GravityField } from '../../packages/shared/combat/abilities'
import { CombatArena, type ArenaInput, type CombatEvent } from '../../packages/shared/combat/arena'
import type { PilotProjectile } from '../../packages/shared/combat/pilot'
import { clamp } from '../../packages/shared/combat/rules'
import { length, minus, plus, scale } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { createStage } from '../../packages/shared/physics/stage'
import {
  decodeInput, encodeInput, INTERPOLATION_TICKS, SPAWN_PITCH, SNAPSHOT_INTERVAL,
  type InputCommand, type OperatorState, type MatchCombatEvent, type MatchSnapshot, type ShopItem, type ShopReply,
} from '../../packages/shared/match/protocol'
import { PilotFfa } from '../server/ffa'

export type EventPhase = 'predicted' | 'confirmed' | 'remote'

interface Handlers {
  ready(arena: CombatArena): void
  snapshot(snapshot: MatchSnapshot, snapped: boolean): void
  event(event: CombatEvent, phase: EventPhase, owner: string): void
  closed(): void
}

const predictedEvents = new Set<CombatEvent['type']>([
  'shot', 'melee', 'reload', 'boost', 'footstep', 'land', 'telegraph', 'area',
])

export function predicts(event: CombatEvent) {
  if (event.type === 'ability') return event.cue === 'cast' || event.cue === 'charge'
  return predictedEvents.has(event.type)
    && !(event.type === 'area' && event.authoritative)
}

export class MatchConnection {
  private readonly pending: InputCommand[] = []
  private readonly frames: Pick<MatchSnapshot, 'tick' | 'operators'>[] = []
  private readonly remoteEvents: MatchCombatEvent[] = []
  private receivedAt = 0
  private viewTick = 0
  get presentationTick() { return this.viewTick }
  private sequence = 0
  private shopSequence = 0
  private lastPingAt = -Infinity
  private replaying = false
  private leaving = false
  private readonly shops = new Map<number, (ok: boolean) => void>()
  private startupTimer?: number
  private local?: PilotFfa
  private debug = false
  speed = 1
  private readonly correction = new Vector3()
  arena?: CombatArena
  rtt?: number
  operators: OperatorState[] = []
  ffa?: FfaState
  credits = 0
  private externalPads: BouncePad[] = []
  private externalFields: GravityField[] = []

  private constructor(private readonly handlers: Handlers, private readonly room?: Room) {
    if (!room) return
    room.reconnection.enabled = false
    this.startupTimer = window.setTimeout(() => { void this.leave() }, 6000)
    room.onMessage<MatchSnapshot>('snapshot', snapshot => this.receive(snapshot))
    room.onMessage<ShopReply>('purchase', reply => this.shops.get(reply.id)?.(reply.ok))
    room.onLeave(() => {
      window.clearTimeout(this.startupTimer)
      this.handlers.closed()
      this.arena?.dispose()
      this.arena = undefined
      this.cancelShops()
    })
    queueMicrotask(() => room.send('ready'))
  }

  static async connect(endpoint: string, invite: string | null, handlers: Handlers) {
    const { Client } = await import('@colyseus/sdk')
    const client = new Client(endpoint)
    const name = FFA_ROOM
    const room = invite ? await client.joinById(invite) : await client.joinOrCreate(name)
    if (room.name !== name) {
      await room.leave()
      throw new Error('This invite is for a different game mode.')
    }
    return new MatchConnection(handlers, room)
  }

  static solo(handlers: Handlers) { return new MatchConnection(handlers) }

  static practiceBattle(handlers: Handlers, side: 'pilot' | 'mech') {
    const connection = new MatchConnection(handlers)
    connection.local = new PilotFfa(undefined, { seed: 17, bots: 1, difficulty: 'Normal' })
    connection.local.startPractice(connection.id, side)
    connection.receive(connection.local.snapshots().get(connection.id)!)
    return connection
  }

  get isSolo() { return !this.room }
  get id() { return this.room?.sessionId ?? 'local' }
  get code() { return this.room?.roomId ?? '' }

  restart(options: SoloOptions) {
    if (!this.isSolo) return
    this.cancelShops()
    this.local?.dispose()
    this.local = new PilotFfa(undefined, options, (this.ffa?.round ?? 0) + 1)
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
    this.cancelShops()
  }

  private cancelShops() {
    for (const finish of this.shops.values()) finish(false)
  }

  ready(value: boolean) { this.room?.send('roundReady', value) }

  step(input: ArenaInput, active: boolean) {
    if (this.local?.status === 'transition') {
      this.local.step()
      return
    }
    const canStep = this.ffa?.status === 'live' || this.ffa?.status === 'boss'
    if (!this.arena || !canStep || this.local && this.local.status !== 'live' && this.local.status !== 'boss') return
    if (!this.arena.player.dead) {
      const command = encodeInput(++this.sequence, this.operators.length > 1 ? this.viewTick : 0, input, active, this.arena.revision)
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

  shop(item: ShopItem): Promise<boolean> {
    if (!this.arena?.player.dead || this.ffa?.status !== 'live') return Promise.resolve(false)
    const request = { id: ++this.shopSequence, ...item, revision: this.arena.revision }
    if (this.local && !this.local.shop(this.id, request)) return Promise.resolve(false)
    return new Promise(resolve => {
      const timeout = window.setTimeout(() => this.shops.get(request.id)?.(false), 3000)
      this.shops.set(request.id, ok => {
        window.clearTimeout(timeout)
        this.shops.delete(request.id)
        resolve(ok)
      })
      this.room?.send('shop', request)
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
    const currentIds = new Map(this.operators.map(operator => [operator.id, operator.revision]))
    while (this.remoteEvents.length && this.remoteEvents[0].tick <= this.viewTick) {
      const { owner, revision, event } = this.remoteEvents.shift()!
      if (currentIds.get(owner) === revision) this.handlers.event(event, 'remote', owner)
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
      const interpolate = <T extends PilotProjectile>(projectiles?: readonly T[], next?: readonly T[]) =>
        projectiles?.map(projectile => {
          const moved = next?.find(candidate => candidate.id === projectile.id)
          return moved && moved.owner === projectile.owner
            ? { ...projectile, position: plus(projectile.position, scale(minus(moved.position, projectile.position), fraction)) }
            : projectile
        })
      const yaw = a.aim.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction
      const pitch = a.aim.pitch + (b.aim.pitch - a.aim.pitch) * fraction
      return {
        ...a,
        position: a.warps === b.warps ? plus(a.position, scale(minus(b.position, a.position), fraction)) : a.position,
        velocity: plus(a.velocity, scale(minus(b.velocity, a.velocity), fraction)),
        rockets: interpolate(a.rockets, b.rockets) ?? [],
        abilities: interpolate(a.abilities, b.abilities),
        mechRockets: interpolate(a.mechRockets, b.mechRockets),
        aim: { ...a.aim, yaw, pitch },
      }
    })
  }

  private receive(snapshot: MatchSnapshot) {
    const roundChanged = snapshot.ffa.round !== this.ffa?.round
    const resetTick = this.isSolo && roundChanged
    if (this.leaving || (!resetTick && snapshot.tick <= (this.frames.at(-1)?.tick ?? -1))) return
    if (roundChanged) {
      this.pending.length = this.remoteEvents.length = this.frames.length = 0
      this.viewTick = 0
    }
    this.credits = snapshot.credits
    this.ffa = snapshot.ffa
    this.receivedAt = performance.now()
    this.operators = snapshot.operators
    this.externalPads = snapshot.operators.flatMap(actor => actor.id !== this.id && actor.pad ? [actor.pad] : [])
    this.externalFields = snapshot.operators.flatMap(actor => actor.id !== this.id && actor.gravity ? [actor.gravity] : [])
    this.frames.push({ tick: snapshot.tick, operators: snapshot.operators })
    if (this.frames.length > 12) this.frames.shift()
    const starting = !this.arena
    if (!this.arena) {
      const local = snapshot.operators.find(operator => operator.id === this.id)
      if (!local) return
      window.clearTimeout(this.startupTimer)
      const { spawn, yaw } = sluiceSeats[local.seat]
      this.arena = new CombatArena(createStage(sluiceSolids), spawn, [], event => {
        if (!this.replaying && predicts(event)) this.handlers.event(event, 'predicted', this.id)
      }, false, undefined, {
        id: this.id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH, experimentalCombat: snapshot.ffa.experimentalAbilities, externalFields: () => this.externalFields, externalPads: () => this.externalPads,
        externalAimTargets: () => this.operators
          .filter(actor => actor.id !== this.id && actor.health > 0 && (this.ffa?.status !== 'boss' || actor.role === 'mech'))
          .map(actor => ({ id: actor.id, point: easyCastPoint(actor.position, actor.height), availableAt: actor.knockdownAvailableAt ?? 0 })),
      })
    }
    const before = this.arena.movement.position
    const revision = this.arena.revision
    const warps = this.arena.abilities.warps
    this.arena.restore(snapshot.self)
    while (this.pending.length && this.pending[0].sequence <= snapshot.ack) this.pending.shift()
    this.replaying = true
    const round = this.ffa
    if ((round.status === 'live' || round.status === 'boss') && !this.arena.player.dead) {
      for (const command of this.pending) {
        if (command.revision === this.arena.revision) this.predict(command)
      }
    }
    this.replaying = false
    const difference = minus(before, this.arena.movement.position)
    const snapped = starting || roundChanged || revision !== this.arena.revision
      || warps !== this.arena.abilities.warps || length(difference) > 2
    if (snapped) this.correction.set(0, 0, 0)
    else this.correction.add(difference).clampLength(0, 1)
    if (starting) this.handlers.ready(this.arena)
    this.handlers.snapshot(snapshot, snapped)
    for (const reply of snapshot.shop) this.shops.get(reply.id)?.(reply.ok)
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

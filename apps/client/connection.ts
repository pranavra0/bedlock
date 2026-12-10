import { guidanceTarget } from '../../packages/shared/combat/components'
import { chestPoint } from '../../packages/shared/combat/aim'
import { installCombatEntities } from '../../packages/shared/combat/entity-snapshot'
import { spatialView, type PilotViewState } from '../../packages/shared/combat/presentation'
import { syncSalvage } from '../../packages/shared/combat/salvage'
import { freshFractures, syncFractures } from '../../packages/shared/combat/fracture'
import { cutHoles } from '../../packages/shared/combat/orbital'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { isDead, clamp, ticks } from '../../packages/shared/combat/rules'
import { createMatch, disposeMatch, startPracticeBattle, startSolo, stepMatch, type Match } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput, queuePurchase } from '../../packages/shared/match/commands'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { restorePilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput, CombatEvent, CombatEventRecord } from '../../packages/shared/combat/combat-input'
import type { Room } from '@colyseus/sdk'
import { appearanceForId, type Appearance } from '../../packages/content/cosmetics/appearance'
import { readProfiles } from '../../packages/shared/match/profiles'
import { Vector3 } from 'three'
import { captureEntityPresentation, interpolateEntities } from './entity-presentation'
import { isMapId, type ArenaMap, type MapId } from '../../packages/content/maps'
import { FFA_ROOM, shopDeadline, type SoloOptions, type RoundStatus } from '../../packages/shared/match/ffa'
import { length, minus, plus, scale, vec } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import {
  decodeInput,
  encodeInput,
  INTERPOLATION_TICKS,
  SPAWN_PITCH,
  SNAPSHOT_INTERVAL,
  type InputCommand,
  type OperatorState,
  type MatchSnapshot,
  type ShopFailure,
  type ShopItem,
  type ShopReply,
} from '../../packages/shared/match/protocol'

export type EventPhase = 'predicted' | 'confirmed' | 'remote'

export type PresentedMatch = Pick<MatchSnapshot, 'tick' | 'operators' | 'ffa' | 'credits' | 'nextLife' | 'progression' | 'holes'>

/** The between-life store, open while the local pilot is dead in the FFA. */
export interface DeathStoreState {
  revision: number
  tick: number
  roundEndsAt: number
  closesAt?: number
  credits: number
  nextLife: readonly ShopItem[]
}

interface InterpolationFrame extends Pick<MatchSnapshot, 'tick' | 'operators'> {
  entities: ReturnType<typeof captureEntityPresentation>
}

interface Handlers {
  ready(arena: Pilot): void
  snapshot(snapshot: PresentedMatch, snapped: boolean): void
  event(event: CombatEvent, phase: EventPhase, owner: string, tick: number, revision: number): void
  closed(): void
  /** The room runs a different map from the one this page built. */
  wrongMap?(map: MapId): void
  /** Someone's appearance or callsign changed. */
  profiles?(): void
}

const predictedEvents = new Set<CombatEvent['type']>([
  'shot', 'melee', 'reload', 'boost', 'footstep', 'land', 'telegraph', 'area', 'action', 'dash',
])

function predicts(event: CombatEvent) {
  if (event.type === 'ability') return event.cue === 'cast'
  return predictedEvents.has(event.type)
    && !(event.type === 'area' && event.authoritative)
}

function involvesLocalContact(event: CombatEvent, id: string) {
  return event.type === 'parry' && event.attacker === id
    || event.type === 'hit' && event.target === id && (event.melee || event.delivery === 'ability' || event.titan)
}

function actionCue({ owner, revision, tick, event }: CombatEventRecord) {
  if (event.type === 'action') return `${owner}/${revision}/${event.actionId ?? tick}/${event.action}/${event.phase}`
  if (event.type === 'melee' && event.actionId !== undefined) return `${owner}/${revision}/${event.actionId}/melee`
  if (event.type === 'dash') return `${owner}/${revision}/${event.actionId}/dash`
  return undefined
}

export class MatchConnection {
  private readonly predictedCues = new Map<string, number>()
  private readonly pending: InputCommand[] = []
  private readonly frames: InterpolationFrame[] = []
  private readonly remoteEvents: CombatEventRecord[] = []
  private readonly observedOperators = new Set<string>()
  private receivedAt = 0
  private viewTick = 0
  get presentationTick() { return this.viewTick }
  private sequence = 0
  private shopSequence = 0
  private purchases = new Map<number, { revision: number; finish: (reply: ShopReply) => void }>()
  private confirmedLife?: Pick<MatchSnapshot['self'], 'life' | 'vitals' | 'role'>
  private lastPingAt = -Infinity
  private leaving = false
  private startupTimer?: number
  private local?: Match
  private debug = false
  speed = 1
  private readonly correction = new Vector3()
  private profiles = new Map<string, Appearance>()
  private readonly fallbacks = new Map<string, Appearance>()
  /** This pilot's own appearance; online, the server's copy wins once it arrives. */
  private ownAppearance?: Appearance
  arena?: Pilot
  rtt?: number
  private snapshot?: PresentedMatch
  get operators() { return this.snapshot?.operators ?? [] }
  get ffa() { return this.snapshot?.ffa }
  /** Shafts burned through the arena this round. */
  get holes() { return this.snapshot?.holes ?? [] }
  get deathStore(): DeathStoreState | undefined {
    const state = this.confirmedLife
    const snapshot = this.snapshot
    if (this.leaving || !state || snapshot?.ffa.status !== 'live' || state.role !== 'pilot' || !isDead(state.vitals)) return
    const { credits, nextLife, tick } = snapshot
    const roundEndsAt = tick + ticks(snapshot.ffa.remaining)
    return { revision: state.life.revision, tick, roundEndsAt, closesAt: shopDeadline(state.vitals.respawnAt, roundEndsAt), credits, nextLife }
  }

  private constructor(private readonly handlers: Handlers, readonly map: ArenaMap, private readonly room?: Room,
    private readonly now = () => performance.now()) {
    if (!room) return
    room.reconnection.enabled = false
    this.startupTimer = window.setTimeout(() => { void this.leave() }, 6000)
    // The room names its map before the first snapshot.
    room.onMessage<unknown>('map', id => {
      if (id === map.id || !isMapId(id)) return
      this.leaving = true
      void room.leave()
      this.handlers.wrongMap?.(id)
    })
    room.onMessage<MatchSnapshot>('snapshot', snapshot => this.receive(snapshot))
    room.onMessage<ShopReply>('purchase', reply => this.finishPurchase(reply))
    room.onMessage('profiles', (table: unknown) => {
      this.profiles = readProfiles(table)
      this.handlers.profiles?.()
    })
    room.onLeave(() => {
      this.leaving = true
      this.cancelPurchases('disconnected')
      window.clearTimeout(this.startupTimer)
      this.handlers.closed()
      if (this.arena) disposeCombatWorld(this.arena.world)
      this.arena = undefined
    })
    queueMicrotask(() => room.send('ready'))
  }

  static async connect(endpoint: string, invite: string | null, handlers: Handlers, map: ArenaMap, appearance?: Appearance) {
    const { Client } = await import('@colyseus/sdk')
    const client = new Client(endpoint)
    const name = FFA_ROOM
    const room = invite ? await client.joinById(invite, { appearance }) : await client.joinOrCreate(name, { map: map.id, appearance })
    if (room.name !== name) {
      await room.leave()
      throw new Error('This invite is for a different game mode.')
    }
    const connection = new MatchConnection(handlers, map, room)
    connection.ownAppearance = appearance
    return connection
  }

  /** How a pilot in this match looks. Bots and pilots without a profile get a stable outfit from their ID. */
  appearanceOf(id: string): Appearance {
    const own = id === this.id ? this.ownAppearance : undefined
    if (own && !this.room) return own
    const profile = this.profiles.get(id) ?? own
    if (profile) return profile
    let fallback = this.fallbacks.get(id)
    if (!fallback) this.fallbacks.set(id, fallback = appearanceForId(id))
    return fallback
  }

  /** Callsign a pilot chose, if any. */
  callsignOf(id: string) { return this.appearanceOf(id).callsign || undefined }

  /** Changes this pilot's outfit; online the room accepts it between rounds only. */
  setAppearance(appearance: Appearance) {
    this.ownAppearance = appearance
    this.room?.send('appearance', appearance)
    if (!this.room) this.handlers.profiles?.()
  }

  static solo(handlers: Handlers, map: ArenaMap, now?: () => number) { return new MatchConnection(handlers, map, undefined, now) }

  get isSolo() { return !this.room }
  get id() { return this.room?.sessionId ?? 'local' }
  get code() { return this.room?.roomId ?? '' }

  restart(options: SoloOptions, practiceSide?: 'pilot' | 'mech', configure?: (match: Match) => void) {
    if (!this.isSolo) return
    if (this.local) disposeMatch(this.local)
    this.local = createMatch(undefined, options, (this.ffa?.round ?? 0) + 1, undefined, this.map.id)
    this.local.debugBots = this.debug
    if (practiceSide) startPracticeBattle(this.local, this.id, practiceSide)
    else startSolo(this.local, this.id)
    configure?.(this.local)
    this.receive(matchSnapshots(this.local).get(this.id)!)
  }

  setBotDebug(value: boolean) {
    this.debug = value
    if (this.local) this.local.debugBots = value
  }

  leave() {
    this.leaving = true
    this.cancelPurchases('closed')
    if (this.room) return this.room.leave()
    if (this.local) disposeMatch(this.local)
    this.local = undefined
    if (this.arena) disposeCombatWorld(this.arena.world)
    this.arena = undefined
    return undefined
  }


  ready(value: boolean) { this.room?.send('roundReady', value) }

  step(input: ArenaInput, active: boolean) {
    const playing = (status?: RoundStatus) => status === 'live' || status === 'transition' || status === 'boss'
    if (!this.arena || !playing(this.ffa?.status) || this.local && !playing(this.local.status)) return
    if (!isDead(this.arena.vitals)) {
      const command = encodeInput(++this.sequence, this.operators.length > 1 ? this.viewTick : 0, input, active, this.arena.life.revision)
      this.pending.push(command)
      if (this.pending.length > 120) this.pending.shift()
      if (this.local) queueInput(this.local, this.id, command)
      else this.room?.send('input', command)
      this.predict(command)
    }
    if (this.local) stepMatch(this.local)
  }

  flushSolo() {
    if (!this.local) return
    const gap = this.local.tick - (this.frames.at(-1)?.tick ?? 0)
    if (gap >= SNAPSHOT_INTERVAL || (gap > 0 && this.local.status === 'finished')) {
      this.receive(matchSnapshots(this.local).get(this.id)!)
    }
  }

  /** Orders an item for the next life. Resolves with the server's reply, or a local failure. */
  shop(item: ShopItem): Promise<ShopReply> {
    const store = this.deathStore
    const revision = store?.revision ?? -1
    const id = ++this.shopSequence
    if (!store || this.leaving) return Promise.resolve({ id, revision, ok: false, reason: 'closed' })
    const request = { id, revision, ...item }
    return new Promise(resolve => {
      const timeout = window.setTimeout(() => this.finishPurchase({ id, revision, ok: false, reason: 'timeout' }), 3000)
      this.purchases.set(id, { revision, finish: reply => {
        window.clearTimeout(timeout)
        this.purchases.delete(id)
        resolve(reply)
      } })
      if (this.local) {
        const reply = queuePurchase(this.local, this.id, request)
        if (reply) this.finishPurchase(reply)
      } else {
        try {
          this.room?.send('shop', request)
        } catch {
          this.finishPurchase({ id, revision, ok: false, reason: 'disconnected' })
        }
      }
    })
  }

  private finishPurchase(reply: ShopReply) {
    const pending = this.purchases.get(reply.id)
    if (pending?.revision === reply.revision) pending.finish(reply)
  }

  private cancelPurchases(reason: ShopFailure) {
    for (const [id, { revision, finish }] of this.purchases) finish({ id, revision, ok: false, reason })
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
      const { owner, revision, event, tick } = this.remoteEvents.shift()!
      // An impact already in the world can outlive its owner's pose revision.
      const worldImpact = event.type === 'hit' || event.type === 'area' && event.authoritative || event.type === 'death' && event.mech
      if ((currentIds.get(owner) === revision || worldImpact && currentIds.has(owner))
        && !(this.isSolo && this.speed > 4)) {
        this.handlers.event(event, 'remote', owner, tick, revision)
      }
    }
    if (now - this.lastPingAt >= 2000) {
      this.lastPingAt = now
      this.room?.ping(ms => { this.rtt = Math.round(ms) })
    }
  }

  remoteOperators(): (OperatorState & PilotViewState)[] {
    const next = this.frames.findIndex(frame => frame.tick > this.viewTick)
    const left = next === -1 ? this.frames.at(-1) : this.frames[next - 1]
    const right = this.frames[next]
    const fraction = left && right ? (this.viewTick - left.tick) / (right.tick - left.tick) : 0
    return this.operators.filter(live => live.id !== this.id).map(live => {
      const a = left?.operators.find(operator => operator.id === live.id)
      const b = right?.operators.find(operator => operator.id === live.id)
      const rows = interpolateEntities(left?.entities.byOwner.get(live.id) ?? [], right?.entities.byId, fraction)
      const spatial = spatialView(live.id, rows)
      if (!a) return { ...(b ?? live), ...spatial }
      if (!b || a.revision !== b.revision || a.role !== b.role || Boolean(a.health) !== Boolean(b.health)) return { ...a, ...spatial }
      const turn = b.aim.yaw - a.aim.yaw
      const yaw = a.aim.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction
      const pitch = a.aim.pitch + (b.aim.pitch - a.aim.pitch) * fraction
      return {
        ...a, ...spatial,
        position: a.warps === b.warps ? plus(a.position, scale(minus(b.position, a.position), fraction)) : a.position,
        velocity: plus(a.velocity, scale(minus(b.velocity, a.velocity), fraction)),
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
      this.predictedCues.clear()
      this.viewTick = 0
    }
    const previousStore = this.deathStore
    const { tick, operators, ffa, progression, credits, nextLife, holes } = snapshot
    const presentation = this.snapshot = { tick, operators, ffa, progression, credits, nextLife, holes }
    const { life, vitals, role } = snapshot.self
    this.confirmedLife = { life, vitals, role }
    for (const reply of snapshot.shop) this.finishPurchase(reply)
    if (previousStore && previousStore.revision !== this.deathStore?.revision) this.cancelPurchases('closed')
    this.receivedAt = this.now()
    this.frames.push({ tick, operators, entities: captureEntityPresentation(snapshot.entities) })
    if (this.frames.length > 12) this.frames.shift()
    const starting = !this.arena
    if (!this.arena) {
      const local = snapshot.operators.find(operator => operator.id === this.id)
      if (!local) return
      window.clearTimeout(this.startupTimer)
      const { spawn, yaw } = this.map.seats[local.seat]
      this.arena = spawnPilot(createCombatWorld(this.map, { prediction: true, breakable: 'replicated',
        allowsDamage: (source, target) => this.ffa?.status !== 'boss' && this.ffa?.status !== 'transition' ||
          (source === this.ffa.candidate) !== (target === this.ffa.candidate),
      }), spawn, {
        id: this.id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH,
      })
    }
    const world = this.arena.world
    for (const id of this.observedOperators) world.entities.destroy(id)
    this.observedOperators.clear()
    for (const actor of snapshot.operators) {
      if (actor.id === this.id) continue
      const id = world.entities.create(actor.id)
      this.observedOperators.add(id)
      world.entities.set(id, guidanceTarget, {
        point: () => actor.role === 'mech' ? plus(actor.position, vec(0, actor.height / 2)) : chestPoint(actor),
        eligible: tick => actor.health > 0 && tick >= (actor.spawnProtectedUntil ?? 0),
      })
    }
    const before = this.arena.movement.position
    const revision = this.arena.life.revision
    const warps = this.arena.abilities.warps
    syncFractures(this.arena.world, snapshot.fractures ?? freshFractures(this.arena.world))
    cutHoles(this.arena.world, snapshot.holes ?? [])
    restorePilot(this.arena, snapshot.self)
    installCombatEntities(world, snapshot.entities, this.id)
    syncSalvage(this.arena.world, snapshot.tick, false)
    while (this.pending.length && this.pending[0].sequence <= snapshot.ack) this.pending.shift()
    const round = snapshot.ffa
    if ((round.status === 'live' || round.status === 'transition' || round.status === 'boss') && !isDead(this.arena.vitals)) {
      for (const command of this.pending) {
        if (command.revision === this.arena.life.revision) this.predict(command, false)
      }
    }
    const difference = minus(before, this.arena.movement.position)
    const snapped = starting || roundChanged || revision !== this.arena.life.revision
      || warps !== this.arena.abilities.warps || length(difference) > 2
    if (snapped) this.correction.set(0, 0, 0)
    else this.correction.add(difference).clampLength(0, 1)
    if (starting) this.handlers.ready(this.arena)
    this.handlers.snapshot(presentation, snapped)
    for (const entry of snapshot.events) {
      if (entry.owner !== this.id) {
        // The local body already uses the confirmed state for this contact.
        if (involvesLocalContact(entry.event, this.id)) {
          this.handlers.event(entry.event, 'remote', entry.owner, entry.tick, entry.revision)
        } else this.remoteEvents.push(entry)
        continue
      }
      const key = actionCue(entry)
      if (key ? !this.predictedCues.delete(key) : entry.event.type === 'shot' || !predicts(entry.event)) {
        this.handlers.event(entry.event, 'confirmed', entry.owner, entry.tick, entry.revision)
      }
    }
    for (const [key, cueTick] of this.predictedCues) if (cueTick < tick - 120) this.predictedCues.delete(key)
    while (this.remoteEvents.length && this.remoteEvents[0].tick < snapshot.tick - 30) this.remoteEvents.shift()
  }

  private predict(command: InputCommand, notify = true) {
    const input = decodeInput(command)
    stepPilot(this.arena!, input)
    for (const entry of this.arena!.world.events.splice(0)) {
      if (!notify || !predicts(entry.event)) continue
      const key = actionCue(entry)
      if (key) {
        if (this.predictedCues.has(key)) continue
        this.predictedCues.set(key, entry.tick)
      }
      this.handlers.event(entry.event, 'predicted', this.id, entry.tick, entry.revision)
    }
  }
}

import type { EquipmentId } from '../../packages/content/combat/equipment'
import { aimTarget, guidanceTarget, transform } from '../../packages/shared/combat/components'
import { chestPoint } from '../../packages/shared/combat/aim'
import { installCombatEntities } from '../../packages/shared/combat/entity-snapshot'
import { flight } from '../../packages/shared/combat/flight-components'
import { flightViews } from '../../packages/shared/combat/projectiles'
import { spatialView, type PilotViewState } from '../../packages/shared/combat/presentation'
import { syncSalvage } from '../../packages/shared/combat/salvage'
import { freshFractures, syncFractures } from '../../packages/shared/combat/fracture'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { isDead, clamp, ticks } from '../../packages/shared/combat/rules'
import { createMatch, disposeMatch, getOperator, startPracticeBattle, startSolo, stepMatch, type Match } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput, queuePurchase } from '../../packages/shared/match/commands'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { restorePilot } from '../../packages/shared/combat/combat-snapshot'
import { dashState } from '../../packages/shared/combat/recovery'
import type { ArenaInput, CombatEvent, CombatEventRecord } from '../../packages/shared/combat/combat-input'
import type { Room } from '@colyseus/sdk'
import { Vector3 } from 'three'
import { captureEntityPresentation, interpolateEntities } from './entity-presentation'
import { sluiceBounds, createSluiceStage, sluiceSeats } from '../../packages/content/maps/sluice'
import { FFA_ROOM, shopDeadline, type FfaState, type SoloOptions } from '../../packages/shared/match/ffa'
import { easyCastPoint, type EasyCastTarget } from '../../packages/shared/combat/abilities'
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
  type ShopItem,
  type ShopReply,
  type ShopFailure,
} from '../../packages/shared/match/protocol'

export type EventPhase = 'predicted' | 'confirmed' | 'remote'

export type PresentedMatch = Pick<MatchSnapshot, 'tick' | 'operators' | 'ffa' | 'credits' | 'nextLife' | 'progression'>

export interface DeathStoreState {
  revision: number
  tick: number
  roundEndsAt: number
  closesAt?: number
  credits: number
  nextLife: readonly EquipmentId[]
  build: MatchSnapshot['self']['build']
}

interface InterpolationFrame extends Pick<MatchSnapshot, 'tick' | 'operators'> {
  entities: ReturnType<typeof captureEntityPresentation>
}

interface Handlers {
  ready(arena: Pilot): void
  snapshot(snapshot: PresentedMatch, snapped: boolean, correctedFlights: readonly string[]): void
  event(event: CombatEvent, phase: EventPhase, owner: string, tick: number, revision: number): void
  closed(): void
}

// Firmware effects replay in simulation. Their presentation comes from confirmed events.
const predictedEvents = new Set<CombatEvent['type']>([
  'shot', 'melee', 'reload', 'boost', 'footstep', 'land', 'telegraph', 'area', 'action', 'dash',
])

function predicts(event: CombatEvent) {
  if (event.type === 'ability') return event.cue === 'cast' || event.cue === 'charge'
  if (event.type === 'flight') return event.beat === 'launch' || event.beat === 'turn'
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
}

export function knockdownCandidate(actor: OperatorState, status?: FfaState['status']): EasyCastTarget | undefined {
  if (actor.health <= 0 || status === 'boss' && actor.role !== 'mech') return
  return { id: actor.id, point: easyCastPoint(actor.position, actor.height), availableAt: actor.knockdownAvailableAt ?? 0 }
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
  private confirmedLife?: Pick<MatchSnapshot['self'], 'life' | 'vitals' | 'role' | 'build'>
  private lastPingAt = -Infinity
  private leaving = false
  private startupTimer?: number
  private local?: Match
  private debug = false
  speed = 1
  private readonly correction = new Vector3()
  arena?: Pilot
  rtt?: number
  private snapshot?: PresentedMatch
  get operators() { return this.snapshot?.operators ?? [] }
  get ffa() { return this.snapshot?.ffa }
  get deathStore(): DeathStoreState | undefined {
    const state = this.confirmedLife
    const snapshot = this.snapshot
    if (this.leaving || !state || snapshot?.ffa.status !== 'live' || state.role !== 'pilot' || !isDead(state.vitals)) return
    const { credits, nextLife, tick } = snapshot
    const roundEndsAt = tick + ticks(snapshot.ffa.remaining)
    return { revision: state.life.revision, tick, roundEndsAt, closesAt: shopDeadline(state.vitals.respawnAt, roundEndsAt), credits, nextLife, build: state.build }
  }

  private constructor(private readonly handlers: Handlers, private readonly room?: Room,
    private readonly now = () => performance.now()) {
    if (!room) return
    room.reconnection.enabled = false
    this.startupTimer = window.setTimeout(() => { void this.leave() }, 6000)
    room.onMessage<MatchSnapshot>('snapshot', snapshot => this.receive(snapshot))
    room.onMessage<ShopReply>('purchase', reply => this.finishPurchase(reply))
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

  static solo(handlers: Handlers, now?: () => number) { return new MatchConnection(handlers, undefined, now) }

  get isSolo() { return !this.room }
  get id() { return this.room?.sessionId ?? 'local' }
  get code() { return this.room?.roomId ?? '' }

  restart(options: SoloOptions, practiceSide?: 'pilot' | 'mech', configure?: (match: Match) => void) {
    if (!this.isSolo) return
    this.cancelPurchases('closed')
    if (this.local) disposeMatch(this.local)
    this.local = createMatch(undefined, options, (this.ffa?.round ?? 0) + 1)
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
    this.cancelPurchases('disconnected')
    if (this.room) return this.room.leave()
    if (this.local) disposeMatch(this.local)
    this.local = undefined
    if (this.arena) disposeCombatWorld(this.arena.world)
    this.arena = undefined
  }


  ready(value: boolean) { this.room?.send('roundReady', value) }

  clearSoloDashInput() {
    const pilot = this.local && getOperator(this.local, this.id)
    const dash = pilot && dashState(pilot)
    if (dash) delete dash.pending
  }

  step(input: ArenaInput, active: boolean) {
    if (this.local?.status === 'transition') {
      stepMatch(this.local)
      return
    }
    const canStep = this.ffa?.status === 'live' || this.ffa?.status === 'boss'
    if (!this.arena || !canStep || this.local && this.local.status !== 'live' && this.local.status !== 'boss') return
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

  shop(item: EquipmentId | ShopItem): Promise<ShopReply> {
    const store = this.deathStore
    const revision = store?.revision ?? -1
    const id = ++this.shopSequence
    if (!store || this.leaving) return Promise.resolve({ id, revision, ok: false, reason: 'closed' })
    const request = { id, revision, ...(typeof item === 'string' ? { kind: 'card', equipment: item } : item) }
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
      if ((event.type === 'flight' || currentIds.get(owner) === revision || worldImpact && currentIds.has(owner))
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
    const { tick, operators, ffa, progression, credits, nextLife } = snapshot
    const presentation = this.snapshot = { tick, operators, ffa, progression, credits, nextLife }
    const { life, vitals, role, build } = snapshot.self
    this.confirmedLife = { life, vitals, role, build }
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
      const { spawn, yaw } = sluiceSeats[local.seat]
      this.arena = spawnPilot(createCombatWorld(createSluiceStage, { prediction: true, breakable: 'replicated', arenaBounds: sluiceBounds,
        allowsDamage: (source, target) => this.ffa?.status !== 'boss' ||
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
      const candidate = knockdownCandidate(actor, snapshot.ffa.status)
      if (candidate) world.entities.set(id, aimTarget, candidate)
    }
    const before = this.arena.movement.position
    const predictedTick = world.tick
    const predictedFlights = roundChanged ? [] : flightViews(world, this.id)
    const revision = this.arena.life.revision
    const warps = this.arena.abilities.warps
    syncFractures(this.arena.world, snapshot.fractures ?? freshFractures())
    restorePilot(this.arena, snapshot.self)
    installCombatEntities(world, snapshot.entities, this.id)
    syncSalvage(this.arena.world, snapshot.tick, false)
    while (this.pending.length && this.pending[0].sequence <= snapshot.ack) this.pending.shift()
    const round = snapshot.ffa
    if ((round.status === 'live' || round.status === 'boss') && !isDead(this.arena.vitals)) {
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
    const correctedFlights: string[] = []
    for (const prior of predictedFlights) {
      const next = world.entities.get(prior.id, transform)
      const state = world.entities.get(prior.id, flight)
      if (!next || !state) continue
      const travel = state.distance - prior.distance
      const offset = minus(next.position, prior.position)
      const changed = world.tick === predictedTick
        ? length(offset) > 0.07
        : travel < -0.07 || length(minus(offset, scale(prior.direction, travel))) > 0.42
      if (changed && prior.discontinuity?.index === state.discontinuity?.index) correctedFlights.push(prior.id)
    }
    this.handlers.snapshot(presentation, snapped, correctedFlights)
    for (const entry of snapshot.events) {
      if (entry.owner !== this.id) {
        // The local body already uses the confirmed state for this contact.
        if (involvesLocalContact(entry.event, this.id)) {
          this.handlers.event(entry.event, 'remote', entry.owner, entry.tick, entry.revision)
        } else this.remoteEvents.push(entry)
        continue
      }
      const key = actionCue(entry)
      if (key ? !this.predictedCues.delete(key) : entry.event.type === 'shot' || entry.event.type === 'flight' || !predicts(entry.event)) {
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

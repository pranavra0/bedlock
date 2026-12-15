import { syncRings } from '../../packages/shared/physics/collapse'
import { isEmote, type EmoteAction, type EmoteCue } from '../../packages/shared/match/emote'
import { guidanceTarget } from '../../packages/shared/combat/components'
import { chestPoint } from '../../packages/shared/combat/aim'
import { installCombatEntities } from '../../packages/shared/combat/entity-snapshot'
import { spatialView, type PilotViewState } from '../../packages/shared/combat/presentation'
import { syncSalvage } from '../../packages/shared/combat/salvage'
import { freshFractures, syncFractures } from '../../packages/shared/combat/fracture'
import { cutHoles } from '../../packages/shared/combat/orbital'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { isDead, clamp } from '../../packages/shared/combat/rules'
import { createMatch, disposeMatch, startSolo, stepMatch, type Match } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { restorePilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput, CombatEvent, CombatEventRecord } from '../../packages/shared/combat/combat-input'
import type { Room } from '@colyseus/sdk'
import { appearanceForId, type Appearance } from '../../packages/content/cosmetics/appearance'
import { readProfiles } from '../../packages/shared/match/profiles'
import { Vector3 } from 'three'
import { captureEntityPresentation, interpolateEntities } from './entity-presentation'
import { isMapId, type ArenaMap, type MapId } from '../../packages/content/maps'
import { FFA_ROOM, type SoloOptions, type RoundStatus } from '../../packages/shared/match/ffa'
import { length, minus, plus, scale, unit, type Vec3 } from '../../packages/shared/movement/math'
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
} from '../../packages/shared/match/protocol'

export type EventPhase = 'predicted' | 'confirmed' | 'remote'

export type PresentedMatch = Pick<MatchSnapshot, 'tick' | 'operators' | 'ffa' | 'progression' | 'pickupCues' | 'feed' | 'awards' | 'holes'>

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
  emote?(cue: EmoteCue): void
}

const predictedEvents = new Set<CombatEvent['type']>([
  'shot', 'melee', 'reload', 'boost', 'footstep', 'land', 'telegraph', 'area', 'dash', 'tether', 'maneuver', 'milestone',
])

function predicts(event: CombatEvent) {
  if (event.type === 'ability') return event.cue === 'cast'
  return predictedEvents.has(event.type)
    && !(event.type === 'area' && event.authoritative)
}

function involvesLocalContact(event: CombatEvent, id: string) {
  return event.type === 'parry' && event.attacker === id
    || event.type === 'ability' && event.target === id
    || event.type === 'hit' && event.target === id && (event.melee || event.delivery === 'ability')
}

function actionCue({ owner, revision, event }: CombatEventRecord) {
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
    room.onMessage<EmoteCue>('emote', cue => {
      if (cue && (isEmote(cue.emote) || cue.emote === 'stop') && cue.id !== this.id
        && this.operators.some(operator => operator.id === cue.id && operator.revision === cue.revision && operator.health > 0)) {
        this.handlers.emote?.(cue)
      }
    })
    room.onMessage('profiles', (table: unknown) => {
      this.profiles = readProfiles(table)
      this.handlers.profiles?.()
    })
    room.onLeave(() => {
      this.leaving = true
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

  restart(options: SoloOptions, configure?: (match: Match) => void) {
    if (!this.isSolo) return
    if (this.local) disposeMatch(this.local)
    this.local = createMatch(undefined, options, (this.ffa?.round ?? 0) + 1, undefined, this.map.id)
    this.local.debugBots = this.debug
    startSolo(this.local, this.id)
    configure?.(this.local)
    this.receive(matchSnapshots(this.local).get(this.id)!)
  }

  setBotDebug(value: boolean) {
    this.debug = value
    if (this.local) this.local.debugBots = value
  }

  leave() {
    this.leaving = true
    if (this.room) return this.room.leave()
    if (this.local) disposeMatch(this.local)
    this.local = undefined
    if (this.arena) disposeCombatWorld(this.arena.world)
    this.arena = undefined
    return undefined
  }


  emote(value: EmoteAction) { this.room?.send('emote', value) }

  ready(value: boolean) { this.room?.send('roundReady', value) }

  step(input: ArenaInput, active: boolean) {
    if (this.local?.status === 'finalIntro') return stepMatch(this.local)
    const playing = (status?: RoundStatus) => status === 'live' || status === 'final'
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
    if (gap >= SNAPSHOT_INTERVAL || (gap > 0 && this.local.status !== this.ffa?.status)) {
      this.receive(matchSnapshots(this.local).get(this.id)!)
    }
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
      const worldImpact = event.type === 'hit' || event.type === 'area' && event.authoritative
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

  private presentationFrames() {
    const next = this.frames.findIndex(frame => frame.tick > this.viewTick)
    const left = next === -1 ? this.frames.at(-1) : this.frames[next - 1]
    const right = this.frames[next]
    const fraction = left && right ? (this.viewTick - left.tick) / (right.tick - left.tick) : 0
    return { left, right, fraction }
  }

  fieldProjectiles() {
    const { left, right, fraction } = this.presentationFrames()
    const rows = interpolateEntities(left?.entities.fieldFlights ?? [], right?.entities.byId, fraction)
    return spatialView(undefined, rows).abilities
  }

  remoteOperators(): (OperatorState & PilotViewState)[] {
    const { left, right, fraction } = this.presentationFrames()
    return this.operators.filter(live => live.id !== this.id).map(live => {
      const a = left?.operators.find(operator => operator.id === live.id)
      const b = right?.operators.find(operator => operator.id === live.id)
      const rows = interpolateEntities(left?.entities.byOwner.get(live.id) ?? [], right?.entities.byId, fraction)
      const spatial = spatialView(live.id, rows)
      if (!a) return { ...(b ?? live), ...spatial }
      if (!b || a.revision !== b.revision || Boolean(a.health) !== Boolean(b.health)) return { ...a, ...spatial }
      const { yaw, pitch, position, velocity } = interpolateMotion(a, b, a.aim, b.aim, fraction)
      const from = a.drone, to = b.drone
      const drone = from?.speed !== undefined && to?.speed !== undefined ? { ...from,
        position: plus(from.position, scale(minus(to.position, from.position), fraction)),
        facing: unit(plus(from.facing, scale(minus(to.facing, from.facing), fraction))),
        speed: from.speed + (to.speed - from.speed) * fraction,
      } : from
      return {
        ...a, ...spatial, drone,
        position: a.warps === b.warps ? position : a.position,
        velocity,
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
    const { tick, operators, ffa, progression, pickupCues, feed, awards, holes } = snapshot
    const presentation = this.snapshot = { tick, operators, ffa, progression, pickupCues, feed, awards, holes }
    this.receivedAt = this.now()
    this.frames.push({ tick, operators, entities: captureEntityPresentation(snapshot.entities) })
    if (this.frames.length > 12) this.frames.shift()
    const starting = !this.arena
    if (!this.arena) {
      const local = snapshot.operators.find(operator => operator.id === this.id)
      if (!local) return
      window.clearTimeout(this.startupTimer)
      const seat = this.map.seats[local.seat] ?? this.map.extraSeats?.[local.seat - this.map.seats.length]
      const { spawn, yaw } = seat ?? { spawn: local.position, yaw: local.aim.yaw }
      this.arena = spawnPilot(createCombatWorld(this.map, { prediction: true, breakable: 'replicated',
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
        point: () => chestPoint(actor),
        eligible: tick => actor.health > 0 && tick >= (actor.spawnProtectedUntil ?? 0),
      })
    }
    const before = this.arena.movement.position
    const revision = this.arena.life.revision
    const warps = this.arena.abilities.warps
    syncRings(world.terrain, this.map.finals?.lastStand, snapshot.ffa.final?.collapse?.fallen)
    syncFractures(this.arena.world, snapshot.fractures ?? freshFractures(this.arena.world))
    cutHoles(this.arena.world, snapshot.holes ?? [])
    restorePilot(this.arena, snapshot.self)
    installCombatEntities(world, snapshot.entities, this.id)
    syncSalvage(this.arena.world, snapshot.tick, false)
    while (this.pending.length && this.pending[0].sequence <= snapshot.ack) this.pending.shift()
    const round = snapshot.ffa
    if ((round.status === 'live' || round.status === 'final') && !isDead(this.arena.vitals)) {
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

export function serverEndpoint() {
  return import.meta.env.VITE_BEDLOCK_ENDPOINT
    || (import.meta.env.DEV ? `${location.protocol}//${location.hostname}:2567` : location.origin)
}

type Pose = { position: Vec3; velocity: Vec3 }
type Look = { yaw: number; pitch: number }
export function interpolateMotion(a: Pose, b: Pose, from: Look, to: Look, fraction: number) {
  const turn = to.yaw - from.yaw
  return {
    yaw: from.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction,
    pitch: from.pitch + (to.pitch - from.pitch) * fraction,
    position: plus(a.position, scale(minus(b.position, a.position), fraction)),
    velocity: plus(a.velocity, scale(minus(b.velocity, a.velocity), fraction)),
  }
}

import { createMatch, disposeMatch, joinMatch, leaveMatch, stepMatch, type Match } from '../../packages/shared/match/world'
import { withMatchSnapshotViews } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { Room, type Client } from '@colyseus/core'
import { arenaMaps, withCapacity, defaultMapId, isMapId, type MapId } from '../../packages/content/maps'
import { SNAPSHOT_INTERVAL } from '../../packages/shared/match/protocol'
import { relayEmote, type EmoteSession } from '../../packages/shared/match/emote'
import { ProfileTable } from '../../packages/shared/match/profiles'

export interface RoomOptions { map?: unknown }

export class PilotRoom extends Room<{ metadata: { map: MapId } }> {
  override maxMessagesPerSecond = 150
  protected session!: Match
  protected createMatch(map: MapId) {
    const arena = withCapacity(arenaMaps[map], Number(process.env.BEDLOCK_MAX_PLAYERS))
    return createMatch(undefined, undefined, 1, undefined, arena)
  }
  private readonly subscribed = new Set<string>()
  /** Appearances, sent beside the match and never inside its snapshots. */
  protected readonly profiles = new ProfileTable()
  private readonly emoteSessions = new Map<string, EmoteSession>()
  private roundLocked = false

  override onCreate(options?: RoomOptions) {
    // The matchmaker filters on the requested map. Metadata reports the map the match was built on.
    this.session = this.createMatch(isMapId(options?.map) ? options.map : defaultMapId)
    this.maxClients = this.session.map.seats.length
    void this.setMetadata({ map: this.session.map.id })
    this.onMessage('ready', client => {
      client.send('map', this.session.map.id)
      this.subscribed.add(client.sessionId)
      client.send('profiles', this.profiles.table())
    })
    this.onMessage('appearance', (client, appearance: unknown) => {
      if (this.profiles.change(client.sessionId, appearance, this.session.status)) this.broadcast('profiles', this.profiles.table())
    })
    this.onMessage('input', (client, message: unknown) => { queueInput(this.session, client.sessionId, message) })
    this.onMessage('emote', (client, message: unknown) => {
      if (!this.subscribed.has(client.sessionId)) return
      const cue = relayEmote(this.session, this.emoteSessions, client.sessionId, message)
      if (cue) this.broadcast('emote', cue, { except: client })
    })
    this.onMessage('roundReady', (client, ready: unknown) => {
      if (typeof ready !== 'boolean') return
      setReady(this.session, client.sessionId, ready)
      this.updateLock()
    })
    this.setFixedTimestep(() => {
      this.stepMatch()
      this.updateLock()
      if (this.session.tick % SNAPSHOT_INTERVAL) return
      withMatchSnapshotViews(this.session, snapshots => {
        for (const client of this.clients) {
          if (!this.subscribed.has(client.sessionId)) continue
          const snapshot = snapshots.get(client.sessionId)
          if (snapshot) client.send('snapshot', snapshot)
        }
      })
    }, 60)
  }

  override onJoin(client: Client, options?: { appearance?: unknown }) {
    if (!joinMatch(this.session, client.sessionId)) throw new Error('The room is full or the round is underway.')
    this.profiles.join(client.sessionId, options?.appearance)
    this.broadcast('profiles', this.profiles.table())
  }

  override onLeave(client: Client) {
    this.subscribed.delete(client.sessionId)
    this.emoteSessions.delete(client.sessionId)
    leaveMatch(this.session, client.sessionId)
    if (this.profiles.leave(client.sessionId)) this.broadcast('profiles', this.profiles.table())
    this.updateLock()
  }

  override onDispose() { disposeMatch(this.session) }

  protected stepMatch() { stepMatch(this.session) }

  private updateLock() {
    const lock = this.session.status !== 'lobby' && this.session.status !== 'live'
    if (lock === this.roundLocked || !lock && this.clients.length >= this.maxClients) return
    this.roundLocked = lock
    if (lock) void this.lock()
    else void this.unlock()
  }
}

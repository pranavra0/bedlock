import { createMatch, disposeMatch, joinMatch, leaveMatch, stepMatch, type Match } from '../../packages/shared/match/world'
import { withMatchSnapshotViews } from '../../packages/shared/match/snapshots'
import { queueInput, queuePurchase } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { Room, type Client } from '@colyseus/core'
import { defaultMapId, isMapId, type MapId } from '../../packages/content/maps'
import { SNAPSHOT_INTERVAL } from '../../packages/shared/match/protocol'

export interface RoomOptions { map?: unknown }

export class PilotRoom extends Room<{ metadata: { map: MapId } }> {
  override maxMessagesPerSecond = 150
  protected session!: Match
  protected createMatch(map: MapId) { return createMatch(undefined, undefined, 1, undefined, map) }
  private readonly subscribed = new Set<string>()
  private roundLocked = false

  override onCreate(options?: RoomOptions) {
    // The matchmaker filters on the requested map. Metadata reports the map the match was built on.
    this.session = this.createMatch(isMapId(options?.map) ? options.map : defaultMapId)
    this.maxClients = this.session.map.seats.length
    void this.setMetadata({ map: this.session.map.id })
    this.onMessage('ready', client => {
      client.send('map', this.session.map.id)
      this.subscribed.add(client.sessionId)
    })
    this.onMessage('input', (client, message: unknown) => { queueInput(this.session, client.sessionId, message) })
    this.onMessage('shop', (client, message: unknown) => {
      const reply = queuePurchase(this.session, client.sessionId, message)
      if (reply) client.send('purchase', reply)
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

  override onJoin(client: Client) {
    if (!joinMatch(this.session, client.sessionId)) throw new Error('The room is full or the round is underway.')
  }

  override onLeave(client: Client) {
    this.subscribed.delete(client.sessionId)
    leaveMatch(this.session, client.sessionId)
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

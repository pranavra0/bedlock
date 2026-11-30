import { Room, type Client } from '@colyseus/core'
import { SNAPSHOT_INTERVAL, scrimSeats } from '../../packages/shared/scrim/protocol'
import { Scrim } from './scrim'

export class ScrimRoom extends Room {
  maxClients = scrimSeats.length
  maxMessagesPerSecond = 150
  private readonly scrim = new Scrim()
  private readonly subscribed = new Set<string>()

  onCreate() {
    this.onMessage('ready', client => { this.subscribed.add(client.sessionId) })
    this.onMessage('input', (client, message: unknown) => { this.scrim.input(client.sessionId, message) })
    this.onMessage('shop', (client, message: unknown) => { this.scrim.shop(client.sessionId, message) })
    this.setFixedTimestep(() => {
      this.scrim.step()
      if (this.scrim.tick % SNAPSHOT_INTERVAL) return
      const snapshots = this.scrim.snapshots()
      for (const client of this.clients) {
        if (!this.subscribed.has(client.sessionId)) continue
        const snapshot = snapshots.get(client.sessionId)
        if (snapshot) client.send('snapshot', snapshot)
      }
    }, 60)
  }

  onJoin(client: Client) {
    if (!this.scrim.join(client.sessionId)) throw new Error('This scrim is full.')
  }

  onLeave(client: Client) {
    this.subscribed.delete(client.sessionId)
    this.scrim.leave(client.sessionId)
  }
  onDispose() { this.scrim.dispose() }
}

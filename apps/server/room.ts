import { Room, type Client } from '@colyseus/core'
import { sluiceSeats } from '../../packages/content/maps/sluice'
import { SNAPSHOT_INTERVAL } from '../../packages/shared/match/protocol'
import { PilotFfa } from './ffa'

export class PilotRoom extends Room {
  maxClients = sluiceSeats.length
  maxMessagesPerSecond = 150
  protected readonly session = this.createMatch()
  protected createMatch() { return new PilotFfa() }
  private readonly subscribed = new Set<string>()
  private roundLocked = false

  onCreate() {
    this.onMessage('ready', client => { this.subscribed.add(client.sessionId) })
    this.onMessage('input', (client, message: unknown) => { this.session.input(client.sessionId, message) })
    this.onMessage('shop', (client, message: unknown) => {
      if (this.session.shop(client.sessionId, message)) return
      if (typeof message === 'object' && message && 'id' in message && Number.isSafeInteger(message.id)) {
        client.send('purchase', { id: message.id, ok: false })
      }
    })
    this.onMessage('roundReady', (client, ready: unknown) => {
      if (typeof ready !== 'boolean') return
      this.session.ready(client.sessionId, ready)
      this.updateLock()
    })
    this.setFixedTimestep(() => {
      this.session.step()
      if (this.session.tick % SNAPSHOT_INTERVAL) return
      const snapshots = this.session.snapshots()
      for (const client of this.clients) {
        if (!this.subscribed.has(client.sessionId)) continue
        const snapshot = snapshots.get(client.sessionId)
        if (snapshot) client.send('snapshot', snapshot)
      }
    }, 60)
  }

  onJoin(client: Client) {
    if (!this.session.join(client.sessionId)) throw new Error('The room is full or the round is underway.')
  }

  onLeave(client: Client) {
    this.subscribed.delete(client.sessionId)
    this.session.leave(client.sessionId)
    this.updateLock()
  }

  onDispose() { this.session.dispose() }

  private updateLock() {
    const lock = this.session.status !== 'lobby'
    if (lock === this.roundLocked) return
    this.roundLocked = lock
    if (lock) void this.lock()
    else if (this.clients.length < this.maxClients) void this.unlock()
  }
}

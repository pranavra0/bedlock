import { Room, type Client } from '@colyseus/core'
import { vesperSeats } from '../../packages/content/maps/vesper'
import { yardSeats } from '../../packages/content/maps/yard'
import { SNAPSHOT_INTERVAL, scrimSeats } from '../../packages/shared/scrim/protocol'
import { RelayMatch } from './match'
import { PilotFfa } from './ffa'
import { Scrim, type ArenaSession } from './scrim'

abstract class ArenaRoom extends Room {
  maxMessagesPerSecond = 150
  protected abstract readonly session: ArenaSession
  private readonly subscribed = new Set<string>()

  onCreate() {
    this.onMessage('ready', client => { this.subscribed.add(client.sessionId) })
    this.onMessage('input', (client, message: unknown) => { this.session.input(client.sessionId, message) })
    this.onMessage('shop', (client, message: unknown) => { this.session.shop(client.sessionId, message) })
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
  }

  onDispose() { this.session.dispose() }
}

export class ScrimRoom extends ArenaRoom {
  maxClients = scrimSeats.length
  protected readonly session = new Scrim()
}

abstract class MatchRoom extends ArenaRoom {
  protected abstract override readonly session: ArenaSession & Pick<RelayMatch, 'status' | 'ready'>

  override onCreate() {
    super.onCreate()
    this.onMessage('roundReady', (client, ready: unknown) => {
      if (typeof ready !== 'boolean') return
      this.session.ready(client.sessionId, ready)
      this.updateLock()
    })
  }

  override onLeave(client: Client) {
    super.onLeave(client)
    this.updateLock()
  }

  private roundLocked = false

  private updateLock() {
    const lock = this.session.status !== 'lobby'
    if (lock === this.roundLocked) return
    this.roundLocked = lock
    if (lock) void this.lock()
    else if (this.clients.length < this.maxClients) void this.unlock()
  }
}

export class RelayRoom extends MatchRoom {
  maxClients = vesperSeats.length
  protected readonly session = this.createMatch()

  protected createMatch() { return new RelayMatch() }
}

export class PilotRoom extends MatchRoom {
  maxClients = yardSeats.length
  protected readonly session = this.createMatch()

  protected createMatch() { return new PilotFfa() }
}

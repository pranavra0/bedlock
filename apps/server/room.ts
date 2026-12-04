import { createMatch, disposeMatch, joinMatch, leaveMatch, stepMatch } from '../../packages/shared/match/world'
import { withMatchSnapshotViews } from '../../packages/shared/match/snapshots'
import { queueInput, queuePurchase } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { Room, type Client } from '@colyseus/core'
import { sluiceSeats } from '../../packages/content/maps/sluice'
import { SNAPSHOT_INTERVAL } from '../../packages/shared/match/protocol'

export class PilotRoom extends Room {
  maxClients = sluiceSeats.length
  maxMessagesPerSecond = 150
  protected readonly session = this.createMatch()
  protected createMatch() { return createMatch() }
  private readonly subscribed = new Set<string>()
  private roundLocked = false

  onCreate() {
    this.onMessage('ready', client => { this.subscribed.add(client.sessionId) })
    this.onMessage('input', (client, message: unknown) => { queueInput(this.session, client.sessionId, message) })
    this.onMessage('shop', (client, message: unknown) => {
      if (queuePurchase(this.session, client.sessionId, message)) return
      if (typeof message === 'object' && message && 'id' in message && Number.isSafeInteger(message.id)) {
        client.send('purchase', { id: message.id, ok: false })
      }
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

  onJoin(client: Client) {
    if (!joinMatch(this.session, client.sessionId)) throw new Error('The room is full or the round is underway.')
  }

  onLeave(client: Client) {
    this.subscribed.delete(client.sessionId)
    leaveMatch(this.session, client.sessionId)
    this.updateLock()
  }

  onDispose() { disposeMatch(this.session) }

  protected stepMatch() { stepMatch(this.session) }

  private updateLock() {
    const lock = this.session.status !== 'lobby' && this.session.status !== 'live'
    if (lock === this.roundLocked || !lock && this.clients.length >= this.maxClients) return
    this.roundLocked = lock
    if (lock) void this.lock()
    else void this.unlock()
  }
}

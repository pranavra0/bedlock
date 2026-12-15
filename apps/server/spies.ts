import { type Client, Room } from '@colyseus/core'
import { Infiltration } from '../../packages/shared/match/spies'
import { disposeCombatWorld } from '../../packages/shared/combat/world'
import { ProfileTable } from '../../packages/shared/match/profiles'
import { SNAPSHOT_INTERVAL } from '../../packages/shared/match/protocol'

export class SpyRoom extends Room {
  override maxClients = 4
  override maxMessagesPerSecond = 150
  private profiles = new ProfileTable()
  private game!: Infiltration
  override onCreate(options: { difficulty?: string } = {}) {
    this.game = new Infiltration(
      options.difficulty === 'Hard' || options.difficulty === 'Easy' ? options.difficulty : 'Normal',
    )
    this.onMessage('input', (client, msg) => this.game.input(client.sessionId, msg?.life, msg?.command))
    this.setFixedTimestep(() => {
      this.game.step()
      if (this.game.world.tick % SNAPSHOT_INTERVAL === 0) {
        for (const client of this.clients) {
          if (this.game.world.entities.has(client.sessionId)) {
            client.send('frame', this.game.snapshot(client.sessionId))
          }
        }
      }
    }, 60)
  }
  override onJoin(client: Client, options: { role?: string; appearance?: unknown } = {}) {
    this.game.join(client.sessionId, options.role === 'merc' ? false : options.role === 'spy' ? true : undefined)
    this.profiles.join(client.sessionId, options.appearance)
    this.broadcast('profiles', this.profiles.table())
  }
  override onLeave(client: Client) {
    this.game.leave(client.sessionId)
    if (this.profiles.leave(client.sessionId)) this.broadcast('profiles', this.profiles.table())
  }
  override onDispose() {
    disposeCombatWorld(this.game.world)
  }
}

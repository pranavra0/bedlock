import { type Client, Room } from '@colyseus/core'
import { Infiltration } from '../../packages/shared/match/spies'
import { disposeCombatWorld } from '../../packages/shared/combat/world'
import { ProfileTable } from '../../packages/shared/match/profiles'
import { SNAPSHOT_INTERVAL } from '../../packages/shared/match/protocol'
import { SpyVoice } from './spy-voice'
import { defaultInfiltrationMap, infiltrationMap } from '../../packages/content/match/spies'

export class SpyRoom extends Room {
  override maxClients = 4
  override maxMessagesPerSecond = 150
  private profiles = new ProfileTable()
  private game!: Infiltration
  private voice!: SpyVoice
  override async onCreate(options: { difficulty?: string; interceptable?: boolean; map?: string } = {}) {
    await this.setPrivate(true)
    this.game = new Infiltration(
      options.difficulty === 'Hard' || options.difficulty === 'Easy' ? options.difficulty : 'Normal',
      infiltrationMap(options.map) ?? defaultInfiltrationMap,
    )
    this.voice = new SpyVoice(this.game, options.interceptable === true)
    this.onMessage('infiltration-map', () => this.game.map.id)
    this.onMessage('profiles', () => this.profiles.table())
    this.onMessage('voice-request', (client, msg) => this.voice.request(client, msg))
    this.onMessage('voice-talk', (client, msg) => this.voice.talk(client, msg))
    this.onMessage('voice-mute', (client, msg) => this.voice.mute(client, msg))
    this.onMessage('loadout', (client, msg) => this.game.loadout(client.sessionId, msg))
    this.onMessage('input', (client, msg) => this.game.input(client.sessionId, msg?.life, msg?.command))
    this.setFixedTimestep(() => {
      this.game.step()
      this.voice.schedule()
      if (this.game.world.tick % SNAPSHOT_INTERVAL === 0) {
        for (const client of this.clients) {
          if (this.game.world.entities.has(client.sessionId)) {
            client.send('frame', this.game.snapshot(client.sessionId))
          }
        }
      }
    }, 60)
  }
  override onJoin(client: Client, options: { role?: string; appearance?: unknown; loadout?: unknown } = {}) {
    this.game.join(client.sessionId, options.role === 'merc' ? false : options.role === 'spy' ? true : undefined, options.loadout)
    this.profiles.join(client.sessionId, options.appearance)
    this.broadcast('profiles', this.profiles.table())
  }
  override onDrop(client: Client) {
    this.voice.leave(client.sessionId)
  }
  override onLeave(client: Client) {
    this.voice.leave(client.sessionId)
    this.game.leave(client.sessionId)
    if (this.profiles.leave(client.sessionId)) this.broadcast('profiles', this.profiles.table())
  }
  override onDispose() {
    this.voice.dispose()
    disposeCombatWorld(this.game.world)
  }
}

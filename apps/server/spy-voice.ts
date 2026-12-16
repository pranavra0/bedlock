import type { Client } from '@colyseus/core'
import { createWorker, type types } from 'mediasoup'
import type { Infiltration } from '../../packages/shared/match/spies'

let worker: Promise<types.Worker> | undefined
let mediaServer: Promise<types.WebRtcServer> | undefined
async function routerForRoom() {
  const instance = await (worker ??= createWorker().then(instance => {
    instance.on('died', () => { worker = mediaServer = undefined })
    return instance
  }).catch(error => {
    worker = undefined
    throw error
  }))
  const announcedAddress = process.env.VOICE_ANNOUNCED_ADDRESS
  const ip = process.env.VOICE_BIND_ADDRESS ?? (announcedAddress ? '0.0.0.0' : '127.0.0.1')
  const port = Number(process.env.VOICE_PORT ?? 2570)
  const server = await (mediaServer ??= instance.createWebRtcServer({
    listenInfos: [{ protocol: 'udp', ip, announcedAddress, port }, { protocol: 'tcp', ip, announcedAddress, port }],
  }).catch(error => {
    mediaServer = undefined
    throw error
  }))
  const router = await instance.createRouter({ mediaCodecs: [{ kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 }] })
  return { server, router }
}

type Receive = {
  consumer?: types.Consumer
  sourceLife: number
  listenerLife: number
  intercepted: boolean
}
type Peer = {
  client: Client
  send?: types.WebRtcTransport
  recv?: types.WebRtcTransport
  producer?: types.Producer
  caps?: types.RtpCapabilities
  talk?: { life: number; until: number }
  muted: Set<string>
  receives: Map<Peer, Receive>
}
type Request = {
  op?: string
  accept?: boolean
  direction?: 'send' | 'recv'
  dtlsParameters?: types.DtlsParameters
  rtpParameters?: types.RtpParameters
  caps?: types.RtpCapabilities
  consumer?: string
}

export class SpyVoice {
  private readonly peers = new Map<string, Peer>()
  private media?: ReturnType<typeof routerForRoom>
  private scheduled?: NodeJS.Immediate

  constructor(private readonly game: Infiltration, readonly interceptable: boolean) {}

  talk(client: Client, msg: { life?: number; active?: boolean } | undefined) {
    const peer = this.peers.get(client.sessionId)
    if (!peer) return
    const state = this.game.radioState(client.sessionId, false)
    peer.talk = msg?.active === true && peer.producer && state && state.life === msg.life
      ? { life: state.life, until: performance.now() + 750 } : undefined
    this.schedule()
  }

  mute(client: Client, ids: unknown) {
    const peer = this.peers.get(client.sessionId)
    if (!peer || !Array.isArray(ids)) return
    peer.muted = new Set(ids.slice(0, 4).filter(id => typeof id === 'string'))
    this.schedule()
  }

  async request(client: Client, msg: Request | undefined) {
    if (!msg) throw Error('Invalid voice request')
    const id = client.sessionId
    if (msg.op === 'config') return { interceptable: this.interceptable }
    if (msg.op === 'stop') { this.leave(id); return }
    if (msg.op === 'start') {
      if (this.interceptable && msg.accept !== true) throw Error('Consent required')
      if (this.peers.has(id)) throw Error('Voice already enabled')
      const peer: Peer = { client, muted: new Set(), receives: new Map() }
      this.peers.set(id, peer)
      try {
        const { server, router } = await this.roomMedia()
        const options = { webRtcServer: server, enableUdp: true, enableTcp: true, preferUdp: true }
        for (const direction of ['send', 'recv'] as const) {
          const transport = await router.createWebRtcTransport(options)
          if (this.peers.get(id) !== peer) { transport.close(); throw Error('Voice ended') }
          peer[direction] = transport
        }
        peer.recv!.on('routerclose', () => {
          if (this.peers.get(id) !== peer) return
          this.leave(id)
          client.send('voice-ended')
        })
        const describe = ({ id, iceParameters, iceCandidates, dtlsParameters }: types.WebRtcTransport) =>
          ({ id, iceParameters, iceCandidates, dtlsParameters })
        return { caps: router.rtpCapabilities, send: describe(peer.send!), recv: describe(peer.recv!) }
      } catch (error) {
        if (this.peers.get(id) === peer) this.leave(id)
        throw error
      }
    }
    const peer = this.peers.get(id)
    if (!peer) throw Error('Voice unavailable')
    if (msg.op === 'connect' && msg.dtlsParameters && (msg.direction === 'send' || msg.direction === 'recv')) {
      await peer[msg.direction]!.connect({ dtlsParameters: msg.dtlsParameters })
      return
    }
    if (msg.op === 'produce' && msg.rtpParameters && peer.send && !peer.producer) {
      const producer = await peer.send.produce({ kind: 'audio', rtpParameters: msg.rtpParameters })
      if (this.peers.get(id) !== peer || peer.producer) { producer.close(); throw Error('Voice ended') }
      peer.producer = producer
      return { id: producer.id }
    }
    if (msg.op === 'listen' && msg.caps && peer.recv && !peer.caps) {
      peer.caps = msg.caps
      this.schedule()
      return
    }
    if (msg.op === 'ready' && typeof msg.consumer === 'string') {
      for (const [source, receive] of peer.receives) {
        if (receive.consumer?.id !== msg.consumer) continue
        if (this.matches(this.route(source, peer), receive)) {
          await receive.consumer.resume()
          if (peer.receives.get(source) === receive && this.matches(this.route(source, peer), receive)) {
            if (receive.intercepted) client.send('voice-intercepted')
            return
          }
        }
        this.revoke(peer, source, receive)
        return
      }
      return
    }
    throw Error('Invalid voice request')
  }

  private roomMedia() {
    return this.media ??= routerForRoom().then(media => {
      media.router.observer.once('close', () => { this.media = undefined })
      return media
    }).catch(error => {
      this.media = undefined
      throw error
    })
  }

  // Media changes run after the completed simulation tick.
  schedule() {
    if (!this.peers.size) return
    this.scheduled ??= setImmediate(() => {
      this.scheduled = undefined
      for (const listener of this.peers.values()) {
        for (const [source, receive] of listener.receives) {
          if (!this.matches(this.route(source, listener), receive)) this.revoke(listener, source, receive)
        }
      }
      for (const listener of this.peers.values()) {
        if (!listener.caps) continue
        for (const source of this.peers.values()) {
          if (listener.receives.has(source)) continue
          const route = this.route(source, listener)
          if (route) void this.subscribe(source, listener, route)
        }
      }
    })
  }

  private route(source: Peer, listener: Peer): Receive | undefined {
    if (!source.producer || !source.talk || source.talk.until < performance.now() || source === listener ||
      listener.muted.has(source.client.sessionId)) return
    const a = this.game.radioState(source.client.sessionId, this.interceptable)
    const b = this.game.radioState(listener.client.sessionId, this.interceptable)
    if (!a || !b || a.life !== source.talk.life) return
    const intercepted = a.spy !== b.spy
    if (intercepted && (!this.interceptable || a.spy || !a.tagged || a.jammed || b.jammed)) return
    return { sourceLife: a.life, listenerLife: b.life, intercepted }
  }

  private matches(route: Receive | undefined, previous: Receive) {
    return route && route.sourceLife === previous.sourceLife && route.listenerLife === previous.listenerLife &&
      route.intercepted === previous.intercepted
  }

  private async subscribe(source: Peer, listener: Peer, receive: Receive) {
    listener.receives.set(source, receive)
    try {
      const { router } = (await this.media)!
      if (listener.receives.get(source) !== receive) return
      const producerId = source.producer!.id
      const rtpCapabilities = listener.caps!
      if (!router.canConsume({ producerId, rtpCapabilities })) throw Error('Incompatible voice codec')
      const consumer = await listener.recv!.consume({ producerId, rtpCapabilities, paused: true })
      if (listener.receives.get(source) !== receive || !this.matches(this.route(source, listener), receive)) {
        consumer.close()
        this.revoke(listener, source, receive)
        return
      }
      receive.consumer = consumer
      listener.client.send('voice-track', {
        id: consumer.id, producerId, kind: consumer.kind, rtpParameters: consumer.rtpParameters,
        source: source.client.sessionId,
      })
    } catch {
      if (listener.receives.get(source) === receive) receive.consumer?.close()
    }
  }

  private revoke(listener: Peer, source: Peer, receive: Receive) {
    if (listener.receives.get(source) !== receive) return
    listener.receives.delete(source)
    if (!receive.consumer) return
    receive.consumer.close()
    listener.client.send('voice-close', receive.consumer.id)
  }

  leave(id: string) {
    const peer = this.peers.get(id)
    if (!peer) return
    this.peers.delete(id)
    for (const [source, receive] of peer.receives) this.revoke(peer, source, receive)
    for (const listener of this.peers.values()) {
      const receive = listener.receives.get(peer)
      if (receive) this.revoke(listener, peer, receive)
    }
    peer.send?.close()
    peer.recv?.close()
  }

  dispose() {
    if (this.scheduled) clearImmediate(this.scheduled)
    for (const id of this.peers.keys()) this.leave(id)
    void this.media?.then(({ router }) => router.close()).catch(() => {})
  }
}

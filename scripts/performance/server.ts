import { performance } from 'node:perf_hooks'
import { Client, type Room } from '@colyseus/sdk'
import { WebSocketClient } from '@colyseus/ws-transport'
import { PilotRoom } from '../../apps/server/room'
import { arenaMaps, type MapId } from '../../packages/content/maps'
import { facingOf } from '../../packages/shared/combat/aim'
import { queueInput } from '../../packages/shared/match/commands'
import { FFA_ROOM } from '../../packages/shared/match/ffa'
import { ffaRules } from '../../packages/content/match/ffa'
import { setReady } from '../../packages/shared/match/round'
import { encodeInput, SNAPSHOT_INTERVAL, type MatchSnapshot } from '../../packages/shared/match/protocol'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { createMatch, disposeMatch, getOperator, joinMatch, stepMatch, type Match } from '../../packages/shared/match/world'
import { vec } from '../../packages/shared/movement/math'
import { distribution } from './statistics'

export const tickWork: number[] = []
export const simulationWork: number[] = []

export class BenchmarkRoom extends PilotRoom {
  protected override createMatch(map: MapId) { return createMatch({ ...ffaRules, countdown: 1 }, undefined, 1, 147, map) }

  override setFixedTimestep(step: Parameters<PilotRoom['setFixedTimestep']>[0], rate?: number,
    options?: Parameters<PilotRoom['setFixedTimestep']>[2]) {
    super.setFixedTimestep(ctx => {
      const start = performance.now()
      step(ctx)
      if (this.session.status === 'live') tickWork.push(performance.now() - start)
    }, rate, options)
  }

  protected override stepMatch() {
    const start = performance.now()
    super.stepMatch()
    if (this.session.status === 'live') simulationWork.push(performance.now() - start)
  }
}

function input(tick: number, seat: number, revision: number) {
  const yaw = (seat % 2 ? 1 : -1) * Math.sin(tick / 75) * 1.5
  return encodeInput(tick, Math.max(0, tick - 6), {
    aim: { yaw, pitch: -0.1, shoulder: 1, ads: false },
    movement: { facing: facingOf(yaw), wish: vec(0, 0, tick % 170 < 100 ? -1 : 1),
      boost: tick % 111 < 20, jump: tick % 100 === 23, crouch: false },
    combat: { fire: tick % 124 < 79, melee: false, meleePressed: false},
  }, true, revision)
}

export async function joinPeers(origin: string, code: string, map: MapId) {
  const client = new Client(origin)
  const peers: Room[] = []
  try {
    for (let index = 1; index < arenaMaps[map].seats.length; index++) {
      const peer = await client.joinById(code)
      peers.push(peer)
      peer.onMessage('map', () => {})
      peer.onMessage('profiles', () => {})
      let sequence = 0
      peer.onMessage<MatchSnapshot>('snapshot', snapshot => {
        if (snapshot.ffa.status === 'live') {
          for (let offset = 0; offset < SNAPSHOT_INTERVAL; offset++) {
            peer.send('input', input(++sequence, index, snapshot.self.life.revision))
          }
        }
      })
      peer.send('ready')
      peer.send('roundReady', true)
    }
    return peers
  } catch (error) {
    await Promise.allSettled(peers.map(peer => peer.leave()))
    throw error
  }
}

export function downlinkJitter() {
  const original = WebSocketClient.prototype.raw
  const sockets = new WeakMap<WebSocketClient, { next: number; sequence: number }>()
  const variation = [0, -12, 9, 17, -5, 12, -8]
  WebSocketClient.prototype.raw = function (data, options, callback) {
    let link = sockets.get(this)
    if (!link) sockets.set(this, link = { next: 0, sequence: 0 })
    const now = performance.now()
    const due = Math.max(link.next, now + 60 + variation[link.sequence++ % variation.length])
    link.next = due
    const copy = Buffer.from(data)
    setTimeout(() => {
      if (this.readyState === 1) original.call(this, copy, options, callback)
    }, due - now)
  }
  return () => { WebSocketClient.prototype.raw = original }
}

export function capacity(ticks: number, capture: (match: Match) => unknown = matchSnapshots, map: MapId = 'sluice') {
  const run = () => {
    const match = createMatch({ ...ffaRules, countdown: 0 }, undefined, 1, 147, map)
    const ids = match.map.seats.map((_, seat) => 'peer-' + seat)
    try {
      for (const [seat, id] of ids.entries()) joinMatch(match, id, seat)
      for (const id of ids) setReady(match, id, true)
      const samples: number[] = []
      for (let tick = 1; tick <= ticks + 120; tick++) {
        const start = performance.now()
        for (const [seat, id] of ids.entries()) queueInput(match, id, input(tick, seat, getOperator(match, id)!.life.revision))
        stepMatch(match)
        if (match.tick % SNAPSHOT_INTERVAL === 0) capture(match)
        if (tick > 120) samples.push(performance.now() - start)
      }
      if (match.status !== 'live') throw new Error('Server throughput fixture did not enter a live match.')
      const duration = samples.reduce((sum, sample) => sum + sample, 0)
      return { tickMs: distribution(samples), singleCoreCpuTicksPerSecond: samples.length * 1000 / duration }
    } finally { disposeMatch(match) }
  }
  return Array.from({ length: 3 }, run)
}

export { FFA_ROOM }

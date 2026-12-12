import { tuneEvents } from '../packages/content/match/events'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import RAPIER from '@dimforge/rapier3d-compat'
import { Client, type Room } from '@colyseus/sdk'
import { Server } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import { PilotRoom } from '../apps/server/room'
import { sluiceFailures } from '../packages/content/maps/failures'
import { salvagePose } from '../packages/shared/combat/salvage'
import { stressTerrain } from '../packages/shared/combat/fracture'
import { createMatch, type Match } from '../packages/shared/match/world'
import { FFA_ROOM } from '../packages/shared/match/ffa'
import { ffaRules } from '../packages/content/match/ffa'
import type { MatchSnapshot } from '../packages/shared/match/protocol'

let match!: Match
class FractureRoom extends PilotRoom {
  protected override createMatch() {
    match = createMatch({ ...ffaRules, countdown: 0.15, fieldEvents: tuneEvents({ supplyDrop: { every: 60 } }) }, undefined, 1, 19, 'sluice')
    return match
  }
}

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 250; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  throw new Error('Timed out waiting for match snapshot')
}

await RAPIER.init()
const server = createServer()
const game = new Server({ transport: new WebSocketTransport({ server }), greet: false, gracefullyShutdown: false })
game.define(FFA_ROOM, FractureRoom)
await game.listen(0, '127.0.0.1')
game.simulateLatency(120)
const client = new Client('http://127.0.0.1:' + (server.address() as AddressInfo).port)
const rooms: Room[] = []

function subscribe(room: Room) {
  rooms.push(room)
  const frames = new Map<number, MatchSnapshot>()
  room.onMessage<MatchSnapshot>('snapshot', frame => frames.set(frame.tick, frame))
  room.send('ready')
  return { room, frames, latest: () => [...frames.values()].at(-1) }
}

try {
  const one = subscribe(await client.create(FFA_ROOM))
  const two = subscribe(await client.joinById(one.room.roomId))
  one.room.send('roundReady', true)
  two.room.send('roundReady', true)
  await waitFor(() => one.latest()?.ffa.status === 'live' && two.latest()?.ffa.status === 'live')

  stressTerrain(match, sluiceFailures[1].bounds, 250)
  await waitFor(() => Boolean(one.latest()?.fractures?.[1].collapseAt))
  const warning = one.latest()!.fractures![1]
  assert.equal(warning.fallen, false)
  await waitFor(() => Boolean(two.latest()?.fractures?.[1].fallen))

  await waitFor(() => match.salvage?.pose.phase === 'lifting')
  const reinforcement = subscribe(await client.joinById(one.room.roomId))
  await waitFor(() => Boolean(reinforcement.latest()?.operators.length === 3))
  const initial = reinforcement.latest()!
  assert.deepEqual(initial.fractures![1], { ...warning, fallen: true })
  assert.equal(initial.fractures![0].fallen, false)
  assert.equal(salvagePose(initial.fractures, initial.tick)?.phase, 'lifting')

  stressTerrain(match, sluiceFailures[0].bounds, 250)
  await waitFor(() => Boolean(reinforcement.latest()?.fractures?.every((part, index) => index === 2 || part.fallen)))
  const final = reinforcement.latest()!
  await waitFor(() => one.frames.has(final.tick) && two.frames.has(final.tick))
  assert.deepEqual(one.frames.get(final.tick)!.fractures, final.fractures)
  assert.deepEqual(two.frames.get(final.tick)!.fractures, final.fractures)
  const poses = [one.frames.get(final.tick)!, two.frames.get(final.tick)!, final].map(frame => salvagePose(frame.fractures, frame.tick))
  assert.ok(poses[0])
  assert.deepEqual(poses[0], poses[1])
  assert.deepEqual(poses[1], poses[2])
  await waitFor(() => match.salvage?.pose.phase === 'docked')
  console.log('Three Colyseus peers agreed on both failure ticks at 120 ms RTT. Third joined mid-lift and all resolved the same crane pose.')
} finally {
  await Promise.allSettled(rooms.map(room => room.leave()))
  await game.gracefullyShutdown(false)
}

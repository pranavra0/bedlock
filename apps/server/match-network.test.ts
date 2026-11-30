import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { Server } from '@colyseus/core'
import { Client, type Room } from '@colyseus/sdk'
import { WebSocketTransport } from '@colyseus/ws-transport'
import RAPIER from '@dimforge/rapier3d-compat'
import { expect, it } from 'vitest'
import { vesperSeats } from '../../packages/content/maps/vesper'
import { facingOf } from '../../packages/shared/combat/aim'
import { MATCH_ROOM, matchRules } from '../../packages/shared/match/protocol'
import { vec } from '../../packages/shared/movement/math'
import { encodeInput, type ScrimSnapshot } from '../../packages/shared/scrim/protocol'
import { RelayMatch } from './match'
import { RelayRoom } from './room'

class QuickRelayRoom extends RelayRoom {
  protected override createMatch() {
    // Accelerate the clock milestones only. Clients have the same commands, geometry and simulation as production.
    return new RelayMatch({
      ...matchRules, countdown: 0.35, protection: 1, awakening: 2, collapse: 5, relicStart: 4,
      suddenDeath: 10, hardLimit: 18, contraction: 1, finalRadius: 22, stormDamage: 185,
    })
  }
}

interface Bot {
  room: Room
  sequence: number
  latest?: ScrimSnapshot
  statuses: Set<string>
  phases: Set<string>
  sawRelics: boolean
}

async function until(check: () => boolean, timeout = 4000) {
  const deadline = performance.now() + timeout
  while (!check()) {
    if (performance.now() > deadline) throw new Error('Timed out waiting for match state.')
    await delay(20)
  }
}

it('takes eight real network clients through lobby, combat inputs, sudden death, victory and rematch at 120 ms RTT', async () => {
  await RAPIER.init()
  const http = createServer()
  const server = new Server({
    transport: new WebSocketTransport({ server: http, maxPayload: 4096 }), greet: false, gracefullyShutdown: false,
  })
  server.define(MATCH_ROOM, QuickRelayRoom)
  await server.listen(0, '127.0.0.1')
  server.simulateLatency(120)
  const endpoint = 'http://127.0.0.1:' + (http.address() as AddressInfo).port
  const bots: Bot[] = []
  let pilot: ReturnType<typeof setInterval> | undefined

  try {
    for (let i = 0; i < 8; i++) {
      const client = new Client(endpoint)
      const room = i === 0 ? await client.joinOrCreate(MATCH_ROOM) : await client.joinById(bots[0].room.roomId)
      const bot: Bot = { room, sequence: 0, statuses: new Set(), phases: new Set(), sawRelics: false }
      room.reconnection.enabled = false
      room.onMessage<ScrimSnapshot>('snapshot', snapshot => {
        bot.latest = snapshot
        const state = snapshot.match!
        bot.statuses.add(state.status)
        bot.phases.add(state.phase)
        bot.sawRelics ||= state.pickups.some(pickup => pickup.currency === 'relics')
      })
      room.send('ready')
      bots.push(bot)
    }
    await until(() => bots.every(bot => bot.latest?.match?.seats.length === 8))
    expect(new Set(bots.map(bot => bot.room.roomId)).size).toBe(1)
    expect(bots[0].room.name).toBe(MATCH_ROOM)
    await expect(new Client(endpoint).joinById(bots[0].room.roomId)).rejects.toThrow()
    const ping = await new Promise<number>(resolve => bots[0].room.ping(resolve))
    expect(ping).toBeGreaterThanOrEqual(100)
    for (const bot of bots) bot.room.send('roundReady', true)
    for (const bot of bots) bot.room.send('shop', { id: 1, command: { type: 'buy', item: 'blink' } })

    pilot = setInterval(() => {
      for (const [seat, bot] of bots.entries()) {
        const state = bot.latest
        if (state?.match?.status !== 'live' || state.self.vitals.value <= 0) continue
        const { yaw } = vesperSeats[seat]
        const face = facingOf(yaw)
        const run = seat === 0 ? state.self.movement.position.z > 17 : state.match.elapsed < 0.7
        bot.room.send('input', encodeInput(++bot.sequence, Math.max(0, state.tick - 6), {
          aim: { yaw, pitch: 0, shoulder: 1, ads: false },
          movement: { wish: run ? face : vec(), facing: face, jump: false, dash: false, crouch: false },
          combat: { fire: seat === 0, melee: false, meleePressed: false, reload: false, parry: false, abilities: [] },
        }, true))
      }
    }, 17)

    await until(() => bots.every(bot => bot.latest?.match?.status === 'live'))
    await until(() => bots.every(bot => (bot.latest?.ack ?? 0) > 20))
    for (const [seat, bot] of bots.entries()) {
      const state = bot.latest!
      expect(Math.hypot(state.self.movement.position.x, state.self.movement.position.z)).toBeLessThan(60.5)
      expect(state.self.loadout.equipment).toEqual([])
      expect(state.operators.find(player => player.id === bot.room.sessionId)?.seat).toBe(seat)
    }
    expect(bots[0].latest!.self.ammo).toBeLessThan(24)
    await until(() => bots.every(bot => bot.latest?.match?.status === 'finished'), 17000)
    for (const [seat, bot] of bots.entries()) {
      const state = bot.latest!.match!
      expect(state.winner).toBe(0)
      expect(state.result).toBe('survival')
      expect(state.seats[seat].status).toBe(seat === 0 ? 'alive' : 'eliminated')
      expect([...bot.statuses]).toEqual(['lobby', 'countdown', 'live', 'finished'])
      expect([...bot.phases]).toEqual(['Awakening', 'Escalation', 'Collapse', 'Sudden death'])
      expect(bot.sawRelics).toBe(true)
    }

    for (const bot of bots) bot.room.send('roundReady', true)
    await until(() => bots.every(bot => bot.latest?.match?.round === 2 && bot.latest?.match?.status === 'live'))
    for (const bot of bots) {
      const state = bot.latest!
      expect(state.self.vitals.value).toBe(300)
      expect(state.self.loadout.wallet).toEqual({ souls: 120, essence: 0, relics: 0 })
      expect(state.match!.seats.every(seat => seat.patron === 900 && seat.status === 'alive')).toBe(true)
    }
  } finally {
    clearInterval(pilot)
    await Promise.allSettled(bots.map(bot => bot.room.leave()))
    await server.gracefullyShutdown(false)
  }
}, 30000)

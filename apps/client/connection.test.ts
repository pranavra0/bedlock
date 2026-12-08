import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it, vi } from 'vitest'
import { MatchConnection } from './connection'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import { getOperator, operators } from '../../packages/shared/match/world'
import { vec } from '../../packages/shared/movement/math'
import { pilotDash } from '../../packages/content/combat/pilot'
import { applyDamage, environmentDamage } from '../../packages/shared/combat/damage'
import type { Operator } from '../../packages/shared/match/world'

beforeAll(async () => { await RAPIER.init() })

it('plays each predicted dash once through acknowledgement and skips a rejected press', () => {
  vi.stubGlobal('window', globalThis)
  const event = vi.fn()
  const connection = MatchConnection.solo({ event, ready() {}, snapshot() {}, closed() {} })
  const input: ArenaInput = {
    movement: { wish: vec(1), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false },
    aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  }
  const press = { ...input, combat: { ...input.combat, dashPressed: true } }
  try {
    connection.restart({ bots: 1, seed: 7, difficulty: 'Normal' }, undefined, match => {
      const pilot = getOperator(match, connection.id)!
      // Fuel for exactly one ordinary dash before the second press.
      pilot.movement.rocket.fuel = pilot.movement.tuning.rocket.capacity * pilotDash.fuelFraction
    })
    connection.step(press, true)
    expect(event).toHaveBeenCalledWith(expect.objectContaining({ type: 'dash', actionId: 1 }), 'predicted',
      connection.id, expect.any(Number), expect.any(Number))
    for (let tick = 0; tick < 12; tick++) {
      connection.step(input, true)
      connection.flushSolo()
    }
    connection.step(press, true)
    connection.step(input, true)
    connection.flushSolo()
    expect(event.mock.calls.filter(([cue]) => cue.type === 'dash')).toHaveLength(1)
    expect(connection.arena?.movement.rocket.fuel).toBe(0)
  } finally {
    connection.leave()
    vi.unstubAllGlobals()
  }
})

it('presents confirmed contact once to the attacker, victim and observer paths', () => {
  vi.stubGlobal('window', globalThis)
  const event = vi.fn()
  let now = 100
  const connection = MatchConnection.solo({ event, ready() {}, snapshot() {}, closed() {} }, () => now)
  const input: ArenaInput = {
    movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false },
    aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  }
  try {
    let local!: Operator
    let bots!: Operator[]
    connection.restart({ bots: 2, seed: 7, difficulty: 'Normal' }, undefined, match => {
      local = getOperator(match, connection.id)!
      bots = operators(match).filter(actor => actor.brain)
      for (const actor of [local, ...bots]) actor.life.spawnProtectedUntil = 0
    })
    const [first, second] = bots
    const swing = { amount: 8, delivery: 'melee', heavy: true } as const
    applyDamage(local.world, { ...swing, source: local.id, target: first.id })
    applyDamage(local.world, { ...swing, source: first.id, target: local.id })
    applyDamage(local.world, { ...swing, source: first.id, target: second.id })
    for (let tick = 0; tick < 3; tick++) connection.step(input, true)
    expect(event.mock.calls.filter(([cue]) => cue.type === 'hit')).toHaveLength(0)
    connection.flushSolo()
    const hits = () => event.mock.calls.filter(([cue]) => cue.type === 'hit')
      .map(([cue, phase, owner]) => [cue.target, phase, owner])
    expect(hits()).toEqual([[first.id, 'confirmed', local.id], [local.id, 'remote', first.id]])
    now += 160
    connection.advanceView(now)
    connection.advanceView(now + 16)
    connection.flushSolo()
    expect(hits()).toEqual([
      [first.id, 'confirmed', local.id], [local.id, 'remote', first.id], [second.id, 'remote', first.id],
    ])
  } finally {
    connection.leave()
    vi.unstubAllGlobals()
  }
})

it('times out an unanswered armory order and settles pending orders when the connection closes', async () => {
  vi.stubGlobal('window', globalThis)
  vi.useFakeTimers()
  const connection = MatchConnection.solo({ event() {}, ready() {}, snapshot() {}, closed() {} })
  const input: ArenaInput = {
    movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false },
    aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  }
  try {
    let pilot!: Operator
    connection.restart({ bots: 1, seed: 7, difficulty: 'Normal' }, undefined, match => {
      pilot = getOperator(match, connection.id)!
    })
    environmentDamage(pilot, 'fall', 250)
    expect(connection.deathStore).toBeUndefined()
    for (let tick = 0; tick < 3; tick++) connection.step(input, false)
    connection.flushSolo()
    const revision = pilot.life.revision
    expect(connection.deathStore).toMatchObject({ revision, credits: 125, nextLife: [] })
    const delayed = connection.shop('rifle')
    await vi.advanceTimersByTimeAsync(3000)
    expect(await delayed).toEqual({ id: 1, revision, ok: false, reason: 'timeout' })
    const pending = connection.shop('smg')
    connection.leave()
    expect(await pending).toEqual({ id: 2, revision, ok: false, reason: 'disconnected' })
    expect(connection.deathStore).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    connection.leave()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

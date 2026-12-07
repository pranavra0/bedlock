import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it, vi } from 'vitest'
import { MatchConnection } from './connection'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import { getOperator } from '../../packages/shared/match/world'
import { vec } from '../../packages/shared/movement/math'
import { pilotDash } from '../../packages/content/combat/pilot'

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
    expect(event).toHaveBeenCalledWith(expect.objectContaining({ type: 'dash', actionId: 1 }), 'predicted', connection.id, expect.any(Number))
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

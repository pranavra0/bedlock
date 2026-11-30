import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground } from '../../packages/content/maps/playground'
import { CombatArena, type ArenaInput } from '../../packages/shared/combat/arena'
import { facingOf } from '../../packages/shared/combat/aim'
import { vec } from '../../packages/shared/movement/math'
import { createStage } from '../../packages/shared/physics/stage'
import { encodeInput, MAX_REWIND_TICKS, SCRIM_SPAWN_PITCH, scrimSeats } from '../../packages/shared/scrim/protocol'
import { Scrim } from './scrim'

beforeAll(async () => { await RAPIER.init() })

const rooms: Scrim[] = []
afterEach(() => { for (const room of rooms.splice(0)) room.dispose() })

function scrim() {
  const room = new Scrim()
  rooms.push(room)
  room.join('a')
  room.join('b')
  return room
}

function controls(seat = 0): ArenaInput {
  const { yaw } = scrimSeats[seat]
  return {
    aim: { yaw, pitch: SCRIM_SPAWN_PITCH, shoulder: 1, ads: false },
    movement: { wish: vec(), facing: facingOf(yaw), jump: false, dash: false, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false, parry: false, abilities: [] },
  }
}

describe('authoritative scrim', () => {
  it('caps the room at two seats and frees a seat on disconnect', () => {
    const room = scrim()
    expect(room.join('c')).toBe(false)
    room.leave('a')
    expect(room.join('c')).toBe(true)
    const players = room.snapshots().get('b')!.operators
    expect(players.map(player => [player.id, player.seat])).toEqual([['b', 1], ['c', 0]])
  })

  it('acknowledges only simulated commands and rejects replayed or malformed input and shop requests', () => {
    const room = scrim()
    const input = controls()
    input.movement.dash = true
    const dash = encodeInput(1, 0, input, true)
    expect(room.input('a', { ...dash, moveX: Infinity })).toBe(false)
    expect(room.input('a', { ...dash, position: vec(999, 999, 999), ammo: -1 })).toBe(true)
    expect(room.input('a', dash)).toBe(false)
    expect(room.shop('a', { id: 1, command: { type: 'replace', items: 'blink' } })).toBe(false)
    expect(room.shop('a', { id: 1, command: { type: 'buy', item: 'missing' } })).toBe(true)
    expect(room.shop('a', { id: 1, command: { type: 'buy', item: 'blink' } })).toBe(false)
    expect(room.snapshots().get('a')?.ack).toBe(0)
    room.step()
    const snapshot = room.snapshots().get('a')!
    expect(snapshot.ack).toBe(1)
    expect(snapshot.self.movement.stamina).toBe(2)
    expect(snapshot.self.movement.position.z).toBeCloseTo(8.75, 1)
    expect(snapshot.self.ammo).toBe(24)
    expect(snapshot.self.loadout.equipment).toEqual([])
    expect(snapshot.shop[0].result.ok).toBe(false)
    for (let i = 0; i < 60; i++) room.step()
    expect(room.snapshots().get('a')?.self.movement.stamina).toBe(2)
  })

  it('applies equipment, confirms damage to both sides, awards kills and respawns with gear', () => {
    const room = scrim()
    const input = controls()
    input.combat.fire = true
    expect(room.shop('b', { id: 1, command: { type: 'replace', items: ['reinforced-armor', 'reactive-shield'] } })).toBe(true)
    for (let i = 1; i <= 390; i++) {
      room.input('a', encodeInput(i, 0, input, true))
      room.step()
    }
    const shot = room.snapshots()
    const attacker = shot.get('a')!
    const defender = shot.get('b')!
    expect(defender.self.vitals.max).toBe(365)
    expect(defender.events.some(event => event.owner === 'b' && event.event.type === 'shield')).toBe(true)
    expect(defender.events.some(event => event.owner === 'b' && event.event.type === 'hurt')).toBe(true)
    expect(defender.events.some(event => event.event.type === 'hit')).toBe(false)
    expect(attacker.events.some(event => event.event.type === 'hit' && event.event.killed)).toBe(true)
    expect(attacker.self.kills).toBe(1)
    expect(defender.self.deaths).toBe(1)
    for (let i = 0; i < 180; i++) room.step()
    const respawn = room.snapshots().get('b')!
    expect(respawn.self.vitals.value).toBe(365)
    expect(respawn.self.loadout.equipment).toEqual(['reinforced-armor', 'reactive-shield'])
    expect(respawn.self.revision).toBe(1)
  })

  it('rewinds only the recent target pose for validated hits', () => {
    function shot(viewTick: number, movementTicks: number) {
      const room = scrim()
      const idle = controls(1)
      for (let i = 1; i <= 9; i++) {
        room.input('b', encodeInput(i, 0, idle, true))
        room.step()
      }
      const strafe = controls(1)
      strafe.movement.wish = vec(1)
      strafe.movement.dash = true
      for (let i = 1; i <= movementTicks; i++) {
        room.input('b', encodeInput(9 + i, 0, strafe, true))
        room.step()
        strafe.movement.dash = false
      }
      const shooter = controls()
      shooter.combat.fire = true
      room.input('a', encodeInput(1, viewTick, shooter, true))
      room.step()
      return room.snapshots().get('b')!.self.vitals.value
    }
    expect(shot(0, 5)).toBe(300)
    expect(shot(9, 5)).toBeLessThan(300)
    expect(shot(1, MAX_REWIND_TICKS + 5)).toBe(300)
  })

  it('activates a facing parry before resolving the other player’s melee on the same tick', () => {
    const room = scrim()
    const a = controls()
    const b = controls(1)
    a.movement.wish = vec(0, 0, -1)
    b.movement.wish = vec(0, 0, 1)
    for (let i = 1; i <= 74; i++) {
      room.input('a', encodeInput(i, 0, a, true))
      room.input('b', encodeInput(i, 0, b, true))
      room.step()
    }
    a.movement.wish = b.movement.wish = vec()
    for (let i = 75; i <= 84; i++) {
      room.input('a', encodeInput(i, 0, a, true))
      room.input('b', encodeInput(i, 0, b, true))
      room.step()
    }
    a.combat.meleePressed = true
    b.combat.parry = true
    room.input('a', encodeInput(85, 0, a, true))
    room.input('b', encodeInput(85, 0, b, true))
    room.step()
    const state = room.snapshots()
    expect(state.get('b')!.self.vitals.value).toBe(300)
    expect(state.get('b')!.events).toContainEqual(expect.objectContaining({
      owner: 'b', event: expect.objectContaining({ type: 'parried' }),
    }))
    expect(state.get('a')!.self.vitals.statuses).toContainEqual(expect.objectContaining({ kind: 'stun' }))
  })

  it('restores a server snapshot and replays movement abilities without spending charges twice', () => {
    const room = scrim()
    room.leave('b')
    room.shop('a', { id: 1, command: { type: 'replace', items: ['extra-stamina', 'blink', 'meteor-drive'] } })
    room.step()
    const base = room.snapshots().get('a')!.self
    const { spawn, yaw } = scrimSeats[0]
    const prediction = new CombatArena(createStage(playground), spawn, [], sandboxItems, undefined, true, undefined,
      { id: 'a', spawnYaw: yaw, spawnPitch: SCRIM_SPAWN_PITCH })
    try {
      prediction.restore(structuredClone(base))
      for (let i = 1; i <= 25; i++) {
        const input = controls()
        input.movement.wish = vec(0, 0, -1)
        input.movement.jump = i === 1
        input.combat.abilities = i === 3 ? [0] : i === 8 ? [1] : []
        room.input('a', encodeInput(i, 0, input, true))
        room.step()
        prediction.step(input)
      }
      const actual = room.snapshots().get('a')!.self
      const local = prediction.snapshot()
      expect(local).toEqual(actual)
      expect(local.revision).toBe(1)
      expect(prediction.effects.cooldown('blink')).toBeGreaterThan(7)
      expect(prediction.effects.cooldown('meteor-drive')).toBeGreaterThan(17)
    } finally {
      prediction.dispose()
    }
  })
})

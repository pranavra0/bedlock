import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { districtPoint, neutralShops, vesperSeats, vesperTraversal } from '../../packages/content/maps/vesper'
import { facingOf } from '../../packages/shared/combat/aim'
import type { ArenaInput } from '../../packages/shared/combat/arena'
import { ticks } from '../../packages/shared/combat/rules'
import type { LoadoutCommand } from '../../packages/shared/items/loadout'
import { matchRules, PATRON_HEALTH } from '../../packages/shared/match/protocol'
import { flat, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { encodeInput } from '../../packages/shared/scrim/protocol'
import { RelayMatch } from './match'

beforeAll(async () => { await RAPIER.init() })

const sessions: RelayMatch[] = []
afterEach(() => { for (const session of sessions.splice(0)) session.dispose() })

class TestMatch extends RelayMatch {
  private sequence = 0
  private transaction = 0
  arena(seat: number) { return this.operators.get('seat-' + seat)!.arena }
  state(seat = 0) { return this.snapshots().get('seat-' + seat)! }
  position(seat: number, point: Vec3) { this.arena(seat).movement.reset(point) }
  steps(count: number) { for (let tick = 0; tick < count; tick++) this.step() }

  send(seat: number, input: Partial<ArenaInput['combat']> = {}, wish = vec(), yaw = 0, pitch = 0) {
    const command: ArenaInput = {
      aim: { yaw, pitch, shoulder: 1, ads: true },
      movement: { wish, facing: facingOf(yaw), jump: false, dash: false, crouch: false },
      combat: { fire: false, reload: false, melee: false, meleePressed: false, parry: false, abilities: [], ...input },
    }
    expect(this.input('seat-' + seat, encodeInput(++this.sequence, 0, command, true))).toBe(true)
    this.step()
  }

  purchase(seat: number, command: LoadoutCommand) {
    expect(this.shop('seat-' + seat, { id: ++this.transaction, command })).toBe(true)
    this.step()
    return this.state(seat).shop[0].result
  }

  walk(seat: number, point: Vec3, budget = 720) {
    const m = this.arena(seat).movement
    for (let tick = 0; tick < budget; tick++) {
      const delta = flat(minus(point, m.position))
      if (length(delta) < 0.5 && Math.abs(point.y - m.position.y) < 0.9) return
      this.send(seat, {}, unit(delta), Math.atan2(-delta.x, -delta.z))
    }
    throw new Error('Could not reach ' + JSON.stringify(point) + ' from ' + JSON.stringify(m.position))
  }

  aimedShot(shooter: number, target: Vec3) {
    const { movement, aimRig, recoil } = this.arena(shooter)
    let delta = minus(target, movement.position)
    let yaw = Math.atan2(-delta.x, -delta.z)
    let pitch = 0
    for (let i = 0; i < 6; i++) {
      const { origin } = aimRig.pose(movement, movement.position, { yaw, pitch, ads: true, shoulder: 1 }, recoil)
      delta = minus(target, origin)
      yaw = Math.atan2(-delta.x, -delta.z)
      pitch = Math.atan2(delta.y, length(flat(delta))) - recoil
    }
    this.send(shooter, { fire: true }, vec(), yaw, pitch)
  }

  shoot(shooter: number, victim: Vec3, duration: number) {
    const delta = minus(victim, this.arena(shooter).movement.position)
    const yaw = Math.atan2(-delta.x, -delta.z)
    for (let tick = 0; tick < duration; tick++) this.send(shooter, { fire: true }, vec(), yaw, -0.018)
  }
}

function match(overrides: Partial<typeof matchRules> = {}, start = true) {
  const room = new TestMatch({ ...matchRules, countdown: 0.1, ...overrides })
  sessions.push(room)
  for (const seat of vesperSeats.keys()) {
    expect(room.join('seat-' + seat)).toBe(true)
    if (start) room.ready('seat-' + seat, true)
  }
  if (start) room.steps(ticks(0.1))
  return room
}

describe('Vesper Relay rules', () => {
  it('requires a full ready lobby, cancels countdown on a dropout and assigns its seat to a replacement', () => {
    const room = match({}, false)
    for (let seat = 0; seat < 7; seat++) room.ready('seat-' + seat, true)
    expect(room.join('ninth')).toBe(false)
    room.steps(60)
    expect(room.state().match?.status).toBe('lobby')
    room.ready('seat-7', true)
    expect(room.status).toBe('countdown')
    room.leave('seat-3')
    expect(room.state().match?.seats.every(player => !player.ready)).toBe(true)
    expect(room.join('replacement')).toBe(true)
    expect(room.state().match?.seats.find(player => player.id === 'replacement')?.seat).toBe(3)
  })

  it('validates shops and heals at the proper stations and accounts for Souls, Essence, and Relics', () => {
    const room = match()
    const buy = { type: 'buy', item: 'reinforced-armor' } as const
    expect(room.purchase(0, buy).ok).toBe(false)
    room.position(0, vesperSeats[0].shop)
    expect(room.purchase(0, { type: 'replace', items: ['reinforced-armor'] }).ok).toBe(false)
    expect(room.purchase(0, buy).ok).toBe(true)
    expect(room.state().self.loadout.wallet.souls).toBe(20)
    expect(room.state().self.vitals.max).toBe(365)
    room.position(0, vesperSeats[1].shop)
    expect(room.purchase(0, { type: 'sell', item: buy.item }).ok).toBe(false)
    room.position(0, { ...neutralShops[0], y: 0.018 })
    expect(room.purchase(0, { type: 'sell', item: buy.item }).ok).toBe(false)
    room.position(0, vesperSeats[0].heal)
    room.arena(0).environmentDamage('test', 85)
    room.steps(ticks(3.9))
    expect(room.state().self.vitals.value).toBe(280)
    room.steps(ticks(1.5))
    expect(room.state().self.vitals.value).toBeGreaterThan(325)
    room.steps(ticks(235))
    const relics = room.state().match!.pickups.filter(pickup => pickup.currency === 'relics')
    expect(relics).toHaveLength(2)
    const essence = room.state().match!.pickups.find(pickup => pickup.id === 'essence-0')!
    const souls = room.state().match!.pickups.find(pickup => pickup.id === 'soul-0')!
    room.position(0, essence.position)
    room.steps(2)
    expect(room.state().self.loadout.wallet.essence).toBe(1)
    room.position(0, souls.position)
    const before = room.state().self.loadout.wallet.souls
    room.steps(2)
    expect(room.state().self.loadout.wallet.souls - before).toBe(20)
    room.position(0, neutralShops[0])
    expect(room.purchase(0, { type: 'buy', item: 'capacitor-armor' }).ok).toBe(true)
    expect(room.state().self.loadout.wallet.essence).toBe(0)
    expect(room.state().self.loadout.equipment).toEqual(['capacitor-armor'])
    for (const relic of relics) {
      room.position(0, relic.position)
      room.steps(2)
    }
    expect(room.state().self.loadout.wallet.relics).toBe(2)
    room.arena(0).environmentDamage('test', 1000)
    const dead = room.state()
    expect(dead.self.loadout.wallet.relics).toBe(0)
    expect(dead.match!.pickups.find(pickup => pickup.id.startsWith('drop-'))?.amount).toBe(2)
    expect(dead.match!.seats[0].status).toBe('respawning')
    room.steps(ticks(8))
    expect(room.state().self.loadout.equipment).toEqual(['capacitor-armor'])
    expect(room.state().self.vitals.value).toBe(395)
  }, 15000)

  it('resolves Patron health, repair, bounties and pending respawn cancellation through combat', () => {
    const room = match({ protection: 3, respawn: 8 })
    const from = districtPoint(1, -1.35, 0.018, 62.8)
    room.position(0, from)
    room.position(1, vesperSeats[1].heal)
    room.shoot(0, vesperSeats[1].patron, 100)
    expect(room.state(1).match!.seats[1].patron).toBe(PATRON_HEALTH)
    room.steps(ticks(2))
    room.send(0, { reload: true })
    room.steps(120)
    room.shoot(0, vesperSeats[1].patron, 125)
    const injured = room.state(1).match!.seats[1].patron
    expect(injured).toBeLessThan(800)
    expect(injured).toBeGreaterThan(0)
    room.position(0, vesperSeats[0].spawn)
    room.arena(1).loadout.wallet.souls = 250
    room.position(1, vesperSeats[1].shop)
    expect(room.purchase(1, { type: 'buy', item: 'repair-kit' }).ok).toBe(true)
    room.position(1, districtPoint(1, 0, 0.018, 65.8))
    room.send(1, { abilities: [0] })
    expect(room.state(1).match!.seats[1].patron).toBe(injured)
    room.steps(ticks(8))
    room.send(1, { abilities: [0] })
    expect(room.state(1).match!.seats[1].patron).toBeGreaterThan(injured)
    room.position(1, vesperSeats[1].heal)
    room.position(0, from)
    room.shoot(0, vesperSeats[1].patron, 1300)
    let state = room.state()
    expect(state.match!.seats[1].patron).toBe(0)
    expect(state.match!.seats[1].status).toBe('alive')
    expect(state.self.kills).toBe(0)
    expect(state.self.loadout.wallet.souls).toBeGreaterThanOrEqual(270)
    room.position(1, vesperSeats[1].shop)
    expect(room.purchase(1, { type: 'sell', item: 'repair-kit' }).ok).toBe(false)
    room.position(1, neutralShops[1])
    expect(room.purchase(1, { type: 'sell', item: 'repair-kit' }).ok).toBe(true)
    room.arena(1).environmentDamage('test', 1000)
    room.steps(ticks(8))
    expect(room.state(1).match!.seats[1].status).toBe('eliminated')
    expect(room.state(1).self.vitals.respawnAt).toBe(0)

    room.position(0, districtPoint(2, -1.35, 0.018, 62.8))
    room.position(2, vesperSeats[2].heal)
    room.shoot(0, vesperSeats[2].patron, 1030)
    const patron = room.state(2).match!.seats[2].patron
    expect(patron).toBeGreaterThan(0)
    expect(patron).toBeLessThan(230)
    room.arena(2).environmentDamage('test', 1000)
    room.shoot(0, vesperSeats[2].patron, 400)
    state = room.state(2)
    expect(state.match!.seats[2].status).toBe('eliminated')
    expect(state.self.vitals.respawnAt).toBe(0)
  }, 10000)

  it('awards a reduced repeat-kill bounty while keeping the eight-second respawn', () => {
    const room = match()
    const kill = () => {
      room.position(0, vec(0, 0.018, 50.5))
      room.position(1, vec(0, 0.018, 43.5))
      const before = room.state().self.loadout.wallet.souls
      for (let i = 0; i < 345 && room.arena(1).player.value > 0; i++) room.send(0, { fire: true }, vec(), 0.081, -0.078)
      expect(room.state(1).match!.seats[1].status).toBe('respawning')
      expect(room.state(1).self.vitals.respawnAt - room.tick).toBe(ticks(8))
      return room.state().self.loadout.wallet.souls - before
    }
    expect(kill()).toBeGreaterThanOrEqual(60)
    room.steps(ticks(8))
    expect(kill()).toBeLessThan(40)
  })

  it('launches and grinds using the same predicted movement rules on the actual city colliders', () => {
    const room = match()
    const pad = vesperTraversal.pads[1]
    room.position(0, pad.position)
    room.steps(12)
    expect(room.state().self.movement.mode).toBe('Launch')
    expect(room.state().self.movement.position.y).toBeGreaterThan(1)
    const rail = vesperTraversal.rails[0]
    room.position(0, rail.from)
    const wish = unit(flat(minus(rail.to, rail.from)))
    for (let i = 1; i <= 40; i++) {
      expect(room.input('seat-0', encodeInput(i, 0, {
        aim: room.arena(0).aimInput,
        combat: { fire: false, reload: false, melee: false, meleePressed: false, parry: false, abilities: [] },
        movement: { wish, facing: wish, crouch: true, dash: false, jump: false },
      }, true))).toBe(true)
      room.step()
    }
    const result = room.state().self.movement
    expect(length(flat(minus(result.position, rail.to)))).toBeLessThan(2.7)
    expect(result.position.y).toBeGreaterThan(4.4)
  })

  it('lets an operator take the outer streets through seven bases and win entirely by destroying Patrons and defeating their owners', () => {
    const room = match({ protection: 0 })
    room.walk(0, districtPoint(0, 0, 0, 64))
    for (let target = 1; target < vesperSeats.length; target++) {
      room.walk(0, districtPoint(target, 0, 0, 64), 740)
      let state = room.state(target)
      expect(state.match!.seats[target].patron).toBe(900)
      const objective = { ...vesperSeats[target].patron, y: 2.65 }
      for (let shot = 0; shot < 1450 && room.arena(0).kills === target - 1; shot++) {
        room.aimedShot(0, objective)
        if (shot % 30 !== 0) continue
        state = room.state(target)
        if (state.match!.seats[target].patron === 0) break
      }
      expect(state.match!.seats[target].patron).toBe(0)
      expect(state.match!.seats[target].status).toBe('alive')
      const victim = { ...vesperSeats[target].spawn, y: 1.17 }
      for (let shot = 0; shot < 450 && room.arena(target).player.value > 0; shot++) room.aimedShot(0, victim)
      expect(room.state(target).match!.seats[target].status).toBe('eliminated')
    }
    const result = room.state()
    expect(result.match!.status).toBe('finished')
    expect(result.match!.winner).toBe(0)
    expect(result.match!.result).toBe('survival')
    expect(result.self.kills).toBe(7)
    expect(result.match!.elapsed).toBeLessThan(240)
  }, 20000)

  it('connects the base flank to a neutral exchange by the lower service route', () => {
    const room = match()
    room.walk(0, districtPoint(0, -9.5, 0, 62))
    room.walk(0, districtPoint(0, -10.6, 0, 56.1))
    room.walk(0, districtPoint(0, -11, -4, 50))
    room.walk(0, districtPoint(0, -8.8, -4, 40))
    room.walk(0, districtPoint(0, -8.6, -4, 34.8))
    room.walk(0, neutralShops[0])
    expect(room.state().match!.shop).toBe('neutral')
    expect(room.state().self.movement.position.y).toBeLessThan(-3)
  })

  it('connects the central concourse to the filtration roof using the intake ramp', () => {
    const room = match()
    room.walk(0, districtPoint(0, 0, 0, 17.2))
    room.walk(0, districtPoint(0, 10, 0, 17.2))
    room.walk(0, districtPoint(0, 10, 0, 21.9))
    room.walk(0, districtPoint(0, 10, 4.6, 35.7))
    expect(room.state().self.movement.position.y).toBeGreaterThan(4.5)
  })

  it('uses health and shield at the hard limit and resets economy, contenders and objectives for a rematch', () => {
    const room = match({ awakening: 0.2, collapse: 0.4, suddenDeath: 0.6, hardLimit: 1.1, relicStart: 0.4 })
    room.arena(4).player.addShield('test', 50, room.tick + ticks(5))
    room.steps(ticks(1.15))
    const ended = room.state()
    expect(ended.match!.status).toBe('finished')
    expect(ended.match!.winner).toBe(4)
    expect(ended.match!.result).toBe('limit')
    expect(ended.match!.phase).toBe('Sudden death')
    expect(ended.match!.seats.every(player => player.patron === 0)).toBe(true)
    room.leave('seat-7')
    for (let seat = 0; seat < 7; seat++) room.ready('seat-' + seat, true)
    expect(room.state().match!.status).toBe('lobby')
    expect(room.state().match!.round).toBe(2)
    expect(room.state().match!.radius).toBeNull()
    expect(room.state().self.loadout.wallet.souls).toBe(120)
    expect(room.join('new-seat')).toBe(true)
    expect(room.state().match!.seats.every(player => player.patron === PATRON_HEALTH)).toBe(true)
  })
})

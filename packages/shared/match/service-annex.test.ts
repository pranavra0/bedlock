import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { serviceAnnex } from '../../content/match/service-annex'
import { defaultInfiltrationMap, rules } from '../../content/match/spies'
import { disposeCombatWorld } from '../combat/world'
import { vec } from '../movement/math'
import { createMotor, resetMovement } from '../movement/motor'
import { createStage, hasClearPath } from '../physics/stage'
import { clearWalk } from './navigation'
import { idle, Infiltration, move, operative } from './spies'

beforeAll(async () => { await RAPIER.init() })

it('keeps the patrol links walkable and screens the bank from both entrance lanes', () => {
  const game = new Infiltration()
  try {
    expect(defaultInfiltrationMap).toBe(serviceAnnex)
    for (const node of serviceAnnex.routes) {
      for (const edge of node.edges.filter(edge => edge.move === 'run')) {
        const to = serviceAnnex.routes[edge.to].position
        expect(clearWalk(game, node.position, to), JSON.stringify({ from: node.position, to })).toBe(true)
      }
    }
    for (const x of [-16.5, 16.4]) {
      expect(hasClearPath(game.world.terrain, vec(x, 1.5, 8), serviceAnnex.drop)).toBe(false)
      expect(hasClearPath(game.world.terrain, vec(x, 1.5, 8), vec(x, 1.5, 13))).toBe(true)
    }
  } finally { disposeCombatWorld(game.world) }
})

it('reaches the upper floor from both ramps and the spy climb', () => {
  const terrain = createStage(serviceAnnex.solids)
  try {
    const motor = createMotor(terrain, vec())
    const approaches = [
      { from: vec(-10.15, .03, -15.4), yaw: Math.PI, spy: false, jump: false, ticks: 230 },
      { from: vec(9.75, .03, 9.4), yaw: 0, spy: false, jump: false, ticks: 230 },
      { from: vec(-8.15, .03, 3.3), yaw: 0, spy: true, jump: true, ticks: 165 },
    ]
    for (const { from, yaw, spy, jump, ticks } of approaches) {
      resetMovement(motor, from)
      for (let i = 0; i < ticks; i++) move(motor, { ...idle, yaw, z: 1, jump }, spy, false, serviceAnnex)
      for (let i = 0; i < 45; i++) move(motor, idle, spy, false, serviceAnnex)
      expect(motor.position.y).toBeCloseTo(serviceAnnex.stations[4].y, 1)
      expect(serviceAnnex.roomName(motor.position)).toBe('Upper Control')
      expect(motor.grounded).toBe(true)
    }
  } finally { terrain.free() }
})

it('lets a crouching spy enter and clear the cable chase while the merc capsule is excluded', () => {
  const game = new Infiltration()
  try {
    game.join('runner', true)
    game.join('partner', true)
    game.join('guard', false)
    game.join('lookout', false)
    const runner = game.world.entities.get('runner', operative)!
    const guard = game.world.entities.get('guard', operative)!
    const mouth = vec(20, .03, 9)
    resetMovement(runner.motor, mouth)
    resetMovement(guard.motor, mouth)
    for (let i = 1; i <= 330; i++) {
      game.input('runner', runner.life, { ...idle, seq: i, z: 1, crouch: true, use: i > 300 })
      if (i <= 110) game.input('guard', guard.life, { ...idle, seq: i, z: 1, crouch: true })
      game.step()
      if (i === 300) {
        expect(guard.motor.position.z).toBeGreaterThan(7.7)
        expect(runner.motor.position.z).toBeGreaterThan(-.35)
        expect(runner.motor.position.z).toBeLessThan(.65)
        expect(game.snapshot('runner').openDoors).not.toContain('cable-grille')
      }
    }
    expect(game.snapshot('runner').openDoors).toContain('cable-grille')
    for (let i = 331; i <= 650; i++) {
      game.input('runner', runner.life, { ...idle, seq: i, z: 1, crouch: true })
      game.step()
    }
    expect(runner.motor.position.z).toBeLessThan(-9.4)
  } finally { disposeCombatWorld(game.world) }
})

it('plays both legs on the Annex with bot backfill, recovery, banking and a role swap', () => {
  const game = new Infiltration()
  try {
    game.join('host', true)
    game.join('guest', false)
    expect(game.snapshot('guest').seats.filter(seat => seat.bot)).toHaveLength(2)
    game.leave('guest')
    expect(game.snapshot('host').seats.filter(seat => seat.bot)).toHaveLength(3)
    game.leave('host')
    for (let i = 0; i < 150 * 60 && !game.matchWinner; i++) game.step()
    expect(game.round).toBe(2)
    expect(game.legs.map(leg => leg.count)).toEqual([rules.required, rules.required])
    expect(game.matchWinner).toBeTruthy()
  } finally { disposeCombatWorld(game.world) }
})

it('reports only noisy rack copies and keeps the shutter open after security returns', () => {
  const game = new Infiltration()
  try {
    for (const id of ['a', 'b', 'c', 'd']) game.join(id)
    const place = (id: string, point: typeof serviceAnnex.drop) =>
      resetMovement(game.world.entities.get(id, operative)!.motor, vec(point.x, .02, point.z))
    const use = (id: string, walk = false) => {
      const actor = game.world.entities.get(id, operative)!
      game.input(id, actor.life, { ...idle, seq: actor.cmd.seq + 1, use: true, walk })
    }
    place('a', serviceAnnex.stations[0])
    place('b', serviceAnnex.stations[1])
    for (let i = 0; i < rules.silentRecover * 60; i++) {
      use('a')
      use('b', true)
      game.step()
      if (i === rules.recover * 60 - 1) {
        expect(game.snapshot('a').carrying).toBe(true)
        expect(game.snapshot('b').carrying).toBe(false)
      }
    }
    expect(game.snapshot('b').carrying).toBe(true)
    expect(game.snapshot('c').breaches).toEqual([0])
    expect(game.snapshot('a').players.find(p => p.id === 'b')?.courier).toBe(true)
    place('a', vec(2.9, 0, -.96))
    use('a')
    game.step()
    expect(game.snapshot('c').outage).toBe(rules.outage * 60)
    for (let i = 0; i < rules.outage * 60; i++) game.step()
    expect(game.snapshot('c')).toMatchObject({ outage: 0, relayCooldown: rules.relayCooldown * 60, breaches: [] })
    expect(game.opened[0]).toBe(true)
  } finally { disposeCombatWorld(game.world) }
})

it('lets spies crawl through both sorting belts while a standing patrol must go around', () => {
  const terrain = createStage(serviceAnnex.solids)
  try {
    const motor = createMotor(terrain, vec())
    for (const side of [-1, 1]) {
      for (const spy of [true, false]) {
        resetMovement(motor, vec(side * 24.2, .02, 16))
        const command = { ...idle, yaw: side * Math.PI / 2, z: 1, crouch: true }
        for (let i = 0; i < 180; i++) move(motor, command, spy, false, serviceAnnex)
        expect(serviceAnnex.roomName(motor.position) === 'Dispatch').toBe(spy)
      }
    }
  } finally { terrain.free() }
})

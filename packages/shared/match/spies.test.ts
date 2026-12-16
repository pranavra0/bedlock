import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { gear, readLoadout } from '../../content/match/infiltration-gear'
import { cameras, drop, pelagic, rules, stations } from '../../content/match/spies'
import { disposeCombatWorld } from '../combat/world'
import { resetMovement } from '../movement/motor'
import { vec } from '../movement/math'
import { idle, Infiltration, operative } from './spies'

beforeAll(async () => { await RAPIER.init() })

function room() {
  const game = new Infiltration('Normal', pelagic)
  for (const id of ['a', 'b', 'c', 'd']) game.join(id)
  const player = (id: string) => game.world.entities.get(id, operative)!
  const moveTo = (id: string, x: number, y: number, z: number) => resetMovement(player(id).motor, vec(x, y + .02, z))
  function input(id: string, command: Partial<typeof idle>) {
    const a = player(id)
    game.input(id, a.life, { ...idle, seq: a.cmd.seq + 1, ...command })
  }
  function hold(id: string, command: Partial<typeof idle>, ticks: number) {
    for (let i = 0; i < ticks; i++) { input(id, command); game.step() }
  }
  return { game, player, moveTo, input, hold }
}

it('banks distinct disks, swaps roles and scores both legs', () => {
  const { game, player, moveTo, hold } = room()
  try {
    for (const site of [stations[0], stations[2], stations[3]]) {
      moveTo('a', site.x, site.y, site.z)
      hold('a', { use: true }, rules.recover * 60 - 1)
      expect(game.snapshot('a').carrying).toBe(false)
      hold('a', { use: true }, 1)
      expect(game.snapshot('a').carrying).toBe(true)
      moveTo('a', drop.x, 0, drop.z)
      game.step()
      expect(game.snapshot('a').carrying).toBe(false)
    }
    expect(game.snapshot('c').secured).toBe(rules.required)
    expect(game.winner).toBe('Spies')
    while (game.pause) game.step()
    expect(player('a').spy).toBe(false)
    game.remaining = 1
    game.step()
    expect(game.matchWinner).toBe('Team 1')
  } finally { disposeCombatWorld(game.world) }
})

it('stuns guards, allows a rear takedown and resets the next life', () => {
  const { game, player, moveTo, input } = room()
  try {
    moveTo('a', -1, 0, 13)
    moveTo('c', -1, 0, 11.65)
    input('c', {})
    input('a', { fire: true })
    game.step()
    expect(game.snapshot('c').stun).toBe(rules.stun * 60)
    input('a', { use: true })
    game.step()
    expect(game.snapshot('c').respawn).toBe(rules.respawn * 60)
    const life = player('c').life
    for (let i = 0; i < rules.respawn * 60; i++) game.step()
    expect(player('c').life).toBe(life + 1)
  } finally { disposeCombatWorld(game.world) }
})

it('keeps a target in deep shadow out of frames until swept with a flashlight', () => {
  const { game, moveTo, input } = room()
  try {
    moveTo('c', -4.2, 0, 12.5)
    moveTo('a', 3.5, 0, 12.5)
    const visible = () => game.snapshot('c').players.some((p) => p.id === 'a')
    expect(visible()).toBe(false)
    expect(game.snapshot('a').inLight).toBe(false)
    input('c', { yaw: -Math.PI / 2, light: true })
    game.step()
    expect(visible()).toBe(true)
    expect(game.snapshot('a').inLight).toBe(true)
    moveTo('a', 1, 0, 5.5)
    input('c', { fire: true, light: true, yaw: -.69 })
    game.step()
    expect(visible()).toBe(false)
    expect(game.snapshot('a').players.find((p) => p.id === 'a')!.health).toBe(rules.health)
  } finally { disposeCombatWorld(game.world) }
})

it.each([true, false])('fills all empty seats and supports replacing a bot without resetting play (spy=%s)', (spy) => {
  const game = new Infiltration('Hard')
  try {
    game.join('host', spy)
    const start = game.snapshot('host')
    expect(start.seats.filter((s) => s.bot)).toHaveLength(3)
    expect(start.seats.filter((s) => s.spy)).toHaveLength(2)
    expect(start.players.find((p) => p.id === 'host')?.spy).toBe(spy)
    game.step()
    game.join('friend', !spy)
    expect(game.snapshot('friend').players.find((p) => p.id === 'friend')?.spy).toBe(!spy)
    game.leave('friend')
    const end = game.snapshot('host')
    expect(end.remaining).toBe(start.remaining - 1)
    expect(end.life).toBe(start.life)
    expect(end.seats.filter((s) => s.bot)).toHaveLength(3)
  } finally { disposeCombatWorld(game.world) }
})

it('tests chaff disruption against a guard watching a security feed', () => {
  const { game, player, moveTo, input, hold } = room()
  try {
    moveTo('a', cameras[0].point.x, 0, -9.55)
    input('c', { gadget: 4 })
    game.step()
    expect(game.snapshot('c').view?.point).toEqual(cameras[0].point)
    input('a', { gadget: 3, pitch: 1.1 })
    game.step()
    expect(game.snapshot('a').charges[2]).toBe(gear.chaff.charges - 1)
    hold('a', {}, 55)
    expect(game.snapshot('c').view).toBeUndefined()
    expect(player('c').cam).toBe('')
  } finally { disposeCombatWorld(game.world) }
})

it('validates unique, role-eligible gear and retains four slots on invalid input', () => {
  const kit = readLoadout({ spy: ['mine', 'pulse', 'pulse', 'tag'], merc: ['camera', 'pack'], weapon: '__proto__' })
  expect(kit.spy).toEqual(['pulse', 'tag', 'smoke', 'flash'])
  expect(kit.merc).toEqual(['pack', 'finder', 'frag', 'flare'])
  expect(kit.weapon).toBe('rifle')
})

it('lets a crouched spy clear the service grille while the merc must go around', () => {
  const { game, moveTo, hold, player } = room()
  try {
    moveTo('a', 19.9, 0, 7.15)
    hold('a', { crouch: true, use: true }, 20)
    expect(game.snapshot('a').opened[1]).toBe(true)
    expect(game.snapshot('a').openDoors).toContain('service-grille')
    moveTo('c', 19.9, 0, 11.7)
    hold('c', { z: 1 }, 150)
    expect(player('c').motor.position.z).toBeGreaterThan(11)
    hold('a', { crouch: true, z: 1 }, 160)
    expect(player('a').motor.position.z).toBeLessThan(4)
  } finally { disposeCombatWorld(game.world) }
})

it('supports the north ramp and the spy climb onto the bridge', () => {
  const { game, moveTo, hold, player } = room()
  try {
    moveTo('c', 4.2, 0, -17)
    hold('c', { z: 1, yaw: Math.PI }, 224)
    expect(player('c').motor.position.y).toBeCloseTo(3.2, 1)
    moveTo('a', -5, 0, 6.55)
    hold('a', { z: 1, jump: true }, 120)
    expect(player('a').motor.position.y).toBeGreaterThan(3.15)
    expect(player('a').motor.position.z).toBeLessThan(3)
  } finally { disposeCombatWorld(game.world) }
})

it('shares callouts with allies and leaks a tagged player’s callout to the spies', () => {
  const { game, moveTo, input } = room()
  try {
    game.loadout('a', { spy: ['tag'] })
    moveTo('a', -2.5, 0, 12.5)
    moveTo('c', -2.5, 0, 10.2)
    input('a', { gadget: 1 })
    game.step()
    input('c', { signal: true })
    game.step()
    expect(game.snapshot('d').callouts).toEqual([{ room: 'Admissions', intercepted: false }])
    expect(game.snapshot('b').callouts).toEqual([{ room: 'Admissions', intercepted: true }])
    expect(game.radioState('c', true)).toMatchObject({ spy: false, tagged: true, jammed: false })
    game.remaining = 1
    game.step()
    expect(game.radioState('c', true)).toBeUndefined()
    while (game.pause) game.step()
    expect(game.radioState('c', true)).toMatchObject({ spy: true, tagged: false })
  } finally { disposeCombatWorld(game.world) }
})

it('uses a supplied map for spawns, bank and room callouts with bot fill', () => {
  const spawn = vec(-6, .03, 13)
  const game = new Infiltration('Normal', {
    ...pelagic,
    id: 'test-annex',
    entries: [spawn, ...pelagic.entries.slice(1)],
    drop: vec(-4, 1, 11),
    roomName: () => 'Annex',
  })
  try {
    game.join('runner', true)
    game.join('friend', true)
    const runner = game.world.entities.get('runner', operative)!
    expect(runner.motor.position).toEqual(spawn)
    expect(game.snapshot('friend').seats.filter(seat => seat.bot)).toHaveLength(2)
    expect(game.radioState(game.snapshot('friend').seats.find(seat => seat.bot)!.id, true)).toBeUndefined()
    game.input('runner', runner.life, { ...idle, signal: true, seq: 1 })
    game.step()
    expect(game.snapshot('friend').callouts).toEqual([{ room: 'Annex', intercepted: false }])
    const rack = pelagic.stations[0]
    resetMovement(runner.motor, vec(rack.x, rack.y + .02, rack.z))
    for (let i = 0; i < rules.recover * 60; i++) {
      game.input('runner', runner.life, { ...idle, use: true, seq: i + 2 })
      game.step()
    }
    expect(game.snapshot('runner').carrying).toBe(true)
    resetMovement(runner.motor, vec(game.map.drop.x, .02, game.map.drop.z))
    game.step()
    expect(game.snapshot('runner').secured).toBe(1)
  } finally { disposeCombatWorld(game.world) }
})

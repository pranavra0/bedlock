import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { rules, sites } from '../../content/match/spies'
import { disposeCombatWorld } from '../combat/world'
import { resetMovement } from '../movement/motor'
import { vec } from '../movement/math'
import { idle, Infiltration, operative } from './spies'

beforeAll(async () => {
  await RAPIER.init()
})
function room() {
  const game = new Infiltration()
  for (const id of ['a', 'b', 'c', 'd']) game.join(id)
  function player(id: string) {
    return game.world.entities.get(id, operative)!
  }
  function input(id: string, command: Partial<typeof idle>) {
    const a = player(id)
    game.input(id, a.life, { ...idle, seq: a.cmd.seq + 1, ...command })
  }
  return { game, player, input }
}
it('requires uninterrupted, distinct hacks and reverses sides', () => {
  const { game, player, input } = room()
  try {
    const [a, , c] = sites
    resetMovement(player('a').motor, vec(a.point.x, .02, a.point.z + 1))
    resetMovement(player('b').motor, vec(c.point.x, .02, c.point.z + 1))
    game.step()
    function hack() {
      input('a', { use: true })
      input('b', { use: true })
      game.step()
    }
    for (let i = 0; i < 60; i++) hack()
    expect(game.snapshot('c').progress[0]).toBeCloseTo(.125)
    input('a', {})
    game.step()
    expect(game.snapshot('c').progress[0]).toBe(0)
    for (let i = 0; i < 479; i++) hack()
    expect(game.winner).toBe('')
    hack()
    expect(game.winner).toBe('Spies')
    while (game.pause) game.step()
    expect(player('a').spy).toBe(false)
    expect(game.snapshot('c').progress).toEqual([0, 0, 0])
    game.remaining = 1
    game.step()
    expect(game.winner).toBe('Mercs')
  } finally {
    disposeCombatWorld(game.world)
  }
})
it('stuns, allows a rear takedown, then respawns the victim', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(0, .02, 21))
    resetMovement(player('c').motor, vec(0, .02, 19.6))
    input('c', {})
    input('a', { fire: true })
    game.step()
    expect(game.snapshot('c').stun).toBe(rules.stun * 60)
    input('a', { use: true })
    game.step()
    expect(game.snapshot('c').respawn).toBe(300)
    const life = player('c').life
    for (let i = 0; i < 300; i++) game.step()
    expect(player('c').life).toBe(life + 1)
  } finally {
    disposeCombatWorld(game.world)
  }
})
it('supports the patrol ramp and restricts the flood bypass to crawling spies', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(-28, .03, 21))
    resetMovement(player('d').motor, vec(28, .03, 21))
    resetMovement(player('c').motor, vec(6, .03, 5))
    for (let i = 0; i < 320; i++) {
      for (const id of ['a', 'c', 'd']) input(id, { z: 1, crouch: id !== 'c' })
      game.step()
    }
    expect(player('a').motor.position.z).toBeLessThan(12)
    expect(player('d').motor.position.z).toBeGreaterThan(20)
    expect(player('c').motor.position.y).toBeCloseTo(4, 1)
  } finally {
    disposeCombatWorld(game.world)
  }
})
it('keeps dark targets out of merc frames until illuminated and blocks shots through walls', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(0, .02, 21))
    resetMovement(player('c').motor, vec(-8, .02, 21))
    const aim = { yaw: -Math.PI / 2, light: true }
    const visible = () => game.snapshot('c').players.some((p) => p.id === 'a')
    expect(visible()).toBe(false)
    input('c', aim)
    game.step()
    expect(visible()).toBe(true)
    resetMovement(player('a').motor, vec(-8, .02, 14))
    input('c', { fire: true, light: true })
    game.step()
    expect(visible()).toBe(false)
    expect(game.snapshot('a').players.find((p) => p.id === 'a')!.health).toBe(rules.health)
  } finally {
    disposeCombatWorld(game.world)
  }
})

it.each([true, false])('fills both sides and replaces bots without resetting play (spy=%s)', (spy) => {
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
    expect(end.difficulty).toBe('Hard')
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('routes spies through separate entrances and keeps the second hack when the first completes', () => {
  const game = new Infiltration()
  try {
    game.join('west', false)
    game.join('east', false)
    let crossed = false, hacking = false
    for (let tick = 0; tick < 2200 && !game.winner; tick++) {
      game.step()
      const east = game.world.entities.get('bot-1', operative)!
      if (east.motor.position.x > 26 && east.motor.position.z < 12 && east.cmd.crouch) crossed = true
      const [a, , c] = game.snapshot('west').progress
      if (a === 1 && c > 0 && c < 1) hacking = true
    }
    expect(crossed).toBe(true)
    expect(hacking).toBe(true)
    expect(game.winner).toBe('Spies')
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('merc bots use the visibility filter and react to visible spies with shared weapon damage', () => {
  const game = new Infiltration('Hard')
  try {
    game.join('spy', true)
    game.join('other', true)
    game.join('guard', false)
    const merc = game.world.entities.get('bot-3', operative)!
    const spy = game.world.entities.get('spy', operative)!
    resetMovement(merc.motor, vec(0, .02, 21))
    resetMovement(spy.motor, vec(8, .02, 21))
    expect(game.snapshot('bot-3').players.some((p) => p.id === 'spy')).toBe(false)
    game.step()
    expect(merc.cmd.fire).toBe(false)
    resetMovement(spy.motor, vec(1, .02, 21))
    for (let i = 0; i < 100 && !merc.hit; i++) game.step()
    expect(merc.hit).toBeGreaterThan(0)
    expect(spy.pilot.vitals.value).toBe(rules.health - rules.rifleDamage)
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('sends sprint footsteps as anonymous bearings while the pilot stays concealed', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(-8, .02, 21))
    resetMovement(player('c').motor, vec(0, .02, 21))
    for (let i = 0; i < 26; i++) {
      input('a', { sprint: true, x: -1 })
      game.step()
    }
    const frame = game.snapshot('c')
    expect(frame.players.some((p) => p.id === 'a')).toBe(false)
    expect(frame.audibleSteps).toEqual([{ bearing: Math.PI / 2, tick: expect.any(Number) }])
    input('a', { crouch: true })
    game.step()
    expect(game.snapshot('c').audibleSteps).toEqual([])
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('requires a disk return and opens the admissions door only on a reef blackout', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(0, 4.02, -12))
    game.step()
    for (let i = 0; i < rules.hack * 60; i++) {
      input('a', { use: true })
      game.step()
    }
    expect(game.snapshot('a').carrying).toBe(true)
    expect(game.snapshot('a').progress[1]).toBe(0)
    resetMovement(player('a').motor, vec(0, .02, 17.6))
    game.step()
    expect(game.snapshot('a').progress[1]).toBe(1)
    expect(game.snapshot('a').opened[0]).toBe(false)
    resetMovement(player('b').motor, vec(-21, .02, -5))
    for (let i = 0; i <= rules.hack * 60; i++) {
      input('b', { use: true })
      game.step()
    }
    expect(game.snapshot('a').opened[0]).toBe(true)
    expect(game.winner).toBe('Spies')
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('detects powered optics in the dark until chaff disrupts the observer', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(0, .02, 21))
    resetMovement(player('c').motor, vec(-8, .02, 21))
    const visible = () => game.snapshot('c').players.some((p) => p.id === 'a')
    input('c', { yaw: -Math.PI / 2, vision: 2 })
    game.step()
    expect(visible()).toBe(false)
    input('a', { vision: 1, yaw: Math.PI / 2 })
    game.step()
    expect(visible()).toBe(true)
    input('a', { vision: 1, yaw: Math.PI / 2, gadget: 3 })
    game.step()
    expect(visible()).toBe(false)
    expect(game.snapshot('c').vision).toBe(0)
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('grips the pipe, moves laterally and drops on release', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(-8, .02, -6))
    game.step()
    for (let i = 0; i < 220; i++) {
      input('a', { jump: true, x: -1 })
      game.step()
    }
    expect(player('a').motor.position.y).toBeGreaterThan(1.7)
    expect(player('a').motor.position.x).toBeLessThan(-13)
    for (let i = 0; i < 50; i++) {
      input('a', { crouch: true })
      game.step()
    }
    expect(player('a').motor.grounded).toBe(true)
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('pulls over the kelp tank and crawls through the suspended ceiling to the balcony', () => {
  const { game, player, input } = room()
  try {
    const m = player('a').motor
    resetMovement(m, vec(-6, .02, 7))
    for (let i = 0; i < 590; i++) {
      input('a', { z: 1, jump: i < 95, crouch: i >= 95 })
      game.step()
      if (i === 94) expect(m.position.y).toBeGreaterThan(3.98)
    }
    expect(m.position.z).toBeLessThan(-9)
    expect(m.position.y).toBeCloseTo(4, 1)
  } finally {
    disposeCombatWorld(game.world)
  }
})

it('keeps a stationary spy above a patrol out of its forward view until the guard looks up', () => {
  const { game, player, input } = room()
  try {
    resetMovement(player('a').motor, vec(-10, 1.76, -6))
    resetMovement(player('c').motor, vec(-10, .02, -5.8))
    const seen = () => game.snapshot('c').players.some((p) => p.id === 'a')
    input('a', { jump: true })
    input('c', { light: true })
    game.step()
    expect(seen()).toBe(false)
    input('c', { light: true, pitch: 1.15 })
    game.step()
    expect(seen()).toBe(true)
  } finally {
    disposeCombatWorld(game.world)
  }
})

import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities, type Ability } from '../../content/abilities/pilot'
import { length, minus, vec, type Vec3 } from '../movement/math'
import { createStage, type StageBox } from '../physics/stage'
import { CombatArena, type ArenaInput, type CombatEvent } from './arena'
import { ticks } from './rules'

const arenas: CombatArena[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const wall: StageBox = { center: vec(0, 2, -4), size: vec(12, 6, 0.5), tone: 'wall' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, reload: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: true },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) arena.dispose() })

function stage(solids = [floor]) {
  const events: CombatEvent[] = []
  const active: CombatArena[] = []
  const make = (id: string, position: Vec3, yaw = 0, mech = false) => {
    const spawn = { ...position, y: position.y + 0.018 }
    const arena = new CombatArena(createStage(solids), spawn, [], event => events.push(event), true, 1,
      { id, spawnYaw: yaw, opponents: () => active.filter(other => other !== arena) })
    if (mech) arena.setRole('mech')
    arenas.push(arena)
    active.push(arena)
    return arena
  }
  const step = (controls: Record<string, Controls> = {}, count = 1) => {
    for (let index = 0; index < count; index++) {
      for (const arena of active) arena.beginTick()
      const ready = active.flatMap(arena => {
        const input = controls[arena.id]
        const combat = { ...idle.combat, ...input?.combat }
        const aim = { ...idle.aim, yaw: arena.spawnYaw, ...input?.aim }
        return arena.advance({ aim, movement: { ...idle.movement, ...input?.movement }, combat }) ? [{ arena, combat }] : []
      })
      for (const { arena, combat } of ready) arena.resolve(combat)
      for (const arena of active) arena.advanceProjectiles()
    }
  }
  const cast = (arena: CombatArena, ability: Ability, aim?: Controls['aim'], abilityTarget?: string) => {
    step({ [arena.id]: { combat: { abilitySlot: arena.abilities.slots.indexOf(ability), abilityTarget }, aim } })
  }
  return { make, step, cast, events }
}

it('fires Pulse independently of gun ammo and retains cooldown when a slot is replaced or restored', () => {
  const { make, step, cast } = stage()
  const a = make('a', vec(0, 0, 0))
  const b = make('b', vec(0, 0, -9))
  step({}, 90)
  cast(a, 'pulse')
  expect(a.ammo).toBe(a.weapon.magazine)
  expect(a.abilityRemaining('pulse')).toBe(pilotAbilities.pulse.cooldown)
  expect(a.equipAbility('mirror')).toBe(false)
  expect(a.equipAbility('anchor', 0)).toBe(true)
  expect(a.equipAbility('rail', 0)).toBe(true)
  expect(a.abilities.slots).toEqual(['pulse', 'mirror', 'anchor', 'rail'])
  expect(a.equipAbility('rift', 0)).toBe(true)
  expect(a.equipAbility('pulse', 3)).toBe(true)
  const snapshot = a.snapshot()
  a.restore(snapshot)
  cast(a, 'pulse')
  step({}, 9)
  expect(b.player.value).toBe(88)
  expect(a.abilities.slots[3]).toBe('pulse')
})

it('telegraphs Rail, pierces multiple targets once, and stops at terrain', () => {
  const cover = { ...wall, center: vec(0, 2, -20) }
  const { make, step, cast, events } = stage([floor, cover])
  const shooter = make('shooter', vec())
  const first = make('first', vec(0, 0, -8))
  const second = make('second', vec(0, 0, -16))
  const hidden = make('hidden', vec(0, 0, -24))
  shooter.equipAbility('rail')
  step({}, 90)
  cast(shooter, 'rail')
  expect(events).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'rail', cue: 'charge' }))
  step({}, ticks(pilotAbilities.rail.windup) - 1)
  expect(first.player.value).toBe(100)
  step({}, 16)
  expect([first.player.value, second.player.value, hidden.player.value]).toEqual([65, 65, 100])
})

it('redirects Rail at full strength and permits another Mirror to send it back', () => {
  const fight = (double: boolean) => {
    const { make, step, cast, events } = stage()
    const shooter = make('shooter', vec())
    const reflector = make('reflector', vec(0, 0, -12), Math.PI)
    shooter.equipAbility('rail')
    step({}, 90)
    cast(shooter, 'rail')
    step({}, ticks(pilotAbilities.rail.windup) - 1)
    step({ shooter: { combat: { abilitySlot: double ? 1 : undefined } }, reflector: { combat: { abilitySlot: 1 } } })
    step({}, 15)
    return { shooter, reflector, events }
  }
  const single = fight(false)
  expect(single.shooter.player.value).toBe(65)
  expect(single.reflector.player.value).toBe(100)
  expect(single.events).toContainEqual(expect.objectContaining({ type: 'hit', target: 'shooter', amount: 35 }))
  const double = fight(true)
  expect(double.shooter.player.value).toBe(100)
  expect(double.reflector.player.value).toBe(100)
  expect(double.events.filter(event => event.type === 'ability' && event.cue === 'reflect')).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'shooter' }), expect.objectContaining({ source: 'reflector' }),
  ]))
})

it('adds Repulse velocity, respects cover, and moves heavier targets less', () => {
  const { make, step, cast } = stage([floor, wall])
  const caster = make('caster', vec())
  const pilot = make('pilot', vec(3, 0, 0))
  const mech = make('mech', vec(-3, 0, 0), 0, true)
  const hidden = make('hidden', vec(0, 0, -5))
  caster.equipAbility('repulse')
  step({}, 90)
  pilot.movement.impulse(vec(0, 0, 4))
  cast(caster, 'repulse')
  expect(pilot.movement.velocity.x).toBeGreaterThan(8)
  expect(pilot.movement.velocity.z).toBeGreaterThan(0)
  expect(Math.abs(mech.movement.velocity.x)).toBeLessThan(pilot.movement.velocity.x * 0.2)
  expect(length(hidden.movement.velocity)).toBe(0)
})

it('pulls its caster and a grounded pilot toward the well for two seconds', () => {
  const { make, step, cast } = stage()
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -7))
  caster.equipAbility('gravity')
  step({}, 90)
  cast(caster, 'gravity', { pitch: -0.28 })
  const field = caster.abilities.field!
  expect(field.point.z).toBeLessThan(-1.5)
  expect(field.point.z).toBeGreaterThan(-7)
  step({}, 36)
  expect(caster.movement.position.z).toBeLessThan(-0.3)
  expect(enemy.movement.position.z).toBeGreaterThan(-6.7)
  step({}, ticks(pilotAbilities.gravity.duration))
  expect(caster.abilities.field).toBeUndefined()
})

it('anchors thrust without altering momentum, and prevents repeated hits from extending the modifier', () => {
  const { make, step, cast } = stage()
  const a = make('a', vec())
  const b = make('b', vec(0, 0, -9))
  a.equipAbility('anchor')
  step({}, 90)
  cast(a, 'anchor')
  expect(b.anchored).toBe(true)
  expect(a.abilities.projectiles).toHaveLength(0)
  const end = b.abilities.anchoredUntil
  const tank = b.movement.rocket.fuel
  b.movement.impulse(vec(3, 2))
  a.abilities.readyAt.anchor = 0
  cast(a, 'anchor')
  expect(a.abilityRemaining('anchor')).toBe(0)
  step({ b: { movement: { boost: true } } }, 3)
  expect(b.movement.rocket.boosting).toBe(false)
  expect(b.movement.rocket.fuel).toBe(tank)
  expect(b.movement.velocity.x).toBeGreaterThan(2.9)
  step({}, 15)
  expect(b.abilities.anchoredUntil).toBe(end)
})

it('locks Anchor to the aim and honors the prompted enemy without retargeting through cover', () => {
  const cover = { ...wall, center: vec(2, 2, -5), size: vec(0.9, 6, 0.5) }
  const { make, step, cast } = stage([floor, cover])
  const a = make('a', vec())
  const centered = make('centered', vec(0, 0, -10))
  const offCenter = make('off-center', vec(-2, 0, -8))
  const behindWall = make('covered', vec(3.2, 0, -8))
  const tooFar = make('far', vec(0, 0, -20))
  a.equipAbility('anchor')
  step({}, 90)
  for (const id of [behindWall.id, tooFar.id, 'gone']) {
    cast(a, 'anchor', undefined, id)
    expect(a.abilityRemaining('anchor')).toBe(0)
    expect(centered.anchored).toBe(false)
  }
  cast(a, 'anchor', { yaw: Math.PI })
  expect(a.abilityRemaining('anchor')).toBe(0)
  cast(a, 'anchor', undefined, offCenter.id)
  expect(offCenter.anchored).toBe(true)
  expect(centered.anchored).toBe(false)
  a.abilities.readyAt.anchor = 0
  cast(a, 'anchor')
  expect(centered.anchored).toBe(true)
  expect(a.abilityRemaining('anchor')).toBe(pilotAbilities.anchor.cooldown)
})

it('Rifts up to cover without changing momentum or protection and rejects a blocked cast', () => {
  const { make, step, cast } = stage([floor, wall])
  const caster = make('caster', vec())
  caster.equipAbility('rift')
  step({}, 90)
  caster.movement.impulse(vec(2, 0, -4))
  cast(caster, 'rift')
  expect(caster.abilities.warps).toBe(1)
  expect(caster.movement.position.z).toBeLessThan(-2.7)
  expect(caster.movement.position.z).toBeGreaterThan(-3.5)
  expect(caster.movement.velocity.z).toBeLessThan(-3)
  expect(caster.spawnProtectedUntil).toBe(0)
  caster.abilities.readyAt.rift = 0
  const before = caster.movement.position
  cast(caster, 'rift')
  expect(caster.abilityRemaining('rift')).toBe(0)
  expect(Math.abs(minus(caster.movement.position, before).z)).toBeLessThan(0.1)
})

it('charges Meteor only in the air and damages visible enemies when the dive lands', () => {
  const { make, step, cast } = stage([floor, { ...wall, center: vec(0, 2, -2) }])
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(2, 0, 0))
  const covered = make('covered', vec(0, 0, -3))
  caster.equipAbility('meteor')
  step({}, 90)
  cast(caster, 'meteor')
  expect(caster.abilityRemaining('meteor')).toBe(0)
  caster.movement.reset(vec(0, 5))
  cast(caster, 'meteor')
  expect(caster.movement.rocket.plunge).toBeGreaterThan(0)
  expect(enemy.player.value).toBe(100)
  step({}, 40)
  expect(caster.movement.grounded).toBe(true)
  expect(enemy.player.value).toBe(70)
  expect(covered.player.value).toBe(100)
})

it('reflects a mech volley rocket and assigns the redirected shot to the defending pilot', () => {
  const { make, step, cast, events } = stage()
  const pilot = make('pilot', vec())
  const mech = make('mech', vec(0, 0, -12), Math.PI, true)
  step({}, 90)
  mech.mechRocket(vec(0, 0.8, -12), vec(0, 0.9, 0), 0.75, 4.8, 55)
  step({}, 30)
  cast(pilot, 'mirror')
  step({}, 13)
  expect(events).toContainEqual(expect.objectContaining({ type: 'ability', cue: 'reflect', source: 'pilot' }))
  expect(mech.mechRockets[0]?.owner).toBe('pilot')
  expect(mech.mechRockets[0]?.arc).toBeUndefined()
  step({}, 32)
  expect(pilot.player.value).toBe(100)
})

it('briefly weakens mech thrust, then enforces a recovery window against coordinated Anchor hits', () => {
  const { make, step, cast } = stage()
  const a = make('a', vec())
  const mech = make('mech', vec(0, 0, -9), 0, true)
  a.equipAbility('anchor')
  step({}, 90)
  cast(a, 'anchor')
  step({}, 12)
  expect(mech.propulsionScale).toBeGreaterThan(0)
  expect(mech.propulsionScale).toBeLessThan(1)
  expect(mech.abilities.anchoredUntil - mech.tick).toBeLessThan(24)
  const end = mech.abilities.anchoredUntil
  step({}, 25)
  expect(mech.propulsionScale).toBe(1)
  a.abilities.readyAt.anchor = 0
  cast(a, 'anchor')
  step({}, 18)
  expect(mech.abilities.anchoredUntil).toBe(end)
})

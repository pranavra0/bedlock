import { disposeCombatWorld, createCombatWorld, spawnPilot, stepCombat } from './world'
import { impulseMovement, resetMovement } from '../movement/motor'
import { abilityRemaining, equipAbility, solveCast } from './casting'
import { ammoRemaining, currentWeapon, mechRocket } from './weapons'
import { setRole, type Pilot } from './combatant'
import { environmentDamage } from './damage'
import { knockedDown, propulsionScale, recovering } from './motion'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { setPracticeAbility } from './practice'
import type { ArenaInput } from './combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities, type Ability } from '../../content/abilities/pilot'
import { length, minus, vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { ticks } from './rules'
import { swordTuning } from '../../content/weapons/pilot'
import { parryTuning } from './recovery'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const wall: StageBox = { center: vec(0, 2, -4), size: vec(12, 6, 0.5), tone: 'wall' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, reload: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: true },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })

function stage(solids = [floor], experimentalCombat = false) {
  const world = createCombatWorld(solids, { authoritative: true })
  const make = (id: string, position: Vec3, yaw = 0, mech = false) => {
    const spawn = { ...position, y: position.y + 0.018 }
    const arena = spawnPilot(world, spawn, { id, spawnYaw: yaw, experimentalCombat, seed: 1 })
    if (mech) setRole(arena, 'mech')
    if (world.pilots.size === 1) arenas.push(arena)
    return arena
  }
  const step = (controls: Record<string, Controls> = {}, count = 1) => {
    for (let index = 0; index < count; index++) {
      const turns = [...world.pilots.values()].map(pilot => {
        const input = controls[pilot.id]
        const combat = { ...idle.combat, ...input?.combat }
        const aim = { ...idle.aim, yaw: pilot.spawn.yaw, ...input?.aim }
        return { pilot, input: { aim, movement: { ...idle.movement, ...input?.movement }, combat } }
      })
      stepCombat(world, turns, true, false)
    }
  }
  const cast = (arena: Pilot, ability: Ability, aim?: Controls['aim'], abilityTarget?: string) => {
    step({ [arena.id]: { combat: { abilitySlot: arena.abilities.slots.indexOf(ability), abilityTarget }, aim } })
  }
  return { make, step, cast, events: () => world.events.map(({ event }) => event) }
}

it('keeps Kickback cooldown across slot swaps and restore, independently of gun ammo', () => {
  const { make, step, cast } = stage()
  const a = make('a', vec())
  const b = make('b', vec(0, 0, -4))
  step({}, 90)
  cast(a, 'kickback')
  expect(ammoRemaining(a)).toBe(currentWeapon(a).magazine)
  expect(abilityRemaining(a, 'kickback')).toBe(pilotAbilities.kickback.cooldown)
  expect(a.movement.velocity.z).toBeGreaterThan(10)
  expect(b.movement.velocity.z).toBeLessThan(-10)
  expect(b.vitals.value).toBe(100)
  expect(equipAbility(a, 'meteor')).toBe(false)
  expect(equipAbility(a, 'knockdown', 0)).toBe(true)
  expect(equipAbility(a, 'rail', 0)).toBe(true)
  expect(a.abilities.slots).toEqual(['kickback', 'meteor', 'knockdown', 'rail'])
  expect(equipAbility(a, 'rift', 0)).toBe(true)
  expect(equipAbility(a, 'kickback', 3)).toBe(true)
  restorePilot(a, snapshotPilot(a))
  cast(a, 'kickback')
  expect(a.abilities.rejection?.reason).toBe('Cooldown')
  expect(a.abilities.slots[3]).toBe('kickback')
})

it('telegraphs Rail, pierces multiple targets once, and stops at terrain', () => {
  const cover = { ...wall, center: vec(0, 2, -20) }
  const { make, step, cast, events } = stage([floor, cover])
  const shooter = make('shooter', vec())
  const first = make('first', vec(0, 0, -8))
  const second = make('second', vec(0, 0, -16))
  const hidden = make('hidden', vec(0, 0, -24))
  equipAbility(shooter, 'rail')
  step({}, 90)
  cast(shooter, 'rail')
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'rail', cue: 'charge' }))
  step({}, ticks(pilotAbilities.rail.windup) - 1)
  expect(first.vitals.value).toBe(100)
  step({}, 16)
  expect([first.vitals.value, second.vitals.value, hidden.vitals.value]).toEqual([65, 65, 100])
})

it('redirects Rail at full strength and permits another Mirror to send it back', () => {
  const fight = (double: boolean) => {
    const { make, step, cast, events } = stage()
    const shooter = make('shooter', vec())
    const reflector = make('reflector', vec(0, 0, -12), Math.PI)
    equipAbility(shooter, 'rail')
    setPracticeAbility(shooter, 1, 'mirror')
    setPracticeAbility(reflector, 1, 'mirror')
    step({}, 90)
    cast(shooter, 'rail')
    step({}, ticks(pilotAbilities.rail.windup) - 1)
    step({ shooter: { combat: { abilitySlot: double ? 1 : undefined } }, reflector: { combat: { abilitySlot: 1 } } })
    step({}, 24)
    return { shooter, reflector, events }
  }
  const single = fight(false)
  expect(single.shooter.vitals.value).toBe(65)
  expect(single.reflector.vitals.value).toBe(100)
  expect(single.events()).toContainEqual(expect.objectContaining({ type: 'hit', target: 'shooter', amount: 35 }))
  const double = fight(true)
  expect(double.shooter.vitals.value).toBe(100)
  expect(double.reflector.vitals.value).toBe(65)
  const redirects = double.events().filter(event => event.type === 'ability' && event.cue === 'reflect')
  expect(redirects).toHaveLength(2)
  expect(redirects).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'shooter' }), expect.objectContaining({ source: 'reflector' }),
  ]))
})

it('clips Kickback against cover, leaves the rear clear, and scales launches by mass', () => {
  const cover = { ...wall, center: vec(1.6, 2, -3.4), size: vec(1, 6, 0.5) }
  const { make, step, cast } = stage([floor, cover])
  const caster = make('caster', vec())
  const pilot = make('pilot', vec(-1, 0, -4))
  const mech = make('mech', vec(0.9, 0, -4), 0, true)
  const hidden = make('hidden', vec(2, 0, -5))
  const rear = make('rear', vec(0, 0, 3))
  step({}, 90)
  cast(caster, 'kickback')
  expect(pilot.movement.velocity.z).toBeLessThan(-10)
  expect(mech.movement.velocity.z).toBeLessThan(0)
  expect(length(mech.movement.velocity)).toBeLessThan(length(pilot.movement.velocity) * 0.2)
  expect(length(hidden.movement.velocity)).toBe(0)
  expect(length(rear.movement.velocity)).toBe(0)
})

it('pulls its caster and a grounded pilot toward the well for two seconds', () => {
  const { make, step, cast } = stage()
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -6))
  equipAbility(caster, 'gravity')
  step({}, 90)
  cast(caster, 'gravity', { pitch: -0.27 })
  const field = caster.abilities.field!
  expect(field.point.z).toBeLessThan(-1.5)
  expect(field.point.z).toBeGreaterThan(-14)
  step({}, 36)
  expect(caster.movement.position.z).toBeLessThan(-0.02)
  expect(enemy.movement.position.z).toBeGreaterThan(-6.1)
  expect(Math.abs(enemy.movement.position.z + 6)).toBeGreaterThan(0.01)
  step({}, ticks(pilotAbilities.gravity.duration))
  expect(caster.abilities.field).toBeUndefined()
})

it('marks a target before forcing a bounded descent, and blocks overlapping marks', () => {
  const { make, step, cast } = stage()
  const a = make('a', vec())
  const rival = make('rival', vec(0.6, 0, 0))
  const b = make('b', vec(0, 0, -9))
  equipAbility(a, 'knockdown')
  equipAbility(rival, 'knockdown')
  step({}, 90)
  cast(a, 'knockdown')
  expect(knockedDown(b)).toBe(false)
  const mark = b.abilities.mark!
  expect(mark.source).toBe(a.id)
  cast(rival, 'knockdown')
  expect(rival.abilities.rejection?.reason).toBe('Target recovering')
  step({}, mark.at - b.world.tick - 1)
  resetMovement(b.movement, vec(0, 8, -9))
  impulseMovement(b.movement, vec(9, 5))
  step()
  expect(knockedDown(b)).toBe(true)
  expect(b.movement.velocity.y).toBeLessThan(-10)
  expect(b.movement.velocity.x).toBeLessThan(3)
  step({}, ticks(pilotAbilities.knockdown.duration))
  expect(propulsionScale(b)).toBe(1)
  expect(b.movement.grounded).toBe(false)
  expect(b.vitals.value).toBe(100)
})

it('locks Knockdown to the aim and honors the prompted enemy without retargeting through cover', () => {
  const cover = { ...wall, center: vec(2, 2, -5), size: vec(0.9, 6, 0.5) }
  const { make, step, cast } = stage([floor, cover])
  const a = make('a', vec())
  const centered = make('centered', vec(0, 0, -10))
  const offCenter = make('off-center', vec(-2, 0, -8))
  const behindWall = make('covered', vec(3.2, 0, -8))
  const tooFar = make('far', vec(0, 0, -20))
  equipAbility(a, 'knockdown')
  step({}, 90)
  for (const id of [behindWall.id, tooFar.id, 'gone']) {
    cast(a, 'knockdown', undefined, id)
    expect(abilityRemaining(a, 'knockdown')).toBe(0)
    expect(knockedDown(centered)).toBe(false)
  }
  cast(a, 'knockdown', { yaw: Math.PI })
  expect(abilityRemaining(a, 'knockdown')).toBe(0)
  cast(a, 'knockdown', undefined, offCenter.id)
  expect(offCenter.abilities.mark?.source).toBe(a.id)
  expect(knockedDown(centered)).toBe(false)
  a.abilities.readyAt.knockdown = 0
  cast(a, 'knockdown')
  expect(centered.abilities.mark?.source).toBe(a.id)
  expect(abilityRemaining(a, 'knockdown')).toBe(pilotAbilities.knockdown.cooldown)
})

it('commits Rift over multiple ticks and ends it at cover', () => {
  const { make, step, cast } = stage([floor, wall])
  const caster = make('caster', vec())
  equipAbility(caster, 'rift')
  step({}, 90)
  cast(caster, 'rift')
  expect(caster.abilities.rejection?.reason).toBe('Airborne only')
  resetMovement(caster.movement, vec(0, 3, 0))
  const preview = solveCast(caster, 'rift', idle.aim)
  expect(preview.blocked).toBe(true)
  cast(caster, 'rift')
  expect(caster.movement.position.z).toBeCloseTo(0)
  expect(caster.abilities.dash).toBeDefined()
  step({}, ticks(pilotAbilities.rift.duration))
  expect(caster.abilities.dash).toBeUndefined()
  expect(caster.movement.position.z).toBeCloseTo(preview.to.z, 1)
  expect(caster.abilities.warps).toBe(0)
})

it('charges Meteor only in the air and damages visible enemies when the dive lands', () => {
  const { make, step, cast } = stage([floor, { ...wall, center: vec(0, 2, -2) }])
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(2, 0, 0))
  const covered = make('covered', vec(0, 0, -3))
  step({}, 90)
  cast(caster, 'meteor')
  expect(abilityRemaining(caster, 'meteor')).toBe(0)
  resetMovement(caster.movement, vec(0, 5))
  cast(caster, 'meteor', { pitch: -1.2 })
  expect(caster.movement.rocket.plunge).toBeGreaterThan(0)
  expect(enemy.vitals.value).toBe(100)
  step({}, 40)
  expect(caster.movement.grounded).toBe(true)
  expect(enemy.vitals.value).toBe(73)
  expect(covered.vitals.value).toBe(100)
})

it('scales Meteor damage with distance above the landing surface and caps the bonus', () => {
  function slam(drop: number, floorY = 0) {
    const surface = { ...floor, center: vec(0, floorY - 0.5) }
    const { make, step, cast } = stage([surface])
    const caster = make('caster', vec(0, drop + floorY, 0))
    const enemy = make('enemy', vec(1, floorY, 0))
    const aim = { ...idle.aim, pitch: -1.2 }
    const estimate = solveCast(caster, 'meteor', aim).damage
    cast(caster, 'meteor', aim)
    step({}, 100)
    expect(caster.movement.grounded).toBe(true)
    expect(100 - enemy.vitals.value).toBe(estimate)
    return 100 - enemy.vitals.value
  }

  expect(slam(4)).toBe(25)
  expect(slam(4, 12)).toBe(25)
  expect(slam(12)).toBe(42)
  expect(slam(45)).toBe(pilotAbilities.meteor.maxDamage)
})

it('previews a long shallow Meteor and lets pilots redirect the landing and rebound', () => {
  const { make, step, cast, events } = stage()
  const caster = make('caster', vec(0, 12, 0))
  const projected = solveCast(caster, 'meteor', idle.aim)
  expect(projected.to.z).toBeLessThan(-20)
  const vertical = solveCast(caster, 'meteor', { ...idle.aim, pitch: -1.2 })
  expect(vertical.to.z).toBeCloseTo(0)
  cast(caster, 'meteor')
  step({}, 9)
  expect(caster.abilities.landing!.z).toBeCloseTo(projected.to.z, 0)
  for (let tick = 0; tick < 100 && caster.movement.rocket.plunge > 0; tick++) {
    step({ caster: { movement: { wish: vec(1), jumpHeld: true } } })
  }
  const impact = events().find(event => event.type === 'ability' && event.ability === 'meteor' && event.cue === 'impact')
  if (impact?.type !== 'ability') throw new Error('Expected a Meteor impact')
  expect(impact.point.x).toBeGreaterThan(7)
  expect(impact.point.z).toBeGreaterThan(projected.to.z + 5)
  expect(caster.movement.velocity.y).toBeGreaterThan(8)
})

it('reflects a mech volley rocket and assigns the redirected shot to the defending pilot', () => {
  const { make, step, cast, events } = stage()
  const pilot = make('pilot', vec())
  const mech = make('mech', vec(0, 0, -12), Math.PI, true)
  equipAbility(pilot, 'mirror')
  step({}, 90)
  mechRocket(mech, vec(0, 0.8, -12), vec(0, 0.9, 0), 0.75, 4.8, 55)
  step({}, 30)
  cast(pilot, 'mirror')
  step({}, 13)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', cue: 'reflect', source: 'pilot' }))
  expect(mech.projectiles.filter(projectile => projectile.kind === 'mech')[0]?.owner).toBe('pilot')
  expect(mech.projectiles.filter(projectile => projectile.kind === 'mech')[0]?.arc).toBeUndefined()
  step({}, 32)
  expect(pilot.vitals.value).toBe(100)
})

it('breaks a mark after sustained cover or caster death and gives the mech thrust windows', () => {
  const cover = { ...wall, center: vec(2, 2, -5), size: vec(0.9, 6, 0.5) }
  const { make, step, cast } = stage([floor, cover])
  const a = make('a', vec())
  const b = make('b', vec(0, 0, -8))
  const mech = make('mech', vec(0.9, 0, -9), 0, true)
  equipAbility(a, 'knockdown')
  step({}, 90)
  cast(a, 'knockdown', undefined, b.id)
  resetMovement(b.movement, vec(3.2, 0.018, -8))
  step({}, ticks(pilotAbilities.knockdown.coverTime))
  expect(b.abilities.mark).toBeUndefined()
  a.abilities.readyAt.knockdown = 0
  cast(a, 'knockdown', undefined, mech.id)
  step({}, ticks(pilotAbilities.knockdown.delay))
  expect(propulsionScale(mech)).toBeGreaterThan(0)
  expect(propulsionScale(mech)).toBeLessThan(1)
  step({}, ticks(pilotAbilities.knockdown.groundDuration))
  expect(propulsionScale(mech)).toBe(1)
  a.abilities.readyAt.knockdown = 0
  cast(a, 'knockdown', undefined, mech.id)
  expect(a.abilities.rejection?.reason).toBe('Target recovering')
  resetMovement(b.movement, vec(-1, 0.018, -8))
  cast(a, 'knockdown', undefined, b.id)
  expect(b.abilities.mark).toBeDefined()
  environmentDamage(a, 'fall', 100)
  step()
  expect(b.abilities.mark).toBeUndefined()
})

it('parries simultaneous air slashes from the front and rear and launches both attackers', () => {
  const { make, step, events } = stage()
  const defender = make('guard', vec(0, 6, 0))
  const first = make('first', vec(-1, 6, -2.2), Math.PI)
  const second = make('second', vec(1, 6, 2.2))
  step({ guard: { combat: { parryPressed: true } },
    first: { combat: { meleePressed: true }, aim: { yaw: Math.PI - 0.4 } },
    second: { combat: { meleePressed: true }, aim: { yaw: 0.4 } } })
  step({}, ticks(swordTuning.lightWindup))
  expect(defender.vitals.value).toBe(100)
  expect(first.movement.velocity.y).toBeGreaterThan(8)
  expect(second.movement.velocity.y).toBeGreaterThan(8)
  const expires = defender.defense.guard.readyAt
  expect(expires).toBe(defender.world.tick + ticks(parryTuning.repeatDelay - swordTuning.lightWindup))
  expect(defender.defense.guard.attackAt).toBe(defender.world.tick + ticks(parryTuning.successRecovery))
  step({}, 14)
  expect(defender.defense.guard.readyAt).toBe(expires)
  expect(events().filter(event => event.type === 'parry')).toHaveLength(2)
  expect(recovering(first) || recovering(second)).toBe(false)
})

it('keeps a whiffed parry punishable after its active window', () => {
  const { make, step } = stage()
  const defender = make('guard', vec())
  const rear = make('rear', vec(0, 0, 2))
  step({ guard: { combat: { parryPressed: true, fire: true } } })
  step({}, ticks(parryTuning.active - swordTuning.lightWindup) - 1)
  step({ guard: { combat: { fire: true } }, rear: { combat: { meleePressed: true } } })
  step({ guard: { combat: { fire: true } } }, ticks(swordTuning.lightWindup))
  expect(defender.vitals.value).toBe(70)
  expect(ammoRemaining(defender)).toBe(24)
  expect(defender.defense.guard.readyAt - defender.world.tick).toBe(ticks(parryTuning.cooldown - parryTuning.active))
  step({ guard: { combat: { fire: true } } }, ticks(parryTuning.whiffDuration - parryTuning.active))
  expect(ammoRemaining(defender)).toBeLessThan(24)
})

it('stops a parried heavy from hitting on later active ticks and delays its gunfire', () => {
  const { make, step, events } = stage()
  const a = make('a', vec())
  const b = make('b', vec(0, 0, -3.6))
  step({ a: { combat: { melee: true, meleePressed: true } } }, ticks(swordTuning.heavyWindup))
  step({ a: { combat: { melee: true, fire: true } }, b: { combat: { parryPressed: true } } })
  expect(snapshotPilot(a).swordSwing).toBeUndefined()
  expect(ammoRemaining(a)).toBe(24)
  expect(b.vitals.value).toBe(100)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'parry', source: 'b', attacker: 'a', heavy: true }))
  expect(a.defense.attackLockUntil).toBe(a.world.tick + ticks(parryTuning.attackerLockout))
  step({ a: { combat: { melee: true, fire: true } } }, 13)
  expect(b.vitals.value).toBe(100)
  expect(ammoRemaining(a)).toBe(24)
})

it('limits total displacement impulse and preserves the first recovery window near a wall', () => {
  const { make, step } = stage([floor, wall])
  const a = make('a', vec(-0.7, 0, 1))
  const b = make('b', vec(0, 0, 1.5))
  const c = make('c', vec(0.7, 0, 1))
  const d = make('d', vec(0, 0, -2.65))
  const burst = { combat: { abilitySlot: 0 } }
  step({ a: burst, b: burst, c: burst })
  expect(d.defense.recovery.impulseUsed).toBeCloseTo(24)
  const recoveredAt = d.defense.recovery.until
  a.abilities.readyAt.kickback = 0
  step({ a: burst })
  expect(d.defense.recovery.until).toBe(recoveredAt)
  step({ d: { movement: { boost: true, wish: vec(1) } } }, 17)
  expect(recovering(d)).toBe(false)
  expect(d.movement.position.z).toBeGreaterThan(-3.75)
  expect(d.movement.position.x).toBeGreaterThan(0)
})

it('shares Rail terrain sweep with preview and locks the lane before firing', () => {
  const { make, step, cast } = stage([floor, wall])
  const a = make('a', vec())
  equipAbility(a, 'rail')
  step({}, 60)
  for (const shoulder of [-1, 1]) {
    step({ a: { aim: { shoulder } } }, 20)
    expect(Math.sign(a.aim.rig.shoulder)).toBe(shoulder)
    const preview = solveCast(a, 'rail', { ...idle.aim, shoulder })
    expect(preview.blocked).toBe(true)
    expect(preview.to.z).toBeCloseTo(-3.3, 1)
  }
  cast(a, 'rail')
  step({ a: { aim: { yaw: 0.27 } } }, ticks(pilotAbilities.rail.windup - pilotAbilities.rail.lockTime))
  const locked = a.abilities.rail!
  const direction = locked.direction
  expect(direction.x).toBeLessThan(-0.1)
  step({ a: { aim: { yaw: -0.4 } } }, 1)
  expect(a.abilities.rail?.direction).toEqual(direction)
  step({}, 20)
  expect(a.abilities.stats.terrain).toBe(1)
  expect(a.abilities.stats.misses).toBe(1)
})

it('casts Bank Shot along the previewed sweep and banks once before hitting terrain', () => {
  const cover = { ...wall, center: vec(0, 2, -9) }
  const { make, step, cast, events } = stage([floor, cover])
  const caster = make('caster', vec())
  equipAbility(caster, 'bankShot')
  step({}, 60)
  const aim = { ...idle.aim, pitch: -0.22 }
  const preview = solveCast(caster, 'bankShot', aim)
  expect(preview.bouncePoint).toBeDefined()
  expect(preview.path?.length).toBeGreaterThan(10)
  cast(caster, 'bankShot', aim)
  step({}, 120)
  const bank = events().filter(event => event.type === 'ability' && event.ability === 'bankShot' && event.cue === 'bounce')
  expect(bank).toHaveLength(1)
  expect(bank[0]).toMatchObject({ point: {
    x: expect.closeTo(preview.bouncePoint!.x, 2), y: expect.closeTo(preview.bouncePoint!.y, 2),
    z: expect.closeTo(preview.bouncePoint!.z, 2),
  } })
  expect(caster.projectiles.filter(projectile => projectile.kind === 'ability')).toHaveLength(0)
})

it('places a visible pad on a floor, redirects a second pilot, and expires', () => {
  const { make, step, cast, events } = stage()
  const caster = make('caster', vec())
  const rider = make('rider', vec(20, 0, 0))
  equipAbility(caster, 'bouncePad')
  step({}, 60)
  cast(caster, 'bouncePad', { pitch: 0 })
  expect(caster.abilities.rejection?.reason).toBe('No placement surface')
  cast(caster, 'bouncePad', { pitch: -1.1 })
  const pad = caster.abilities.pad!
  expect(pad.normal.y).toBeGreaterThan(0.9)
  resetMovement(rider.movement, vec(pad.point.x, 1.6, pad.point.z))
  impulseMovement(rider.movement, vec(0, -16))
  step({}, 7)
  expect(rider.movement.velocity.y).toBeGreaterThan(10)
  expect(events().filter(event => event.type === 'ability' && event.ability === 'bouncePad' && event.cue === 'bounce')).toHaveLength(1)
  step({}, ticks(pilotAbilities.bouncePad.duration))
  expect(caster.abilities.pad).toBeUndefined()
})

it('commits an unobstructed aerial heavy lunge over the same distance as on the ground', () => {
  const { make, step } = stage()
  const ground = make('ground', vec(4, 0, 0))
  const air = make('air', vec(-4, 10, 0))
  const charge = { combat: { meleePressed: true, melee: true } }
  const hold = { combat: { melee: true } }
  step({ ground: charge, air: charge })
  step({ ground: hold, air: hold }, ticks(swordTuning.heavyWindup) + 17)
  expect(ground.movement.position.z).toBeCloseTo(-8.1, 1)
  expect(air.movement.position.z).toBeCloseTo(ground.movement.position.z, 1)
})

it('allows one experimental rebound during a launch and keeps the pilot steerable at exit', () => {
  const { make, step, cast, events } = stage([floor, wall], true)
  const caster = make('caster', vec())
  const target = make('target', vec(0, 0, -3))
  step({}, 30)
  cast(caster, 'kickback')
  step({}, 5)
  expect(target.movement.velocity.z).toBeGreaterThan(6)
  expect(target.defense.recovery.canRebound).toBe(false)
  expect(events().filter(event => event.type === 'rebound')).toHaveLength(1)
  step({ target: { movement: { boost: true, wish: vec(1) } } }, 17)
  expect(recovering(target)).toBe(false)
  expect(target.movement.velocity.x).toBeGreaterThan(2)
  expect(events().filter(event => event.type === 'rebound')).toHaveLength(1)
})

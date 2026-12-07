import { chargeOf, dashOf, markOf, landingOf, tetherOf } from './effects'
import { pilotView } from './presentation'
import { arcPath, clearFlights } from './flight-components'
import { flightViews, launchFlight } from './projectiles'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { grappleControl, loadout, operatorMotor } from './components'
import { disposeCombatWorld, createCombatWorld, spawnPilot, stepCombat, stepPilot } from './world'
import { impulseMovement, resetMovement } from '../movement/motor'
import { abilityRemaining, equipAbility, solveCast } from './casting'
import { grappleRemaining, solveGrapple } from './grapple'
import { chestPoint, aimPose } from './aim'
import { decodeInput, encodeInput } from '../match/protocol'
import { ammoRemaining, currentWeapon, setSecondary } from './weapons'
import { resetForPhase, setRole, type Pilot } from './combatant'
import { environmentDamage } from './damage'
import { knockedDown, propulsionScale, recovering } from './reaction'
import { pilotSnapshotView, restorePilot, snapshotPilot } from './combat-snapshot'
import { resetRange, setPracticeAbility, setPracticeAbilityCooldowns } from './practice'
import type { ArenaInput } from './combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities, type EquippableAbility } from '../../content/abilities/pilot'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { addStageCollider, removeStageCollider, stageSurface, type StageBox } from '../physics/stage'
import { ticks } from './rules'
import { TICK } from '../movement/tuning'
import { swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { launchTuning, pilotDash, pilotLaunch, pilotWallRebound } from '../../content/combat/pilot'
import { dashState, parryTuning } from './recovery'
import { impulseBody } from './spatial'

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

function stage(solids = [floor], arenaBounds?: { x: number; z: number }) {
  const world = createCombatWorld(solids, { authoritative: true, arenaBounds })
  const make = (id: string, position: Vec3, yaw = 0, mech = false) => {
    const spawn = { ...position, y: position.y + 0.018 }
    const arena = spawnPilot(world, spawn, { id, spawnYaw: yaw, seed: 1 })
    if (mech) setRole(arena, 'mech')
    if (world.entities.query(operatorMotor).length === 1) arenas.push(arena)
    return arena
  }
  const step = (controls: Record<string, Controls> = {}, count = 1) => {
    for (let index = 0; index < count; index++) {
      const turns = [...world.entities.values(operatorMotor)].map(pilot => {
        const input = controls[pilot.id]
        const combat = { ...idle.combat, ...input?.combat }
        const aim = { ...idle.aim, yaw: pilot.spawn.yaw, ...input?.aim }
        return { pilot, input: { aim, movement: { ...idle.movement, ...input?.movement }, combat } }
      })
      stepCombat(world, turns, true, false)
    }
  }
  const cast = (arena: Pilot, ability: EquippableAbility, aim?: Controls['aim'], abilityTarget?: string) => {
    step({ [arena.id]: { combat: { abilitySlot: arena.abilities.slots.indexOf(ability), abilityTarget }, aim } })
  }
  const grapple = (pilot: Pilot, aim?: Controls['aim']) => step({
    [pilot.id]: { aim, combat: { grapplePressed: true, grappleHeld: true } },
  })
  return { make, step, cast, grapple, events: () => world.events.map(({ event }) => event) }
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
  expect(equipAbility(a, 'rail', 3)).toBe(true)
  expect(a.abilities.slots).toEqual(['kickback', 'meteor', 'knockdown', 'rail'])
  expect(equipAbility(a, 'rift', 0)).toBe(true)
  expect(equipAbility(a, 'kickback', 3)).toBe(true)
  restorePilot(a, snapshotPilot(a))
  cast(a, 'kickback')
  expect(a.abilities.rejection?.reason).toBe('Cooldown')
  expect(a.abilities.slots[3]).toBe('kickback')
})

it('clears existing practice cooldowns and allows repeated casts until re-enabled', () => {
  const { make, cast } = stage()
  const pilot = make('player', vec())
  cast(pilot, 'kickback')
  cast(pilot, 'kickback')
  expect(pilot.abilities.rejection?.reason).toBe('Cooldown')

  setPracticeAbilityCooldowns(pilot.world, false)
  expect(abilityRemaining(pilot, 'kickback')).toBe(0)
  expect(pilot.abilities.rejection).toBeUndefined()
  expect(solveCast(pilot, 'kickback').reason).toBeUndefined()
  resetRange(pilot)
  cast(pilot, 'kickback')
  cast(pilot, 'kickback')
  expect(pilot.abilities.stats.casts.kickback).toBe(2)
  expect(abilityRemaining(pilot, 'kickback')).toBe(0)

  setPracticeAbilityCooldowns(pilot.world, true)
  expect(abilityRemaining(pilot, 'kickback')).toBe(0)
  cast(pilot, 'kickback')
  expect(abilityRemaining(pilot, 'kickback')).toBe(pilotAbilities.kickback.cooldown)
  cast(pilot, 'kickback')
  expect(pilot.abilities.rejection?.reason).toBe('Cooldown')
})

it('completes a Rail charge when the cast is retried with practice cooldowns disabled', () => {
  const { make, step, cast } = stage()
  const pilot = make('player', vec())
  setPracticeAbility(pilot, 2, 'rail')
  setPracticeAbilityCooldowns(pilot.world, false)
  cast(pilot, 'rail')
  const charge = chargeOf(pilot)
  expect(charge).toBeDefined()
  cast(pilot, 'rail')
  expect(pilot.abilities.rejection?.reason).toBe('Action in progress')
  expect(chargeOf(pilot)?.at).toBe(charge?.at)
  step({}, ticks(pilotAbilities.rail.windup))
  expect(flightViews(pilot.world)).toHaveLength(1)
  cast(pilot, 'rail')
  expect(pilot.abilities.stats.casts.rail).toBe(2)
})

it('laces a rocket jump into a spring swing, replays the tether, and releases at speed', () => {
  const anchorWall: StageBox = { center: vec(0, 13, -20), size: vec(30, 14, 1), tone: 'wall' }
  const server = stage([floor, anchorWall])
  const replay = stage([floor, anchorWall])
  const pilot = server.make('pilot', vec())
  const predicted = replay.make('pilot', vec())
  setSecondary(pilot, 'launcher')
  expect(pilot.abilities.slots[3]).toBeNull()
  const down = { aim: { pitch: -1.22 } }
  server.step({ pilot: { ...down, combat: { switchWeapon: true } } })
  server.step({ pilot: down }, 15)
  server.step({ pilot: { ...down, combat: { fire: true } } })
  server.step({ pilot: down }, 8)
  expect(server.events()).toContainEqual(expect.objectContaining({ type: 'area', blast: 'launcher' }))
  expect(pilot.movement.velocity.y).toBeGreaterThan(5)

  const aim = { ...idle.aim, pitch: 0.42 }
  const approach = pilot.movement.velocity
  const preview = solveGrapple(pilot, aim)
  expect(preview.reason).toBeUndefined()
  restorePilot(predicted, JSON.parse(JSON.stringify(snapshotPilot(pilot))))
  const press = { ...idle, aim, combat: { ...idle.combat, grapplePressed: true, grappleHeld: true } }
  const command = encodeInput(1, pilot.world.tick, press, true, pilot.life.revision)
  server.step({ pilot: decodeInput(command) })
  replay.step({ pilot: decodeInput(command) })
  expect(snapshotPilot(predicted)).toEqual(snapshotPilot(pilot))
  expect(tetherOf(pilot)?.point.z).toBeCloseTo(preview.to.z)
  const coast = plus(approach, vec(0, -pilot.movement.tuning.gravity * TICK))
  expect(dot(minus(pilot.movement.velocity, coast), preview.direction)).toBeGreaterThan(0.8)

  restorePilot(predicted, JSON.parse(JSON.stringify(snapshotPilot(pilot))))
  for (let sequence = 2; sequence <= 25; sequence++) {
    const input = decodeInput(encodeInput(sequence, pilot.world.tick, { ...idle, aim,
      combat: { ...idle.combat, grappleHeld: sequence < 25, grappleReleased: sequence === 25 },
    }, true, pilot.life.revision))
    const velocity = pilot.movement.velocity
    server.step({ pilot: input })
    replay.step({ pilot: input })
    expect(JSON.stringify(snapshotPilot(predicted))).toBe(JSON.stringify(snapshotPilot(pilot)))
    if (sequence === 25) {
      const coast = plus(velocity, vec(0, -pilot.movement.tuning.gravity * TICK))
      expect(length(minus(pilot.movement.velocity, coast))).toBeLessThan(0.0001)
    }
  }
  expect(tetherOf(pilot)).toBeUndefined()
  expect(pilot.abilities.stats.casts.grapple).toBe(1)
  expect(pilot.movement.velocity.z).toBeLessThan(-10)
  expect(server.events()).toContainEqual(expect.objectContaining({ ability: 'grapple', cue: 'release' }))
  expect(grappleRemaining(pilot)).toBeGreaterThan(0)
})

it('pulls radially, leaves the cable slack inside its rest length, and drops a removed anchor', () => {
  const anchorWall: StageBox = { center: vec(0, 10, -16), size: vec(20, 8, 1), tone: 'wall' }
  const { make, step, grapple: latch, events } = stage([floor, anchorWall])
  const pilot = make('pilot', vec(0, 9, 0))
  const aim = { ...idle.aim, pitch: 0 }
  expect(solveGrapple(pilot, { ...aim, pitch: 1.15 }).reason).toBe('No anchor in range')
  latch(pilot, aim)
  const grapple = tetherOf(pilot)!
  const axis = unit(minus(grapple.point, chestPoint(pilot.movement)))
  const gravity = vec(0, -pilot.movement.tuning.gravity * TICK)
  const held = { pilot: { aim, combat: { grappleHeld: true } } }
  const before = pilot.movement.velocity = vec(14, 2, 0)
  step(held)
  const spring = minus(minus(pilot.movement.velocity, before), gravity)
  expect(dot(spring, axis)).toBeGreaterThan(0.8)
  expect(length(reject(spring, axis))).toBeLessThan(0.01)

  grapple.restLength = 30
  const coasting = pilot.movement.velocity
  step(held)
  expect(length(minus(pilot.movement.velocity, plus(coasting, gravity)))).toBeLessThan(0.0001)

  const { terrain } = pilot.world
  removeStageCollider(terrain, anchorWall)
  terrain.step()
  step(held)
  expect(tetherOf(pilot)).toBeUndefined()
  expect(events().filter(event => event.type === 'ability' && event.ability === 'grapple' && event.cue === 'release')).toHaveLength(1)
})

it('cuts the grapple when a wall comes between the pilot and the anchor', () => {
  const anchorWall: StageBox = { ...wall, center: vec(0, 10, -18) }
  const { make, step, grapple: latch } = stage([floor, anchorWall])
  const pilot = make('pilot', vec(0, 9, 0))
  latch(pilot)
  expect(tetherOf(pilot)).toBeDefined()
  addStageCollider(pilot.world.terrain, { ...wall, center: vec(0, 10, -9) })
  pilot.world.terrain.step()
  step({ pilot: { combat: { grappleHeld: true } } })
  expect(tetherOf(pilot)).toBeUndefined()
})

it('sustains Grapple while held, then drops it before the next movement step', () => {
  const { make, step, grapple: latch, events } = stage()
  const pilot = make('pilot', vec())
  const aim = { ...idle.aim, pitch: -0.12 }
  latch(pilot, aim)
  const point = tetherOf(pilot)?.point
  expect(point).toBeDefined()
  step({ pilot: { aim, combat: { grappleHeld: true } } }, ticks(5))
  expect(tetherOf(pilot)?.point).toEqual(point)
  step({ pilot: { aim } })
  expect(tetherOf(pilot)).toBeUndefined()
  expect(events().flatMap(event => event.type === 'ability' && event.ability === 'grapple' ? [event.cue] : []))
    .toEqual(['cast', 'release'])
})

it('keeps the permanent grapple independent of equipment and rejects invalid or held-only requests', () => {
  const { make, step, grapple: latch } = stage([floor, wall])
  const pilot = make('pilot', vec())
  const aim = idle.aim
  pilot.abilities.slots = [null, null, null, null]
  pilot.world.entities.remove(pilot.id, loadout)

  const fuel = pilot.movement.rocket.fuel
  latch(pilot, { pitch: 1.15 })
  expect(tetherOf(pilot)).toBeUndefined()
  expect(grappleRemaining(pilot)).toBe(0)
  expect(pilot.movement.rocket.fuel).toBe(fuel)
  step({ pilot: { aim, combat: { grappleHeld: true } } })
  expect(tetherOf(pilot)).toBeUndefined()

  latch(pilot, aim)
  const anchor = tetherOf(pilot)?.point
  expect(anchor).toBeDefined()
  expect(grappleRemaining(pilot)).toBe(1.45)
  pilot.world.entities.set(pilot.id, loadout, pilot.abilities)
  pilot.abilities.slots = ['kickback', 'meteor', 'rail', 'mirror']
  expect(equipAbility(pilot, 'rift', 3)).toBe(true)
  setPracticeAbility(pilot, 3, 'dodgeball')
  setPracticeAbility(pilot, 3, 'grapple' as never)
  expect(equipAbility(pilot, 'grapple' as never, 3)).toBe(false)
  expect(pilot.abilities.slots[3]).toBe('dodgeball')
  step({ pilot: { aim, combat: { grappleHeld: true } } })
  expect(tetherOf(pilot)?.point).toEqual(anchor)
  step()
  expect(solveGrapple(pilot, aim).reason).toBe('Cooldown')
  latch(pilot, aim)
  expect(tetherOf(pilot)).toBeUndefined()
  setPracticeAbilityCooldowns(pilot.world, false)
  latch(pilot, aim)
  expect(tetherOf(pilot)).toBeDefined()
  expect(grappleRemaining(pilot)).toBe(0)
})

it('clears grapple readiness and tether on phase changes, death and Titan conversion', () => {
  const { make, grapple: latch } = stage([floor, wall])
  const pilot = make('pilot', vec())
  latch(pilot)
  const active = snapshotPilot(pilot)
  expect(active.grapple?.readyAt).toBe(pilot.world.tick + 87)
  expect(active.effects.tether).toBeDefined()
  const legacy = structuredClone(active)
  delete legacy.grapple
  legacy.abilities.slots[3] = 'grapple' as never
  Object.assign(legacy.abilities.readyAt, { grapple: active.grapple?.readyAt })
  restorePilot(pilot, legacy)
  expect(snapshotPilot(pilot)).toEqual(active)

  resetForPhase(pilot)
  expect(tetherOf(pilot)).toBeUndefined()
  expect(grappleRemaining(pilot)).toBe(0)

  restorePilot(pilot, active)
  setRole(pilot, 'mech')
  expect(pilot.world.entities.get(pilot.id, grappleControl)).toBeUndefined()
  expect(tetherOf(pilot)).toBeUndefined()
  latch(pilot)
  expect(tetherOf(pilot)).toBeUndefined()
  const titan = snapshotPilot(pilot)
  expect(titan.grapple).toBeUndefined()
  restorePilot(pilot, { ...titan, grapple: active.grapple, effects: active.effects })
  expect(tetherOf(pilot)).toBeUndefined()
  setRole(pilot, 'pilot')
  expect(grappleRemaining(pilot)).toBe(0)
  restorePilot(pilot, active)
  environmentDamage(pilot, 'fall', pilot.vitals.value)
  expect(tetherOf(pilot)).toBeUndefined()
  expect(grappleRemaining(pilot)).toBe(0)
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

it('launches enemies with a giant dodgeball that survives repeated bounces and snapshot restore', () => {
  const reboundWall: StageBox = { center: vec(0, 5, 14.25), size: vec(24, 10, 0.5), tone: 'wall' }
  const { make, step, cast, events } = stage([floor, reboundWall], { x: 18, z: 22 })
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -10))
  equipAbility(caster, 'dodgeball')
  step({}, 90)
  cast(caster, 'dodgeball', { pitch: -0.12 })
  const first = snapshotPilot(caster)
  const entities = snapshotCombatEntities(caster.world)
  expect(entities[0].flight?.style).toMatchObject({ ability: 'dodgeball' })
  clearFlights(caster.world, caster.id)
  restorePilot(caster, first)
  restoreCombatEntities(caster.world, JSON.parse(JSON.stringify(entities)))
  expect(snapshotPilot(caster)).toEqual(first)
  step({}, 5)
  expect(enemy.movement.velocity.z).toBeLessThan(-10)
  expect(enemy.vitals.value).toBe(100)
  expect(length(caster.movement.velocity)).toBe(0)
  const cues = () => events().flatMap(event => event.type === 'ability' && event.ability === 'dodgeball' ? [event] : [])
  expect(cues().filter(event => event.cue === 'impact')).toHaveLength(1)
  step({}, 105)
  const bounces = cues().filter(event => event.cue === 'bounce')
  expect(bounces.filter(event => event.point.y < 0.2).length).toBeGreaterThan(1)
  expect(bounces.some(event => Math.abs(event.point.z + 22) < 0.1)).toBe(true)
  expect(bounces.some(event => Math.abs(event.point.z - 14) < 0.1)).toBe(true)
  expect(flightViews(caster.world, caster.id)).toHaveLength(1)
  step({}, ticks(pilotAbilities.dodgeball.duration))
  expect(flightViews(caster.world, caster.id)).toHaveLength(0)
})

it('rejects Giant Dodgeball when nearby cover leaves no space for the sphere', () => {
  const ceiling: StageBox = { center: vec(0, 3.5, 0), size: vec(28, 1, 28), tone: 'deck' }
  const { make, cast } = stage([floor, ceiling])
  const caster = make('caster', vec())
  equipAbility(caster, 'dodgeball')
  cast(caster, 'dodgeball')
  expect(caster.abilities.rejection?.reason).toBe('Blocked by cover')
  expect(flightViews(caster.world, caster.id)).toHaveLength(0)
  expect(abilityRemaining(caster, 'dodgeball')).toBe(0)
})

it('pulls its caster and a grounded pilot toward the well for two seconds', () => {
  const { make, step, cast } = stage()
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -6))
  equipAbility(caster, 'gravity')
  step({}, 90)
  cast(caster, 'gravity', { pitch: -0.27 })
  const field = pilotView(caster).fields[0]
  expect(field.point.z).toBeLessThan(-1.5)
  expect(field.point.z).toBeGreaterThan(-14)
  step({}, 36)
  expect(caster.movement.position.z).toBeLessThan(-0.02)
  expect(enemy.movement.position.z).toBeGreaterThan(-6.1)
  expect(Math.abs(enemy.movement.position.z + 6)).toBeGreaterThan(0.01)
  step({}, ticks(pilotAbilities.gravity.duration))
  expect(pilotView(caster).fields).toHaveLength(0)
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
  const mark = markOf(b)!
  expect(mark.source).toBe(a.id)
  cast(rival, 'knockdown')
  expect(rival.abilities.rejection?.reason).toBe('Target recovering')
  step({}, mark.at - b.world.tick - 1)
  resetMovement(b.movement, vec(0, 8, -9))
  impulseMovement(b.movement, vec(9, 5))
  step()
  expect(knockedDown(b)).toBe(true)
  expect(b.defense.recovery.reboundUntil).toBeUndefined()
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
  expect(markOf(offCenter)?.source).toBe(a.id)
  expect(knockedDown(centered)).toBe(false)
  a.abilities.readyAt.knockdown = 0
  cast(a, 'knockdown')
  expect(markOf(centered)?.source).toBe(a.id)
  expect(abilityRemaining(a, 'knockdown')).toBe(pilotAbilities.knockdown.cooldown)
})

it('commits Rift on the ground even when aiming down and ends it at cover', () => {
  const { make, step, cast } = stage([floor, wall])
  const caster = make('caster', vec())
  equipAbility(caster, 'rift')
  step({}, 90)
  expect(caster.movement.grounded).toBe(true)
  const aim = { ...idle.aim, pitch: -0.9 }
  const preview = solveCast(caster, 'rift', aim)
  expect(preview.blocked).toBe(true)
  expect(preview.direction.y).toBeCloseTo(0)
  cast(caster, 'rift', aim)
  expect(caster.movement.position.z).toBeCloseTo(0)
  expect(dashOf(caster)).toBeDefined()
  step({}, ticks(pilotAbilities.rift.duration))
  expect(dashOf(caster)).toBeUndefined()
  expect(caster.movement.position.z).toBeCloseTo(preview.to.z, 1)
  expect(caster.abilities.warps).toBe(0)
})

it('slams at the pilot’s feet at base damage when Meteor is cast on the ground', () => {
  const { make, step, cast } = stage()
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -7))
  step({}, 90)
  expect(caster.movement.grounded).toBe(true)
  const preview = solveCast(caster, 'meteor', idle.aim)
  expect(preview.to).toEqual(caster.movement.position)
  expect(preview.damage).toBe(pilotAbilities.meteor.damage)
  cast(caster, 'meteor')
  step()
  expect(enemy.vitals.value).toBe(100 - pilotAbilities.meteor.damage)
  expect(abilityRemaining(caster, 'meteor')).toBeGreaterThan(0)
})

it('damages visible enemies when a Meteor dive lands', () => {
  const { make, step, cast } = stage([floor, { ...wall, center: vec(0, 2, -2) }])
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(2, 0, 0))
  const covered = make('covered', vec(0, 0, -3))
  step({}, 90)
  resetMovement(caster.movement, vec(0, 5))
  cast(caster, 'meteor', { pitch: -1.2 })
  expect(caster.movement.rocket.plunge).toBeGreaterThan(0)
  expect(enemy.vitals.value).toBe(100)
  step({ caster: { aim: { pitch: -1.2 } } }, 40)
  expect(caster.movement.grounded).toBe(true)
  expect(enemy.vitals.value).toBe(73)
  expect(covered.vitals.value).toBe(100)
})

it('scales Meteor damage with distance above the landing surface and caps the bonus', () => {
  function slam(drop: number, floorY = 0) {
    const surface = { ...floor, center: vec(0, floorY - 0.5) }
    const { make, step, cast } = stage([surface])
    const caster = make('caster', vec(0, drop + floorY, 0))
    const aim = { ...idle.aim, pitch: -1.2 }
    const { damage: estimate, to } = solveCast(caster, 'meteor', aim)
    const enemy = make('enemy', plus(to, vec(1)))
    cast(caster, 'meteor', aim)
    step({ caster: { aim } }, 100)
    expect(caster.movement.grounded).toBe(true)
    expect(100 - enemy.vitals.value).toBe(estimate)
    return 100 - enemy.vitals.value
  }

  expect(slam(4)).toBe(25)
  expect(slam(4, 12)).toBe(25)
  expect(slam(12)).toBe(42)
  expect(slam(45)).toBe(pilotAbilities.meteor.maxDamage)
})

it('matches the reticle on open ground and brakes without carrying WASD or entry momentum', () => {
  const { make, step, cast, events } = stage()
  const caster = make('caster', vec(0, 12, 0))
  const aim = { ...idle.aim, pitch: -0.68 }
  const { origin, direction } = aimPose(caster.look.aimRig, caster.movement, caster.movement.position, aim, 0)
  const hit = stageSurface(caster.world.terrain, origin, direction, 32)!
  const target = plus(origin, scale(direction, hit.timeOfImpact))
  const preview = solveCast(caster, 'meteor', aim)
  expect(length(flat(minus(preview.to, target)))).toBeLessThan(0.15)
  expect(solveCast(caster, 'meteor', idle.aim).to.z).toBeLessThan(-20)

  impulseMovement(caster.movement, vec(-40, 9, -15))
  cast(caster, 'meteor', aim)
  const landing = landingOf(caster)!
  expect(caster.movement.velocity.x).toBeGreaterThan(-8)
  let brakeSpeed = Infinity
  while (caster.movement.rocket.plunge > 0) {
    step({ caster: { aim, movement: { wish: vec(-1), boost: true } } })
    if (caster.movement.rocket.plunge > 0) {
      expect(landingOf(caster)).toEqual(landing)
      if (length(flat(minus(caster.movement.position, landing.point))) < 0.5) brakeSpeed = length(flat(caster.movement.velocity))
    }
  }
  expect(brakeSpeed).toBeLessThan(9)
  expect(caster.movement.position).toEqual(landing.point)
  expect(caster.movement.velocity).toEqual(vec())
  expect(events()).toContainEqual(expect.objectContaining({ ability: 'meteor', cue: 'impact', point: landing.point }))
})

it('immediately corrects a Meteor dive with the camera and allows a held-jump rebound', () => {
  const { make, step, cast, events } = stage()
  const caster = make('caster', vec(0, 16, 0))
  const initial = { ...idle.aim, pitch: -0.56 }
  cast(caster, 'meteor', initial)
  step({ caster: { aim: initial } }, 8)
  const first = landingOf(caster)!
  const aim = { ...initial, yaw: -Math.PI / 2, pitch: -0.95 }
  const previous = caster.movement.position
  step({ caster: { aim, movement: { wish: vec(-1) } } })
  const corrected = landingOf(caster)!
  expect(caster.movement.position.x - previous.x).toBeGreaterThan(0.2)
  expect(corrected.point.x).toBeGreaterThan(first.point.x + 4)
  expect(corrected.point.z).toBeGreaterThan(first.point.z + 5)
  while (caster.movement.rocket.plunge > 0) {
    step({ caster: { aim, movement: { jumpHeld: true } } })
  }
  expect(events()).toContainEqual(expect.objectContaining({
    ability: 'meteor', cue: 'impact', point: corrected.point, to: plus(corrected.point, scale(corrected.direction, pilotAbilities.meteor.waveRange)),
  }))
  expect(caster.movement.velocity.y).toBeGreaterThan(8)
})

it('hits through the circular slam and wide forward wave once each, with cover and height limits', () => {
  const { make, step, cast, events } = stage([floor, { ...wall, center: vec(-2.4, 2, -7.2), size: vec(2.2, 4, 0.6) }])
  const caster = make('caster', vec(0, 8, 0))
  const aim = { ...idle.aim, pitch: -1.2 }
  cast(caster, 'meteor', aim)
  const point = landingOf(caster)!.point
  const insideBoth = make('overlap', plus(point, vec(0, 0, -2)))
  const rear = make('rear', plus(point, vec(0, 0, 4.95)))
  const diagonal = make('diagonal', plus(point, vec(5.5, 0, -7)))
  const covered = make('covered', plus(point, vec(-6.3, 0, -7)))
  const side = make('side', plus(point, vec(6.7, 0, -3)))
  const far = make('far', plus(point, vec(0, 0, -10.2)))
  const above = make('above', plus(point, vec(0, 8, -6)))
  while (caster.movement.rocket.plunge > 0) step({ caster: { aim } })
  const hit = events().filter(event => event.type === 'hit')
  expect(hit.map(event => event.target)).toEqual(['diagonal', 'overlap', 'rear'])
  for (const target of [insideBoth, rear, diagonal]) {
    expect(target.vitals.value).toBe(66)
    expect(target.movement.velocity.y).toBeGreaterThan(10)
  }
  for (const target of [covered, side, far, above]) expect(target.vitals.value).toBe(100)
})

it('replays the corrected landing and impact from a serialized multiplayer snapshot', () => {
  const solids = [floor, { ...wall, center: vec(0, 2, -8) }]
  const authoritative = stage(solids)
  const prediction = stage(solids)
  const server = authoritative.make('diver', vec(0, 16, 0))
  const client = prediction.make('diver', vec(0, 16, 0))
  const initial = { ...idle.aim, pitch: -0.67 }
  authoritative.cast(server, 'meteor', initial)
  authoritative.step({ diver: { aim: initial } }, 6)
  restorePilot(client, JSON.parse(JSON.stringify(snapshotPilot(server))))
  expect(JSON.stringify(landingOf(client))).toBe(JSON.stringify(landingOf(server)))
  let seq = 0
  while (server.movement.rocket.plunge > 0) {
    const encoded = encodeInput(++seq, server.world.tick, {
      ...idle, aim: { ...initial, yaw: seq < 9 ? 0.38 : -0.22, pitch: seq < 9 ? -0.91 : -1.18 },
    }, true, server.life.revision)
    const input = decodeInput(JSON.parse(JSON.stringify(encoded)))
    authoritative.step({ diver: input })
    prediction.step({ diver: input })
    expect(snapshotPilot(client).movement).toEqual(snapshotPilot(server).movement)
    expect(JSON.stringify(landingOf(client))).toBe(JSON.stringify(landingOf(server)))
  }
  const isImpact = (event: ReturnType<typeof authoritative.events>[number]) =>
    event.type === 'ability' && event.ability === 'meteor' && event.cue === 'impact'
  expect(authoritative.events().filter(isImpact)).toHaveLength(1)
  expect(prediction.events().filter(isImpact)).toEqual(authoritative.events().filter(isImpact))
})

it('reflects a scripted flight and assigns the redirected shot to the defending pilot', () => {
  const { make, step, cast, events } = stage()
  const pilot = make('pilot', vec())
  const mech = make('mech', vec(0, 0, -12), Math.PI, true)
  equipAbility(pilot, 'mirror')
  step({}, 90)
  const from = vec(0, 0.8, -12)
  const to = vec(0, 0.9, 0)
  launchFlight(mech, from, unit(minus(to, from)), { speed: 16, radius: 0.16, range: 28, fixedTrajectory: true,
    blast: { radius: 4.8, damage: 55, impulse: 7, terrainStress: 110, cue: 'launcher' } },
    { kind: 'launcher' }, { from, to, start: mech.world.tick, duration: ticks(0.75) })
  step({}, 30)
  cast(pilot, 'mirror')
  step({}, 13)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', cue: 'reflect', source: 'pilot' }))
  expect(flightViews(mech.world, mech.id).filter(projectile => projectile.kind === 'launcher')[0]?.owner).toBe('pilot')
  expect(mech.world.entities.values(arcPath)).toHaveLength(0)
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
  expect(markOf(b)).toBeUndefined()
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
  expect(markOf(b)).toBeDefined()
  environmentDamage(a, 'fall', 100)
  step()
  expect(markOf(b)).toBeUndefined()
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
  step({}, ticks(pilotLaunch.recovery))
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
  expect(ammoRemaining(defender)).toBe(currentWeapon(defender).magazine)
  expect(defender.defense.guard.readyAt - defender.world.tick).toBe(ticks(parryTuning.cooldown - parryTuning.active))
  step({ guard: { combat: { fire: true } } }, ticks(parryTuning.whiffDuration - parryTuning.active))
  expect(ammoRemaining(defender)).toBeLessThan(currentWeapon(defender).magazine)
})

it('interrupts a telegraphed heavy windup on a light sword hit without starting launch recovery', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  const target = make('target', vec(0, 0, -2.5))
  const hold = { combat: { melee: true } }
  step({ target: hold }, ticks(swordTuning.heavyCue) + 1)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', source: target.id, attack: 'heavy' }))
  const windup = target.swordControl.meleeSince
  step({ attacker: { combat: { fire: true } }, target: hold })
  expect(target.vitals.value).toBeLessThan(100)
  expect(target.swordControl.meleeSince).toBe(windup)
  const afterShot = target.vitals.value
  step({ attacker: { combat: { meleePressed: true } }, target: hold })
  step({ target: hold }, ticks(swordTuning.lightWindup) - 1)
  step({ target: { combat: { melee: true, dashPressed: true } } })
  expect(target.vitals.value).toBeCloseTo(afterShot - swordTuning.damage)
  expect(target.swordControl.meleeSince).toBe(0)
  expect(target.defense.attackLockUntil).toBe(0)
  expect(target.defense.recovery.resistUntil).toBe(0)
  expect(recovering(target)).toBe(false)
  expect(dashState(target)).toEqual({ readyAt: 0 })
  step({ target: hold }, ticks(swordTuning.heavyWindup))
  expect(events()).not.toContainEqual(expect.objectContaining({ type: 'melee', source: target.id }))
  expect(attacker.vitals.value).toBe(100)
})

it('resolves both captured sword contacts even when one launch stops the other swing', () => {
  const { make, step } = stage()
  const light = make('light', vec(0, 0, -2.6), Math.PI)
  const heavy = make('heavy', vec())
  const hold = { combat: { melee: true } }
  step({ heavy: hold }, ticks(swordTuning.heavyWindup) - ticks(swordTuning.lightWindup))
  step({ heavy: hold, light: { combat: { meleePressed: true } } })
  step({ heavy: hold }, ticks(swordTuning.lightWindup))
  expect(light.vitals.value).toBe(100 - swordTuning.heavyDamage)
  expect(heavy.vitals.value).toBe(100 - swordTuning.damage)
  expect(light.swordControl.swordSwing).toBeUndefined()
})

it('stops a parried heavy from hitting on later active ticks and delays its gunfire', () => {
  const { make, step, events } = stage()
  const a = make('a', vec())
  const b = make('b', vec(0, 0, -3.6))
  step({ a: { combat: { melee: true, meleePressed: true } } }, ticks(swordTuning.heavyWindup))
  step({ a: { combat: { melee: true, fire: true } }, b: { combat: { parryPressed: true } } })
  expect(snapshotPilot(a).swordControl.swordSwing).toBeUndefined()
  expect(ammoRemaining(a)).toBe(currentWeapon(a).magazine)
  expect(b.vitals.value).toBe(100)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'parry', source: 'b', attacker: 'a', heavy: true }))
  expect(a.defense.attackLockUntil).toBe(a.world.tick + ticks(parryTuning.attackerLockout))
  step({ a: { combat: { melee: true, fire: true } } }, 13)
  expect(b.vitals.value).toBe(100)
  expect(ammoRemaining(a)).toBe(currentWeapon(a).magazine)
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
    expect(Math.sign(a.look.aimRig.shoulder)).toBe(shoulder)
    const preview = solveCast(a, 'rail', { ...idle.aim, shoulder })
    expect(preview.blocked).toBe(true)
    expect(preview.to.z).toBeCloseTo(-3.3, 1)
  }
  cast(a, 'rail')
  step({ a: { aim: { yaw: 0.27 } } }, ticks(pilotAbilities.rail.windup - pilotAbilities.rail.lockTime))
  const locked = chargeOf(a)!
  const direction = locked.direction
  expect(direction.x).toBeLessThan(-0.1)
  step({ a: { aim: { yaw: -0.4 } } }, 1)
  expect(chargeOf(a)?.direction).toEqual(direction)
  step({}, 20)
  expect(a.abilities.stats.terrain).toBe(1)
  expect(a.abilities.stats.misses).toBe(1)
})

it('casts Arc Shot along a terrain-clipped preview and confirms one world impact', () => {
  const cover = { ...wall, center: vec(0, 2, -18) }
  const { make, step, cast, events } = stage([floor, cover])
  const caster = make('caster', vec())
  equipAbility(caster, 'arcShot')
  step({}, 60)
  const aim = { ...idle.aim, pitch: -0.19 }
  step({ caster: { aim } }, 15)
  const preview = solveCast(caster, 'arcShot', aim)
  expect(preview.normal).toBeDefined()
  expect(preview.path?.length).toBeGreaterThan(10)
  cast(caster, 'arcShot', aim)
  step({}, 90)
  const beats = events().filter(event => event.type === 'flight')
  expect(beats.map(event => event.beat)).toEqual(['launch', 'terrain'])
  expect(beats[1].flightId).toBe(beats[0].flightId)
  expect(length(minus(beats[1].point, preview.to))).toBeLessThan(0.04)
  expect(flightViews(caster.world, caster.id)).toHaveLength(0)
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
  const pad = pilotView(caster).pads[0]
  expect(pad.normal.y).toBeGreaterThan(0.9)
  resetMovement(rider.movement, vec(pad.point.x, 1.6, pad.point.z))
  impulseMovement(rider.movement, vec(0, -16))
  step({}, 7)
  expect(rider.movement.velocity.y).toBeGreaterThan(10)
  expect(events().filter(event => event.type === 'ability' && event.ability === 'bouncePad' && event.cue === 'bounce')).toHaveLength(1)
  step({}, ticks(pilotAbilities.bouncePad.duration))
  expect(pilotView(caster).pads).toHaveLength(0)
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

it.each([
  ['stationary', vec(), 0],
  ['sideways', vec(24), 0],
  ['backwards', vec(0, 0, 24), 0],
  ['at threshold', vec(0, 0, -4), 0],
  ['partway to cap', vec(0, 0, -14), 0.5],
  ['at cap', vec(0, 0, -24), 1],
  ['above cap', vec(0, 0, -30), 1],
] as const)('scales light lunge displacement with %s approach while carrying velocity', (_, velocity, momentum) => {
  const { make, step } = stage()
  const pilot = make('pilot', vec(0, 10))
  step({ pilot: { combat: { meleePressed: true }, aim: { pitch: 0.5 } } })
  step({}, ticks(swordTuning.lightWindup) - 1)
  expect(pilot.swordControl.swordSwing?.momentum).toBeUndefined()
  const before = pilot.movement.position
  pilot.movement.velocity = velocity
  step()
  expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(momentum)
  expect(pilot.movement.velocity.z).toBeCloseTo(velocity.z)
  expect(before.z - pilot.movement.position.z + pilot.movement.velocity.z * TICK)
    .toBeCloseTo(swordTuning.lunge * 0.72 * (1 + momentum * swordMomentum.light.lungeBonus))
})

it('captures grapple release speed at heavy activation and replays the lunge across snapshots', () => {
  const anchor: StageBox = { center: vec(0, 10, -32), size: vec(20, 18, 1), tone: 'wall' }
  const live = stage([floor, anchor])
  const pilot = live.make('pilot', vec(0, 10))
  const copy = spawnPilot(createCombatWorld([floor, anchor], { prediction: true }), pilot.spawn.position, { id: pilot.id })
  arenas.push(copy)
  live.grapple(pilot)
  live.step({ pilot: { combat: { grappleHeld: true } } }, 12)
  expect(tetherOf(pilot)).toBeDefined()
  const hold = { combat: { melee: true, grappleHeld: true } }
  live.step({ pilot: { combat: { ...hold.combat, meleePressed: true } } })
  expect(tetherOf(pilot)).toBeDefined()
  live.step({ pilot: hold }, ticks(swordTuning.heavyWindup) - 1)
  expect(tetherOf(pilot)).toBeDefined()
  expect(pilot.swordControl.swordSwing).toBeUndefined()
  restorePilot(copy, JSON.parse(JSON.stringify(pilotSnapshotView(pilot))))

  const pitch = 0.3
  const direction = vec(0, Math.sin(pitch), -Math.cos(pitch))
  const velocity = pilot.movement.velocity
  const expected = Math.min(1, Math.max(0, (dot(direction, velocity) - swordMomentum.minimumSpeed)
    / (swordMomentum.fullBonusSpeed - swordMomentum.minimumSpeed)))
  expect(expected).toBeGreaterThan(0)
  const release = { aim: { ...idle.aim, pitch }, movement: { ...idle.movement, boost: true },
    combat: { ...idle.combat, melee: true, grappleReleased: true } }
  const before = pilot.movement.position
  stepPilot(pilot, release)
  stepPilot(copy, release)
  expect(tetherOf(pilot)).toBeUndefined()
  expect(pilot.movement.rocket.boosting).toBe(false)
  expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(expected)
  const lunge = minus(minus(pilot.movement.position, before), scale(pilot.movement.velocity, TICK))
  expect(dot(lunge, direction)).toBeCloseTo(swordTuning.heavyLunge * (1 + expected * swordMomentum.heavy.lungeBonus))
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))

  restorePilot(copy, JSON.parse(JSON.stringify(pilotSnapshotView(pilot))))
  const turn = { ...idle, aim: { ...idle.aim, yaw: 1 } }
  for (let i = 1; i < swordTuning.heavyLungeTicks; i++) {
    stepPilot(pilot, turn)
    stepPilot(copy, turn)
    expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(expected)
    expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  }
})

it('allows one timed rebound during a launch and keeps the pilot steerable at exit', () => {
  const { make, step, cast, events } = stage([floor, wall])
  const caster = make('caster', vec())
  const target = make('target', vec(0, 0, -3))
  step({}, 30)
  cast(caster, 'kickback')
  step({ target: { movement: { jump: true, jumpHeld: true } } })
  step({}, 5)
  expect(target.movement.velocity.z).toBeGreaterThan(6)
  expect(target.defense.recovery.reboundUntil).toBeUndefined()
  expect(events().filter(event => event.type === 'rebound')).toHaveLength(1)
  step({ target: { movement: { boost: true, wish: vec(1) } } }, 17)
  expect(recovering(target)).toBe(false)
  expect(target.movement.velocity.x).toBeGreaterThan(2)
  expect(events().filter(event => event.type === 'rebound')).toHaveLength(1)
})

it.each([
  ['grounded with no direction', true, vec(), vec(0, 0, -1)],
  ['airborne with no direction', false, vec(), vec(0, Math.sin(0.6), -Math.cos(0.6))],
  ['airborne strafe', false, vec(1), vec(1)],
  ['airborne reverse', false, vec(0, 0, 1), vec(0, -Math.sin(0.6), Math.cos(0.6))],
  ['airborne diagonal', false, vec(1, 0, -1), unit(vec(1, Math.sin(0.6), -Math.cos(0.6)))],
] as const)('applies a normalized ordinary burst %s', (_, grounded, wish, heading) => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec(0, grounded ? 0 : 12))
  const control = make('control', vec(8, grounded ? 0 : 12))
  pilot.movement.velocity = control.movement.velocity = vec()
  const input = { aim: { pitch: 0.6 }, movement: { wish } }
  const { capacity, refuelDelay } = pilot.movement.tuning.rocket
  const before = pilot.movement.position
  step({ pilot: { ...input, combat: { dashPressed: true } }, control: input })
  const dash = events().find(event => event.type === 'dash')!
  expect(dash.empowered).toBe(false)
  expect(dot(dash.direction, heading)).toBeCloseTo(1)
  expect(dot(minus(pilot.movement.position, before), heading)).toBeGreaterThan(0.23)
  const delta = minus(pilot.movement.velocity, control.movement.velocity)
  expect(dot(delta, heading)).toBeCloseTo(pilotDash.burstSpeed)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(capacity * (1 - pilotDash.fuelFraction))
  expect(pilot.movement.rocket.refuelIn).toBe(refuelDelay)
})

it('retains lateral momentum and accounts for dash fuel before sustained jet fuel', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec(0, 20))
  const control = make('control', vec(15, 20))
  const dash = dashState(pilot)!
  const { capacity, consumption } = pilot.movement.tuning.rocket
  pilot.movement.velocity = control.movement.velocity = vec(10, 0, 12)
  const boost = { movement: { boost: true } }
  step({ pilot: { ...boost, combat: { dashPressed: true } }, control: boost })
  expect(pilot.movement.velocity.x).toBeCloseTo(control.movement.velocity.x)
  expect(pilot.movement.velocity.z).toBeCloseTo(control.movement.velocity.z * pilotDash.opposingRetention - pilotDash.burstSpeed)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(capacity * (1 - pilotDash.fuelFraction) - TICK * consumption)
  const readyAt = dash.readyAt
  expect(readyAt).toBe(pilot.world.tick + pilotDash.rearmTicks)
  step({ pilot: { combat: { dashPressed: true } } })
  expect(dash.readyAt).toBe(readyAt)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)

  step({}, readyAt - pilot.world.tick - 1)
  pilot.movement.rocket.fuel = capacity * pilotDash.fuelFraction - 0.01
  step({ pilot: { combat: { dashPressed: true } } })
  expect(dash.readyAt).toBe(readyAt)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(capacity * pilotDash.fuelFraction - 0.01)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)
  pilot.movement.rocket.fuel = capacity * pilotDash.fuelFraction
  step({ pilot: { ...boost, combat: { dashPressed: true } } })
  expect(pilot.movement.rocket.fuel).toBe(0)
  expect(pilot.movement.rocket.boosting).toBe(false)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(2)
})

it('clips an ordinary dash against terrain and keeps Wrong Way a separate movement action', () => {
  const cover = { ...wall, center: vec(0, 2, -0.72), size: vec(12, 6, 0.1) }
  const { make, step, cast, events } = stage([floor, cover])
  const pilot = make('pilot', vec())
  expect(equipAbility(pilot, 'rift', 0)).toBe(true)
  const slot = pilot.abilities.slots.indexOf('rift')
  step({ pilot: { combat: { dashPressed: true, abilitySlot: slot }, aim: { yaw: Math.PI / 2 } } })
  expect(dashOf(pilot)).toBeUndefined()
  expect(pilot.abilities.rejection?.reason).toBe('Action in progress')
  expect(abilityRemaining(pilot, 'rift')).toBe(0)
  step({}, pilotDash.rearmTicks)
  resetMovement(pilot.movement, pilot.spawn.position)
  pilot.movement.velocity = vec(0, 0, -45)
  step({ pilot: { combat: { dashPressed: true } } })
  expect(pilot.movement.position.z - pilot.movement.tuning.radius).toBeGreaterThan(cover.center.z + 0.05 - 0.01)
  expect(pilot.movement.velocity.z).toBeGreaterThan(-1)
  resetMovement(pilot.movement, vec(-12, 1, 0))
  cast(pilot, 'rift', { yaw: Math.PI / 2 })
  expect(dashOf(pilot)).toBeDefined()
  step({}, pilotDash.rearmTicks)
  expect(dashOf(pilot)).toBeDefined()
  const fuel = pilot.movement.rocket.fuel
  step({ pilot: { combat: { dashPressed: true } } })
  expect(dashOf(pilot)).toBeDefined()
  expect(pilot.movement.rocket.fuel).toBe(fuel)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(2)
})

it('keeps a light swing active through jet, Grapple, dash and sliding', () => {
  const { make, step, events } = stage([floor, { ...wall, center: vec(0, 4, -25) }])
  const pilot = make('pilot', vec(0, 3))
  const slider = make('slider', vec(10))
  slider.movement.velocity = vec(0, 0, -18)
  const held = { movement: { boost: true }, combat: { grappleHeld: true } }
  const slide = { movement: { crouch: true } }
  step({ pilot: { ...held, combat: { ...held.combat, meleePressed: true, grapplePressed: true } },
    slider: { ...slide, combat: { meleePressed: true } } })
  step({ pilot: held, slider: slide }, ticks(swordTuning.lightWindup))
  expect(tetherOf(pilot)).toBeDefined()
  expect(pilot.movement.rocket.boosting).toBe(true)
  const swing = pilot.swordControl.swordSwing
  expect(swing?.momentum).toBeDefined()
  expect(slider.swordControl.swordSwing?.momentum).toBeGreaterThan(0)
  expect(slider.movement.sliding).toBe(true)
  step({ pilot: { ...held, combat: { ...held.combat, dashPressed: true } } })
  expect(tetherOf(pilot)).toBeDefined()
  expect(pilot.movement.rocket.boosting).toBe(true)
  expect(pilot.swordControl.swordSwing).toBe(swing)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)
})

it('grants one pursuit for simultaneous parries and lets Grapple attach during recovery', () => {
  const { make, step, events } = stage([floor, { ...wall, center: vec(0, 2, -16) }])
  const pilot = make('pilot', vec())
  const first = make('first', vec(-0.3, 0, -2), Math.PI)
  const second = make('second', vec(0.3, 0, -2), Math.PI)
  step({}, 10)
  step({ first: { combat: { meleePressed: true } }, second: { combat: { meleePressed: true } } })
  step({}, ticks(swordTuning.lightWindup) - 2)
  step({ pilot: { combat: { dashPressed: true }, movement: { wish: vec(0, 0, 1) } } })
  step({ pilot: { combat: { parryPressed: true }, movement: { boost: true } } })
  expect(events().filter(event => event.type === 'parry')).toHaveLength(2)
  const dash = dashState(pilot)!
  expect(dash.pursuit).toMatchObject({ grantedAt: pilot.world.tick })
  expect(pilot.movement.rocket.boosting).toBe(false)
  const guard = { ...pilot.defense.guard }
  const fuel = pilot.movement.rocket.fuel
  const grapple = { grappleHeld: true, grapplePressed: true }
  step({ pilot: { combat: grapple } })
  expect(tetherOf(pilot)).toBeDefined()
  expect(pilot.movement.rocket.fuel).toBe(fuel)
  expect(pilot.world.tick).toBeLessThan(dash.readyAt)
  pilot.movement.rocket.fuel = 0
  step({ pilot: { combat: { grappleHeld: true, dashPressed: true } } })
  expect(dash.pursuit).toBeDefined()
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)

  pilot.movement.rocket.fuel = fuel
  step({ pilot: { combat: { grappleHeld: true, dashPressed: true }, movement: { wish: vec(0, 0, 1) } } })
  expect(tetherOf(pilot)).toBeDefined()
  expect(dash.pursuit).toBeUndefined()
  expect(dash.commitment).toBeUndefined()
  expect(pilot.movement.rocket.fuel).toBeCloseTo(fuel - pilot.movement.tuning.rocket.capacity * pilotDash.pursuitFuelFraction)
  expect(pilot.defense.guard).toEqual(guard)
  const bursts = events().filter(event => event.type === 'dash')
  expect(bursts).toMatchObject([{ empowered: false }, { empowered: true }])
  expect(bursts[1].direction.z).toBeCloseTo(1)
  expect(pilot.movement.velocity.z).toBeGreaterThan(pilotDash.pursuitBurstSpeed)
})

it('keeps a parry pursuit after movement recovery and clears it when another guard starts', () => {
  for (const newGuard of [false, true]) {
    const { make, step, events } = stage()
    const pilot = make('pilot', vec())
    make('attacker', vec(0, 0, -2), Math.PI)
    step({ pilot: { combat: { parryPressed: true } }, attacker: { combat: { meleePressed: true } } })
    step({}, ticks(swordTuning.lightWindup))
    const dash = dashState(pilot)!
    expect(dash.pursuit).toBeDefined()
    step({}, dash.commitment!.until - pilot.world.tick)
    expect(dash.commitment).toBeUndefined()
    expect(dash.pursuit).toBeDefined()
    step({ pilot: { combat: { dashPressed: true, parryPressed: newGuard } } })
    expect(dash.pursuit).toBeUndefined()
    expect(events().filter(event => event.type === 'dash')).toHaveLength(newGuard ? 0 : 1)
    if (!newGuard) continue

    const fuel = pilot.movement.rocket.fuel
    step({ pilot: { movement: { boost: true }, combat: { dashPressed: true } } })
    expect(pilot.movement.rocket.boosting).toBe(false)
    expect(pilot.movement.rocket.fuel).toBe(fuel)
    step({ pilot: { movement: { boost: true } } }, dash.commitment!.until - pilot.world.tick)
    expect(pilot.movement.rocket.boosting).toBe(true)
    expect(events().some(event => event.type === 'dash')).toBe(false)
  }
})

it('blocks dash and jet at heavy commitment and through the whiff while Grapple stays attached', () => {
  const { make, step, events } = stage([floor, { ...wall, center: vec(0, 2, -45) }])
  const pilot = make('pilot', vec())
  step({}, 10)
  const hold = { movement: { boost: true }, combat: { melee: true, grappleHeld: true } }
  step({ pilot: { ...hold, combat: { ...hold.combat, meleePressed: true } } })
  expect(pilot.movement.rocket.boosting).toBe(true)
  step({ pilot: hold }, ticks(swordTuning.heavyCue))
  expect(pilot.movement.rocket.boosting).toBe(false)
  step({ pilot: { ...hold, combat: { ...hold.combat, dashPressed: true } } })
  step({ pilot: hold }, ticks(swordTuning.heavyWindup) + ticks(swordTuning.heavyActive) - ticks(swordTuning.heavyCue) - 1)
  expect(pilot.swordControl.swordSwing).toBeUndefined()
  expect(dashState(pilot)?.pursuit).toBeUndefined()
  const fuel = pilot.movement.rocket.fuel
  step({ pilot: { combat: { dashPressed: true, grapplePressed: true, grappleHeld: true }, movement: { boost: true } } })
  expect(pilot.movement.rocket.boosting).toBe(false)
  expect(tetherOf(pilot)).toBeDefined()
  expect(pilot.movement.rocket.fuel).toBeGreaterThanOrEqual(fuel)
  expect(events().some(event => event.type === 'dash')).toBe(false)
})

it('restores steering for fuel while leaving launch velocity, resistance and rebound eligibility', () => {
  const { make, step } = stage()
  const launcher = make('launcher', vec())
  const pilot = make('pilot', vec(0, 6, -5))
  const cause = { kind: 'actor', source: launcher.id } as const
  impulseBody(pilot.world, pilot.id, { vector: vec(0, 2, -18), strong: true, cause })
  const { until, resistUntil, reboundUntil } = pilot.defense.recovery
  const wish = vec(1)
  step({ pilot: { movement: { wish, boost: true }, combat: { dashPressed: true } } })
  expect(pilot.defense.recovery.until).toBe(until)
  expect(dashState(pilot)?.readyAt).toBe(0)
  const fuel = pilot.movement.rocket.fuel
  const carried = pilot.movement.velocity
  step({ pilot: { movement: { wish, boost: true, boostPressed: true }, combat: { dashPressed: true } } })
  expect(recovering(pilot)).toBe(false)
  expect(pilot.movement.rocket.boosting).toBe(false)
  expect(dashState(pilot)?.readyAt).toBe(0)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(fuel - pilot.movement.tuning.rocket.capacity * pilotLaunch.emergencyFuelFraction)
  const accelerated = plus(flat(carried), scale(wish, pilot.movement.tuning.airAcceleration * TICK))
  const expected = scale(unit(accelerated), length(flat(carried)))
  expect(pilot.movement.velocity.z).toBeCloseTo(expected.z)
  expect(pilot.movement.velocity.x).toBeCloseTo(expected.x)
  expect(pilot.defense.recovery).toMatchObject({ resistUntil, reboundUntil })

  impulseBody(pilot.world, pilot.id, { vector: vec(0, 0, -10), strong: true, cause })
  expect(pilot.defense.recovery).toMatchObject({ until: pilot.world.tick, resistUntil, reboundUntil })
  expect(pilot.defense.recovery.impulseUsed).toBeCloseTo(10 * launchTuning.repeatedScale / pilot.movement.tuning.mass)
})

it.each(['held', 'early', 'slow', 'floor', 'armed'] as const)('routes %s jump input through rebound timing and geometry', mode => {
  const live = stage([floor, wall])
  const caster = live.make('caster', vec(7))
  const pilot = live.make('pilot', vec(0, 1, -0.5))
  const cause = { kind: 'actor', source: caster.id } as const
  impulseBody(pilot.world, pilot.id, { vector: vec(0, 0, -18), strong: true, cause })
  const jump = { jump: true, jumpHeld: true }
  const hold = { jumpHeld: true }
  live.step({ pilot: { movement: mode === 'early' ? jump : hold } })
  if (mode === 'early') live.step({ pilot: { movement: hold } }, pilotWallRebound.bufferTicks - 1)
  if (mode === 'armed') live.step({ pilot: { movement: jump } })
  resetMovement(pilot.movement, mode === 'floor' ? vec(0, 0.15) : vec(0, 2, -3.25))
  pilot.movement.velocity = mode === 'floor' ? vec(0, -18) : vec(0, 0, mode === 'slow' ? -9 : -18)
  const copy = spawnPilot(createCombatWorld([floor, wall], { prediction: true }), pilot.spawn.position, { id: pilot.id })
  arenas.push(copy)
  const movement = { ...idle.movement, ...(mode === 'slow' || mode === 'floor' ? jump : hold) }
  restorePilot(copy, snapshotPilot(pilot))
  live.step({ pilot: { movement } })
  stepPilot(copy, { ...idle, movement })
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  const rebounds = () => live.events().filter(event => event.type === 'rebound')
  expect(rebounds()).toHaveLength(mode === 'armed' ? 1 : 0)
  if (mode === 'armed') {
    expect(pilot.movement.velocity.z).toBeCloseTo(18 * pilotWallRebound.restitution)
    expect(pilot.defense.recovery.reboundUntil).toBeUndefined()
    resetMovement(pilot.movement, vec(0, 2, -3.25))
    pilot.movement.velocity = vec(0, 0, -18)
    live.step({ pilot: { movement: hold } })
    expect(rebounds()).toHaveLength(1)
  }
})

it('rebounds along only one normal when a launch hits a corner', () => {
  const side = { ...wall, center: vec(-4, 2), size: vec(0.5, 6, 12) }
  const { make, step, events } = stage([floor, wall, side])
  const caster = make('caster', vec(7))
  const pilot = make('pilot', vec(-3.22, 2, -3.22))
  impulseBody(pilot.world, pilot.id, { vector: vec(-16, 0, -16), strong: true, cause: { kind: 'actor', source: caster.id } })
  step({ pilot: { movement: { jump: true } } })
  expect(events().filter(event => event.type === 'rebound')).toHaveLength(1)
  const { x, z } = pilot.movement.velocity
  expect(Math.max(x, z)).toBeGreaterThan(8)
  expect(Math.min(x, z)).toBeLessThan(0.01)
})

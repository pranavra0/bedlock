import { equipment, equipmentIds } from '../../content/combat/equipment'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities } from '../../content/abilities/pilot'
import { firmware, hardware } from '../../content/combat/modifications'
import { pilotMovement } from '../movement/pilot'
import { launchTuning, pilotLaunch, pilotDash } from '../../content/combat/pilot'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import { launcherFlight, swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { length, plus, unit, vec, type Vec3 } from '../movement/math'
import { resetMovement } from '../movement/motor'
import { TICK } from '../movement/tuning'
import { type StageBox } from '../physics/stage'
import { contactSphere, health, lifetime, motion, ownership, transform } from './components'
import { createCombatWorld, disposeCombatWorld, removePilot, spawnPilot, stepCombat, stepPilot, type CombatWorld } from './world'
import { addBody, impulseBody, queueImpulse, reflectSurface, resolveSpatialImpulses, spawnForceField, swordResponse } from './spatial'
import { flight, terminalGuidance } from './flight-components'
import { advanceFlights, launchFlight, spawnFlight } from './projectiles'
import { addGuidanceTarget } from './guidance'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import type { ArenaInput } from './combat-input'
import { setPracticeCards } from './practice'
import { pilotView } from './presentation'
import { createVitals, isDead, ticks } from './rules'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { tetherOf } from './effects'
import { freshRecovery, dashState, healthImpulseMultiplier, prepareWallRebound } from './recovery'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { resetForPhase, respawn, setRole } from './combatant'
import { chestPoint } from './aim'
import { spawnDummy } from './practice-targets'
import { installModification } from './modifications'
import { solveCast } from './casting'

const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(120, 1, 120), tone: 'floor' }
const forward = vec(0, 0, -1)
const idle: ArenaInput = {
  movement: { wish: vec(), facing: forward, jump: false, crouch: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  combat: { fire: false, reload: false, melee: false, meleePressed: false },
}

const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function arena(options?: Parameters<typeof createCombatWorld>[1], solids: readonly StageBox[] = []) {
  const world = createCombatWorld([floor, ...solids], options)
  worlds.push(world)
  return world
}

function testBody(world: CombatWorld, id: string, position: Vec3, mass = 1) {
  world.entities.create(id)
  addBody(world, id, { position }, { velocity: vec() }, { mass })
  return world.entities.get(id, motion)!
}

function cast(pilot: ReturnType<typeof spawnPilot>, ability: Exclude<keyof typeof pilotAbilities, 'grapple'>, pitch = 0) {
  setPracticeCards(pilot, [equipmentIds.find(id => equipment[id].sacrifice === ability)!])
  stepPilot(pilot, { ...idle, aim: { ...idle.aim, pitch }, combat: { ...idle.combat, castCard: true, cardId: pilot.weaponControl.arsenal.cards[0].id } })
  expect(pilot.abilities.rejection).toBeUndefined()
}

it.each([false, true])('uses one sword sample across prop and pilot contacts (heavy: %s)', heavy => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10), { id: 'attacker' })
  const victim = spawnPilot(world, vec(10, 10), { id: 'victim' })
  const windup = { ...idle, combat: { ...idle.combat, melee: heavy } }
  stepPilot(pilot, { ...windup, combat: { ...windup.combat, meleePressed: true } })
  for (let i = 1; i < ticks(heavy ? swordTuning.heavyWindup : swordTuning.lightWindup); i++) stepPilot(pilot, windup)

  const prop = testBody(world, 'test prop', plus(chestPoint(pilot.movement), vec(0, 0, -2)), 2)
  const propVitals = createVitals()
  addPropHurtbox(world, 'test prop', [{ center: vec(), shape: sphereShape(0.25) }], propVitals)
  pilot.movement.velocity = vec(0, 0, -14)
  stepPilot(pilot, windup)
  const damage = heavy ? swordTuning.heavyDamage : swordTuning.damage
  const { impulseBonus } = heavy ? swordMomentum.heavy : swordMomentum.light
  const push = (heavy ? swordTuning.heavyPush : swordTuning.lightPush) * (1 + 0.5 * impulseBonus)
  expect(propVitals.value).toBe(100 - damage)
  expect(length(prop.velocity)).toBeCloseTo(push / 2)
  expect(dashState(pilot)?.pursuit).toBeUndefined()

  pilot.movement.velocity = vec()
  resetMovement(victim.movement, plus(pilot.movement.position, vec(0, 0, -2)))
  stepPilot(pilot, idle)
  expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(0.5)
  expect(propVitals.value).toBe(100 - damage)
  expect(victim.vitals.value).toBe(100 - damage)
  if (heavy) expect(dashState(pilot)?.pursuit).toMatchObject({ grantedAt: world.tick })
  else expect(dashState(pilot)?.pursuit).toBeUndefined()
  expect(length(victim.movement.velocity)).toBeCloseTo(Math.min(launchTuning.maximumImpulse,
    push * (1 + 0.6 * damage / 100) / victim.movement.tuning.mass))
  expect(victim.defense.recovery.until > world.tick).toBe(heavy)
})

const dashPress = { ...idle, combat: { ...idle.combat, dashPressed: true, actionSequence: 43 } }
const holdHeavy = { ...idle, combat: { ...idle.combat, melee: true } }

it.each(['hit', 'whiff', 'expired', 'inactive'] as const)('replays an early heavy pursuit request (%s)', scenario => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10))
  const copy = spawnPilot(arena({ prediction: true }), pilot.spawn.position)
  const victim = scenario === 'whiff' ? undefined : spawnPilot(world, vec(20, 10), { id: 'target' })
  if (victim) victim.vitals.value = swordTuning.heavyDamage
  stepPilot(pilot, { ...holdHeavy, combat: { ...holdHeavy.combat, meleePressed: true } })
  const lead = pilotDash.bufferTicks + (scenario === 'expired' ? 1 : 0)
  for (let i = 1; i < ticks(swordTuning.heavyWindup) - lead; i++) stepPilot(pilot, holdHeavy)
  stepPilot(pilot, { ...dashPress, combat: { ...dashPress.combat, melee: true } })
  expect(dashState(pilot)?.pending?.sequence).toBe(43)
  for (let i = 1; i < lead; i++) stepPilot(pilot, holdHeavy)
  if (victim) resetMovement(victim.movement, plus(pilot.movement.position, vec(0, 0, -2.5)))
  restorePilot(copy, snapshotPilot(pilot))
  stepPilot(pilot, holdHeavy)
  stepPilot(copy, holdHeavy)
  expect(dashState(copy)?.pursuit).toBeUndefined()
  if (victim) {
    expect(isDead(victim.vitals)).toBe(true)
    expect(dashState(pilot)?.pursuit).toMatchObject({ grantedAt: world.tick, expiresAt: world.tick + 1 + pilotDash.pursuitTicks })
  } else expect(dashState(pilot)?.pursuit).toBeUndefined()
  const before = snapshotPilot(pilot)
  const combat = scenario === 'inactive' ? { ...idle, active: false } : idle
  restorePilot(copy, before)
  stepPilot(pilot, combat)
  stepPilot(copy, combat)
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  const events = world.events.filter(({ event }) => event.type === 'dash')
  expect(events).toHaveLength(scenario === 'hit' ? 1 : 0)
  if (scenario === 'hit') {
    expect(events[0].event).toMatchObject({ empowered: true, actionId: 43 })
    expect(events[0].tick).toBe(before.tick + 1)
    expect(pilot.movement.rocket.fuel).toBeCloseTo(pilot.movement.tuning.rocket.capacity * (1 - pilotDash.pursuitFuelFraction))
    expect(pilot.swordControl.swordSwing).toBeUndefined()
    expect(dashState(pilot)?.commitment).toBeUndefined()
    expect(dashState(pilot)?.pursuit).toBeUndefined()
  } else expect(pilot.movement.rocket.fuel).toBe(pilot.movement.tuning.rocket.capacity)
  expect(pilot.swordControl.meleeAt).toBe(before.swordControl.meleeAt)
})

it('keeps a single pursuit through later heavy contacts, and clears dash state at life, role and phase boundaries', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10))
  const second = spawnPilot(world, vec(30, 10), { id: 'second' })
  stepPilot(pilot, { ...holdHeavy, combat: { ...holdHeavy.combat, meleePressed: true } })
  for (let i = 1; i < ticks(swordTuning.heavyWindup); i++) stepPilot(pilot, holdHeavy)
  const first = spawnDummy(world, { id: 'first', position: plus(pilot.movement.position, vec(-0.1, 0, -2.5)) })
  stepPilot(pilot, holdHeavy)
  const grant = dashState(pilot)?.pursuit
  expect(grant).toBeDefined()
  expect(first.vitals.value).toBe(100 - swordTuning.heavyDamage)

  resetMovement(second.movement, plus(pilot.movement.position, vec(0.1, 0, -2.5)))
  stepPilot(pilot, idle)
  expect(second.vitals.value).toBe(100 - swordTuning.heavyDamage)
  expect(dashState(pilot)?.pursuit).toBe(grant)
  const withGrant = snapshotPilot(pilot)

  while (world.tick < grant!.expiresAt - 1) stepPilot(pilot, idle)
  stepPilot(pilot, dashPress)
  expect(dashState(pilot)?.pursuit).toBeUndefined()
  expect(dashState(pilot)?.commitment).toBeDefined()
  expect(world.events.some(({ event }) => event.type === 'dash')).toBe(false)

  for (const reset of [() => resetForPhase(pilot), () => respawn(pilot),
    () => applyDamage(world, { source: second.id, target: pilot.id, delivery: 'weapon', amount: pilot.vitals.max }), () => {
    setRole(pilot, 'mech')
    expect(dashState(pilot)).toBeUndefined()
    setRole(pilot, 'pilot')
  }, () => restorePilot(pilot, { ...withGrant, dash: undefined })]) {
    restorePilot(pilot, withGrant)
    expect(dashState(pilot)?.pursuit).toEqual(grant)
    reset()
    expect(dashState(pilot)).toEqual({ readyAt: 0 })
  }

  restorePilot(pilot, withGrant)
  impulseBody(world, pilot.id, { vector: vec(10), strong: true, cause: { kind: 'actor', source: second.id } })
  expect(pilot.defense.recovery.until).toBeGreaterThan(world.tick)
  expect(dashState(pilot)).toEqual({ readyAt: 0 })
})

it('keeps a capped heavy lunge clipped by cover and keeps the blade inside its authored reach', () => {
  const cover: StageBox = { center: vec(0, 11, -1.2), size: vec(4, 8, 0.1), tone: 'wall' }
  for (const blocked of [true, false]) {
    const world = arena(undefined, blocked ? [cover] : [])
    const pilot = spawnPilot(world, vec(0, 10))
    const hold = { ...idle, combat: { ...idle.combat, melee: true } }
    stepPilot(pilot, { ...hold, combat: { ...hold.combat, meleePressed: true } })
    for (let i = 1; i < ticks(swordTuning.heavyWindup); i++) stepPilot(pilot, hold)
    const speed = swordMomentum.fullBonusSpeed
    const lunge = swordTuning.heavyLunge * (1 + swordMomentum.heavy.lungeBonus)
    const propDistance = blocked ? 2 : speed * TICK + lunge + swordTuning.heavyReach + 0.62
    const position = plus(chestPoint(pilot.movement), vec(0, 0, -propDistance))
    const prop = testBody(world, 'test prop', position)
    const vitals = createVitals()
    addPropHurtbox(world, 'test prop', [{ center: vec(), shape: sphereShape(0.2) }], vitals)
    pilot.movement.velocity = vec(0, 0, -speed)
    stepPilot(pilot, hold)
    expect(pilot.swordControl.swordSwing?.momentum).toBe(1)
    if (blocked) expect(pilot.movement.position.z - pilot.movement.tuning.radius).toBeGreaterThan(-1.15)
    expect(vitals.value).toBe(100)
    expect(prop.velocity).toEqual(vec())
  }
})

it('guides a component-authored flight past an early decoy and replays one confirmed hit', () => {
  const live = arena()
  const replay = arena()
  const { terminalGuidance: tuning, pierce } = pilotAbilities.arcShot
  const definition: FlightDefinition = {
    speed: 50, gravity: 20, radius: 0.32, range: 64, duration: 1.35, pierce,
    terminalGuidance: tuning, reportFlight: true,
  }
  for (const world of [live, replay]) {
    for (const [id, point] of [['early', vec(0.82, 4.6, -25)], ['late', vec(0.82, 0.82, -59)]] as const) {
      world.entities.create(id)
      world.entities.set(id, transform, { position: point })
      addPropHurtbox(world, id, [{ center: vec(), shape: sphereShape(0.38) }], createVitals())
      addGuidanceTarget(world, id, () => point)
    }
  }
  const id = spawnFlight(live, 'test flight', vec(0, 1.15), unit(vec(0, Math.sin(0.24), -Math.cos(0.24))),
    definition, { kind: 'launcher' }, { credit: 'shooter' })
  const step = (world: CombatWorld) => { advanceFlights(world); world.tick++ }
  while (live.tick < 55) step(live)
  expect(live.entities.get(id, motion)?.velocity.x).toBe(0)
  while (live.tick < 68 && !live.entities.get(id, terminalGuidance)?.target) step(live)
  expect(live.entities.get(id, terminalGuidance)?.target).toBe('late')
  expect(live.entities.get(id, terminalGuidance)!.turnSpent).toBeGreaterThan(0)
  const turns = live.events.flatMap(({ event }) => event.type === 'flight' && event.beat === 'turn' ? [event] : [])
  expect(turns).toHaveLength(1)
  expect(turns[0].correction?.x).toBeGreaterThan(0)
  replay.tick = live.tick
  restoreCombatEntities(replay, snapshotCombatEntities(live))
  live.events.length = 0
  while (live.tick < 90) {
    step(live)
    step(replay)
    expect(snapshotCombatEntities(live)).toEqual(snapshotCombatEntities(replay))
  }
  expect(live.events).toEqual(replay.events)
  expect(live.events.map(({ event }) => event)).toEqual([expect.objectContaining({ type: 'flight', beat: 'direct', flightId: id })])
  expect(live.entities.get('late', health)?.value).toBe(74)
  expect(live.entities.get('early', health)?.value).toBe(100)
})

it('adds cross-owner fields against one pose, scales by mass, and restores and expires a test body', () => {
  const world = arena()
  const light = testBody(world, 'light', vec(0, 4), 1)
  const heavy = testBody(world, 'heavy', vec(0, 4), 2)
  const rocket = spawnFlight(world, 'rocket', vec(0, 4), forward, launcherFlight, { kind: 'launcher' })
  const ball = spawnFlight(world, 'ball', vec(0, 12), forward, pilotAbilities.dodgeball, { kind: 'ability', ability: 'dodgeball' })
  const { strength, radius } = pilotAbilities.gravity
  const pull = { strength, radius }
  spawnForceField(world, 'b', vec(3, 4, -4), 5, pull)
  spawnForceField(world, 'a', vec(-3, 4, -4), 5, pull)
  spawnForceField(world, 'c', vec(3, 12, -4), 5, { strength, radius: 6 })
  world.entities.set('light', lifetime, { until: 4 })

  stepCombat(world, [])
  const singleZ = -4 * strength * 0.5 / 5 * TICK
  expect(light.velocity.z).toBeCloseTo(2 * singleZ)
  expect(light.velocity.x).toBe(0)
  expect(heavy.velocity.z).toBeCloseTo(singleZ)
  expect(world.entities.get('light', health)).toBeUndefined()
  expect(world.entities.get(rocket, motion)!.velocity.z).toBeLessThan(-launcherFlight.speed)
  expect(world.entities.get(ball, motion)!.velocity.x).toBeGreaterThan(0)

  const replay = arena()
  replay.tick = world.tick
  restoreCombatEntities(replay, JSON.parse(JSON.stringify(snapshotCombatEntities(world))))
  for (let tick = 0; tick < 5; tick++) {
    stepCombat(world, [])
    stepCombat(replay, [])
    expect(snapshotCombatEntities(replay)).toEqual(snapshotCombatEntities(world))
  }
  expect(replay.entities.has('light')).toBe(false)
  expect(replay.entities.has('heavy')).toBe(true)
})

it('redirects Dodgeball with the Kickback impulse and launches a prop that has no health', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 0.018))
  const ball = launchFlight(pilot, vec(0, 5.3, -4), vec(0, 0, 1), { ...pilotAbilities.dodgeball, speed: 6 },
    { kind: 'ability', ability: 'dodgeball' })
  const prop = testBody(world, 'prop', vec(0, 0.9, -7))
  world.entities.set('prop', contactSphere, { radius: 0.4 })
  cast(pilot, 'kickback')
  expect(world.entities.get(ball, motion)!.velocity.z).toBeLessThan(0)
  expect(world.entities.get('prop', health)).toBeUndefined()
  expect(prop.velocity.z).toBeLessThan(-1)
})

it('combines self, environmental and hostile vectors without borrowing strong launch eligibility', () => {
  const world = arena({ allowsDamage: source => source !== 'ally' })
  const pilot = spawnPilot(world, vec(0, 3))
  pilot.movement.velocity = vec()
  const prop = testBody(world, 'ballast', vec(4, 3), 2)
  const opponent = spawnPilot(world, vec(-4, 3), { id: 'opponent' })
  const ally = spawnPilot(world, vec(-8, 3), { id: 'ally' })
  const self = { vector: vec(8), strong: true, cause: { kind: 'actor', source: pilot.id } } as const
  const environment = { vector: vec(0, 6), strong: true, cause: { kind: 'environment' } } as const
  const hostile = { vector: vec(0, 0, 4), strong: false, cause: { kind: 'actor', source: opponent.id } } as const
  const friendly = { ...hostile, vector: vec(0, 0, 2), strong: true, cause: { kind: 'actor', source: ally.id } } as const
  for (const impulse of [self, environment, hostile, friendly]) {
    queueImpulse(world, pilot.id, impulse)
    queueImpulse(world, 'ballast', impulse)
  }
  expect(pilot.movement.velocity).toEqual(vec())
  expect(prop.velocity).toEqual(vec())
  resolveSpatialImpulses(world)
  expect(pilot.movement.velocity).toEqual({ x: expect.closeTo(8), y: expect.closeTo(6), z: expect.closeTo(6) })
  expect(prop.velocity).toEqual(vec(4, 3, 3))
  expect(pilot.defense.recovery.resistUntil).toBe(0)
  expect(world.events).toHaveLength(0)
})

it('accepts a hostile launch in a mixed batch and shares the budget across both flushes', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 3))
  pilot.movement.velocity = vec()
  const attacker = spawnPilot(world, vec(-4, 3), { id: 'attacker' })
  const self = { vector: vec(6), strong: false, cause: { kind: 'actor', source: pilot.id } } as const
  const hostile = { vector: vec(0, 8), strong: true, cause: { kind: 'actor', source: attacker.id } } as const
  queueImpulse(world, pilot.id, self)
  queueImpulse(world, pilot.id, hostile)
  resolveSpatialImpulses(world)
  expect(pilot.defense.recovery.reboundUntil).toBe(world.tick + ticks(pilotLaunch.reboundWindow))
  impulseBody(world, pilot.id, { vector: vec(0, 0, 10), strong: false, cause: { kind: 'environment' } })
  queueImpulse(world, pilot.id, { ...self, vector: vec(12) })
  resolveSpatialImpulses(world)
  expect(pilot.movement.velocity).toEqual(vec(10, 8, 10))
  expect(pilot.defense.recovery.impulseUsed).toBe(launchTuning.maximumImpulse)
  expect(world.events.filter(({ event }) => event.type === 'launch')).toHaveLength(1)
})

it('uses the continuous normalized health curve and clamps its endpoints', () => {
  for (const [value, expected] of [[240, 1], [180, 1.15], [120, 1.3], [60, 1.45], [0, 1.6], [100, 1.35]]) {
    expect(healthImpulseMultiplier({ value, max: 240 })).toBeCloseTo(expected, 12)
  }
  expect(healthImpulseMultiplier({ value: -10, max: 100 })).toBe(1.6)
  expect(healthImpulseMultiplier({ value: 120, max: 100 })).toBe(1)
  expect(healthImpulseMultiplier({ value: 0, max: 0 })).toBe(1)
})

it('samples post-damage health for each contribution before either delivery path aggregates', () => {
  const world = arena({ allowsDamage: source => source !== 'ally' })
  const pilot = spawnPilot(world, vec(0, 3))
  pilot.vitals.max = pilot.vitals.value = 200
  pilot.movement.velocity = vec(0, 0, 3)
  const from = (source: string, vector: Vec3, strong = false) => ({ vector, strong, cause: { kind: 'actor' as const, source } })
  const damage = (amount: number) => applyDamage(world, { source: 'attacker', target: pilot.id, delivery: 'ability', amount })
  damage(50)
  queueImpulse(world, pilot.id, from('attacker', vec(4)))
  damage(50)
  impulseBody(world, pilot.id, from('attacker', vec(0, 0, 5)))
  queueImpulse(world, pilot.id, from('attacker', vec(0, 4)))
  damage(50)
  queueImpulse(world, pilot.id, from(pilot.id, vec(-2), true))
  queueImpulse(world, pilot.id, from('ally', vec(0, 0, 2), true))
  queueImpulse(world, pilot.id, { vector: vec(0, 0, -1), strong: true, cause: { kind: 'environment' } })
  resolveSpatialImpulses(world)
  expect(pilot.movement.velocity).toEqual({ x: expect.closeTo(2.6), y: expect.closeTo(5.2), z: expect.closeTo(10.5) })
  expect(pilot.defense.recovery.resistUntil).toBe(0)
  expect(pilot.defense.recovery.reboundUntil).toBeUndefined()
  expect(world.events.some(({ event }) => event.type === 'launch')).toBe(false)
})

it.each([[-5.2, 0], [-5.2, 8], [-10, 0]])('rejects recovery when the hostile contribution cancels or opposes the resultant (self x: %s, z: %s)', (selfX, selfZ) => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 3))
  pilot.movement.velocity = vec()
  pilot.vitals.value = 50
  queueImpulse(world, pilot.id, { vector: vec(4), strong: true, cause: { kind: 'actor', source: 'opponent' } })
  queueImpulse(world, pilot.id, { vector: vec(selfX, 0, selfZ), strong: false,
    cause: { kind: 'actor', source: pilot.id } })
  resolveSpatialImpulses(world)
  expect(pilot.defense.recovery.resistUntil).toBe(0)
  expect(pilot.movement.velocity.x).toBeCloseTo(selfX + 5.2)
  expect(pilot.movement.velocity.z).toBeCloseTo(selfZ)
})

it('keeps steering, resistance and rebound independent across replay and life changes', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 3))
  const from = { vector: vec(5), strong: true, cause: { kind: 'actor', source: 'opponent' } } as const
  world.tick = 1
  pilot.vitals.value = 50
  pilot.movement.velocity = vec(2)
  impulseBody(world, pilot.id, from)
  const initial = snapshotPilot(pilot)
  expect(pilot.movement.velocity.x).toBeCloseTo(8.5)
  expect(initial.defense.recovery).toMatchObject({
    until: 1 + ticks(pilotLaunch.recovery), resistUntil: 1 + ticks(launchTuning.resistance),
    reboundUntil: 1 + ticks(pilotLaunch.reboundWindow),
  })
  const replay = arena({ prediction: true })
  const copy = spawnPilot(replay, vec(0, 3))
  restorePilot(copy, JSON.parse(JSON.stringify(initial)))
  for (const target of [pilot, copy]) {
    target.world.tick = initial.defense.recovery.until
    impulseBody(target.world, target.id, from)
    expect(target.movement.velocity.x).toBeCloseTo(8.5 + 6.5 * launchTuning.repeatedScale)
    expect(target.defense.recovery).toMatchObject({
      until: initial.defense.recovery.until,
      resistUntil: initial.defense.recovery.resistUntil,
      reboundUntil: initial.defense.recovery.reboundUntil,
    })
  }
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  restorePilot(copy, { ...initial, defense: { ...initial.defense, recovery: freshRecovery() } })
  expect(copy.defense.recovery).toEqual(freshRecovery())

  for (const reset of [resetForPhase, respawn, () => setRole(pilot, 'mech'),
    () => applyDamage(world, { source: 'opponent', target: pilot.id, delivery: 'weapon', amount: 100 })]) {
    setRole(pilot, 'pilot')
    pilot.life.spawnProtectedUntil = 0
    world.tick += ticks(launchTuning.resistance)
    impulseBody(world, pilot.id, from)
    expect(pilot.defense.recovery.reboundUntil).toBeGreaterThan(world.tick)
    reset(pilot)
    expect(pilot.defense.recovery).toEqual(freshRecovery())
  }
  impulseBody(world, pilot.id, from)
  expect(pilot.defense.recovery.reboundUntil).toBeUndefined()
  expect(pilot.defense.recovery.until).toBe(0)
})

it('preserves self-explosion response and Titan impulse at low health', () => {
  for (const health of [50, 100]) {
    const world = arena()
    const pilot = spawnPilot(world, vec(0, 3))
    pilot.vitals.value = health
    pilot.movement.velocity = vec()
    detonate(world, pilot.id, { kind: 'actor', source: pilot.id }, vec(-2, chestPoint(pilot.movement).y), {
      radius: 6, damage: 10, selfScale: 0.5, impulse: 8, strongThreshold: 0, terrainStress: 0, cue: 'launcher',
    })
    expect(pilot.vitals.value).toBeLessThan(health)
    expect(pilot.movement.velocity.x).toBeCloseTo(8)
    expect(pilot.defense.recovery.resistUntil).toBe(0)

    setRole(pilot, 'mech')
    pilot.movement.velocity = vec()
    impulseBody(world, pilot.id, { vector: vec(14), strong: true, cause: { kind: 'actor', source: 'opponent' } })
    expect(pilot.movement.velocity.x).toBeCloseTo(14 / pilot.movement.tuning.mass)
    expect(pilot.defense.recovery.resistUntil).toBeGreaterThan(world.tick)
    expect(pilot.defense.recovery.reboundUntil).toBeUndefined()
  }
})

it('keeps continuous fields independent of health and respects spawn protection', () => {
  const healthy = run(100)
  expect(healthy.z).toBeLessThan(0)
  expect(run(20)).toEqual(healthy)

  function run(health: number) {
    const world = arena()
    const target = spawnPilot(world, vec(0, 3))
    const source = spawnPilot(world, vec(0, 3, -4), { id: 'source' })
    target.vitals.value = health
    target.life.spawnProtectedUntil = 3
    spawnForceField(world, source.id, chestPoint(source.movement), 60, pilotAbilities.gravity)
    stepPilot(target, idle)
    expect(target.movement.velocity.z).toBe(0)
    for (let tick = 0; tick < 3; tick++) stepPilot(target, idle)
    expect(target.defense.recovery).toEqual(freshRecovery())
    return target.movement.velocity
  }
})

it.each([true, false])('uses the current reflection credit for a flight with no damage (credited: %s)', credited => {
  const world = arena()
  const thrower = spawnPilot(world, vec(0, 2), { id: 'thrower' })
  thrower.vitals.value = 50
  testBody(world, 'reflector', vec(0, 3, -3))
  world.entities.set('reflector', reflectSurface, { direction: vec(0, 0, 1), radius: 2, cue: 'mirror' })
  world.entities.set('reflector', lifetime, { until: 6 })
  world.entities.set('reflector', ownership, credited ? { credit: 'reflector' } : {})
  const shot = spawnFlight(world, 'test shot', vec(0, 3, -2), forward, {
    radius: 0.2, speed: 120, launch: { strength: 16, lift: 0.35 },
  }, { kind: 'launcher' }, { origin: thrower.id, credit: thrower.id })
  for (let tick = 0; tick < 3; tick++) stepCombat(world, [])
  expect(world.entities.get(shot, flight)?.reflections).toBe(1)
  expect(thrower.movement.velocity.z).toBeGreaterThan(0)
  expect(thrower.vitals.value).toBe(50)
  expect(thrower.defense.recovery.impulseUsed).toBeCloseTo(credited ? 20.8 : 16)
  expect(world.events.some(({ event }) => event.type === 'launch')).toBe(credited)
})

it('replays a remote launch flight against props while the server resolves character recovery', () => {
  const server = arena({ authoritative: true })
  const client = arena({ prediction: true })
  const pilot = spawnPilot(server, vec(0, 2), { id: 'local' })
  const predicted = spawnPilot(client, vec(0, 2), { id: 'local' })
  const remote = spawnPilot(server, vec(10, 2), { id: 'remote' })
  pilot.vitals.value = 50
  restorePilot(predicted, snapshotPilot(pilot))
  const prop = testBody(server, 'prop', vec(0, 3, 0.7))
  server.entities.set('prop', contactSphere, { radius: 0.2 })
  spawnFlight(server, 'remote shot', vec(0, 3, 2), forward, {
    radius: 0.3, speed: 120, launch: { strength: 10, lift: 0.35 },
  }, { kind: 'launcher' }, { origin: remote.id, credit: remote.id })
  restoreCombatEntities(client, snapshotCombatEntities(server), predicted.id)
  stepCombat(server, [])
  stepCombat(client, [])
  expect(prop.velocity.z).toBeLessThan(0)
  expect(client.entities.get('prop', motion)?.velocity).toEqual(prop.velocity)
  expect(pilot.defense.recovery.impulseUsed).toBeCloseTo(13)
  expect(predicted.defense.recovery).toEqual(freshRecovery())
  restorePilot(predicted, snapshotPilot(pilot))
  expect(predicted.defense.recovery).toEqual(pilot.defense.recovery)
})

it('reflects a bouncing ball, preserving its network identity and lifecycle owner', () => {
  const world = arena()
  const opponent = spawnPilot(world, vec(15, 0.018), { id: 'thrower' })
  const defender = spawnPilot(world, vec(0, 0.018), { id: 'defender' })
  const ball = launchFlight(opponent, vec(0, 5.35, -7), vec(0, 0, 1), pilotAbilities.dodgeball,
    { kind: 'ability', ability: 'dodgeball' })
  cast(defender, 'mirror')
  for (let tick = 0; tick < 10; tick++) stepPilot(defender, idle)
  expect(world.entities.get(ball, flight)?.reflections).toBe(1)
  expect(world.entities.get(ball, motion)!.velocity.z).toBeLessThan(0)
  expect(world.entities.get(ball, ownership)).toEqual({ origin: 'thrower', lifecycle: 'thrower', credit: 'defender' })

  testBody(world, 'owned-prop', vec(25, 6))
  world.entities.set('owned-prop', ownership, { lifecycle: opponent.id })
  removePilot(world, defender.id)
  expect(world.entities.has(ball)).toBe(true)
  expect(world.entities.has('owned-prop')).toBe(true)
  removePilot(world, opponent.id)
  expect(world.entities.has(ball)).toBe(false)
  expect(world.entities.has('owned-prop')).toBe(false)
})

it('redirects a falling Dodgeball with Courtesy Launch before it reaches terrain', () => {
  const world = arena()
  const padder = spawnPilot(world, vec(0, 0.018))
  cast(padder, 'bouncePad', -1.1)
  const pad = pilotView(padder).pads[0]
  const ball = spawnFlight(world, 'ball', { ...pad.point, y: 6.2 }, vec(0, -1),
    pilotAbilities.dodgeball, { kind: 'ability', ability: 'dodgeball' })
  for (let tick = 0; tick < 3; tick++) stepCombat(world, [])
  expect(world.entities.get(ball, motion)!.velocity.y).toBeGreaterThan(pilotAbilities.dodgeball.bounce.minimumLift)
  expect(world.entities.get(ball, transform)!.position.y).toBeGreaterThan(5.3)
})

it('launches a body without a hurtbox when Meteor lands', () => {
  const world = arena()
  const caster = spawnPilot(world, vec(0, 0.018))
  const prop = testBody(world, 'prop', vec(0, 1, -6))
  const ball = spawnFlight(world, 'ball', vec(0, 5.5, -7), forward, pilotAbilities.dodgeball,
    { kind: 'ability', ability: 'dodgeball' })
  cast(caster, 'meteor')
  stepPilot(caster, idle)
  expect(prop.velocity.y).toBeGreaterThan(10)
  expect(world.entities.get(ball, motion)!.velocity.y).toBeGreaterThan(10)
})

it('gives simultaneous reflectors a stable tie break independent of insertion order', () => {
  function run(ids: string[]) {
    const world = arena()
    for (const id of ids) {
      world.entities.create(id)
      world.entities.set(id, transform, { position: vec(0, 3, -0.3) })
      world.entities.set(id, reflectSurface, { direction: vec(0, 0, 1), radius: 2, cue: 'mirror' })
      world.entities.set(id, lifetime, { until: 6 })
      world.entities.set(id, ownership, { credit: id })
    }
    spawnFlight(world, 'shot', vec(0, 3), forward, launcherFlight, { kind: 'launcher' })
    stepCombat(world, [])
    return snapshotCombatEntities(world)
  }
  const first = run(['z', 'a'])
  expect(first.find(row => row.id === 'shot')?.ownership?.credit).toBe('a')
  expect(run(['a', 'z'])).toEqual(first)
})

it('replays a remote field against the local motor, while a remote rocket cannot deal predicted damage', () => {
  const server = arena({ authoritative: true })
  const client = arena()
  const local = spawnPilot(server, vec(0, 0.018), { id: 'local' })
  const predicted = spawnPilot(client, vec(0, 0.018), { id: 'local' })
  const remote = spawnPilot(server, vec(20, 0.018), { id: 'remote' })
  spawnForceField(server, remote.id, vec(0, 2, -4), 60, pilotAbilities.gravity)
  const before = JSON.parse(JSON.stringify(snapshotPilot(local)))
  const physical = JSON.parse(JSON.stringify(snapshotCombatEntities(server)))
  for (let replay = 0; replay < 2; replay++) {
    restorePilot(predicted, before)
    restoreCombatEntities(client, physical, predicted.id)
    stepPilot(predicted, idle)
    if (!replay) stepPilot(local, idle)
    expect(snapshotPilot(predicted)).toEqual(snapshotPilot(local))
  }
  expect(predicted.movement.velocity.z).toBeLessThan(0)

  const rocket = launchFlight(remote, vec(0, 1, 1), forward, launcherFlight, { kind: 'launcher' })
  restoreCombatEntities(client, snapshotCombatEntities(server), predicted.id)
  for (let tick = 0; tick < 8; tick++) {
    stepPilot(local, idle)
    stepPilot(predicted, idle)
  }
  expect(local.vitals.value).toBeLessThan(local.vitals.max)
  expect(predicted.vitals.value).toBe(predicted.vitals.max)
  expect(isDead(predicted.vitals)).toBe(false)
  expect(client.entities.has(rocket)).toBe(true)
})


it('combines an active tether, steering, a remote field, and an external impulse', () => {
  const wall: StageBox = { center: vec(0, 10, -16), size: vec(20, 8, 1), tone: 'wall' }
  const world = arena(undefined, [wall])
  const pilot = spawnPilot(world, vec(0, 9))
  stepPilot(pilot, { ...idle, combat: { ...idle.combat, grapplePressed: true, grappleHeld: true } })
  expect(tetherOf(pilot)).toBeDefined()

  const control = arena(undefined, [wall])
  const reference = spawnPilot(control, vec(0, 9))
  restorePilot(reference, snapshotPilot(pilot))
  const input = { ...idle, movement: { ...idle.movement, wish: vec(1) },
    combat: { ...idle.combat, grappleHeld: true } }
  spawnForceField(world, 'remote', vec(4, 10, 0), 30, pilotAbilities.gravity)
  impulseBody(world, pilot.id, { vector: vec(0, 2, 0), strong: false, cause: { kind: 'environment' } })
  stepPilot(pilot, input)
  stepPilot(reference, input)

  expect(tetherOf(pilot)).toBeDefined()
  expect(pilot.movement.velocity.x).toBeGreaterThan(reference.movement.velocity.x)
  expect(pilot.movement.velocity.z).toBeLessThan(-0.8)
  expect(pilot.movement.velocity.y).toBeGreaterThan(reference.movement.velocity.y + 1.8)
})

it('applies damage and momentum from an unowned explosive flight to independent capabilities', () => {
  const world = arena()
  const prop = testBody(world, 'loose-prop', vec(1, 2, -4))
  const wall = world.entities.create('damageable-prop')
  world.entities.set(wall, transform, { position: vec(0, 2, -2) })
  const vitals = createVitals()
  addPropHurtbox(world, wall, [{ shape: sphereShape(0.5), center: vec() }], vitals)
  spawnFlight(world, 'trap', vec(0, 2), forward, launcherFlight, { kind: 'launcher' })
  for (let tick = 0; tick < 8; tick++) stepCombat(world, [])
  expect(vitals.value).toBe(100 - launcherFlight.blast.damage)
  expect(world.entities.get(wall, motion)).toBeUndefined()
  expect(prop.velocity.z).toBeLessThan(0)
  expect(world.entities.get('loose-prop', health)).toBeUndefined()
})

it('bats a rocket into its original shooter while preserving its flight identity and payload', () => {
  const world = arena({ authoritative: true })
  const striker = spawnPilot(world, vec(0, 0.018), { id: 'striker' })
  const shooter = spawnPilot(world, vec(0, 0.018, -8), { id: 'shooter' })
  const id = launchFlight(shooter, plus(chestPoint(striker.movement), vec(0, 0, -1.8)), vec(0, 0, 1),
    { ...launcherFlight, duration: 2 }, { kind: 'launcher' })
  const expires = world.entities.get(id, lifetime)!.until
  striker.swordControl.swordSwing = { start: 1, direction: forward, struck: [] }

  stepCombat(world, [{ pilot: striker, input: idle }, { pilot: shooter, input: idle }])
  expect(world.entities.get(id, ownership)).toEqual({ origin: shooter.id, lifecycle: shooter.id, credit: striker.id })
  expect(world.entities.get(id, lifetime)?.until).toBe(expires)
  expect(world.entities.get(id, flight)).toMatchObject({ reflections: 1, direction: forward, discontinuity: { index: 1 } })
  expect(world.events).toContainEqual(expect.objectContaining({ owner: striker.id,
    event: expect.objectContaining({ type: 'impact', deflection: { direction: forward, heavy: false } }) }))
  const replay = arena({ prediction: true })
  restoreCombatEntities(replay, snapshotCombatEntities(world), striker.id)
  expect(replay.entities.get(id, swordResponse)?.lastHitAt).toBe(world.tick)

  for (let i = 0; i < 20; i++) stepPilot(striker, idle)
  expect(shooter.vitals.value).toBe(45)
  expect(world.events).toContainEqual(expect.objectContaining({ owner: striker.id,
    event: expect.objectContaining({ type: 'hit', target: shooter.id, targetRevision: shooter.life.revision,
      delivery: 'weapon', amount: 55 }) }))
})

it.each(['launcher', 'dodgeball', 'arcShot', 'rail'] as const)('selects sword response from %s flight capabilities', kind => {
  const world = arena()
  const striker = spawnPilot(world, vec(0, 8), { id: 'striker' })
  const profile = kind === 'launcher' ? launcherFlight : pilotAbilities[kind]
  const outgoing = plus(chestPoint(striker.movement), vec(0, 0, -profile.radius - 1.1))
  const id = spawnFlight(world, 'incoming', outgoing, vec(1), profile,
    kind === 'launcher' ? { kind } : { kind: 'ability', ability: kind }, { origin: 'other', credit: 'other' })
  striker.swordControl.swordSwing = { start: 1, direction: forward, struck: [] }
  stepPilot(striker, idle)
  expect(world.entities.get(id, ownership)?.credit).toBe(kind === 'rail' ? 'other' : striker.id)
  if (kind === 'arcShot') expect(world.entities.get(id, terminalGuidance)?.stopped).toBe(true)
})

it('clips a sword against cover and gives one simultaneous redirection to an unfamiliar body', () => {
  const wall: StageBox = { center: vec(0, 1.4, -0.9), size: vec(2, 3, 0.2), tone: 'wall' }
  const covered = arena({}, [wall])
  const attacker = spawnPilot(covered, vec(0, 0.018), { id: 'attacker' })
  const prop = testBody(covered, 'covered-body', plus(chestPoint(attacker.movement), vec(0, 0, -1.8)))
  covered.entities.set('covered-body', swordResponse, {})
  covered.entities.set('covered-body', contactSphere, { radius: 0.2 })
  attacker.swordControl.swordSwing = { start: 1, direction: forward, struck: [] }
  stepPilot(attacker, idle)
  expect(prop.velocity).toEqual(vec())

  const world = arena({ authoritative: true })
  const b = spawnPilot(world, vec(0, 0.018, -4), { id: 'b', spawnYaw: Math.PI })
  const a = spawnPilot(world, vec(0, 0.018), { id: 'a' })
  const free = testBody(world, 'test-only-body', plus(chestPoint(a.movement), vec(0, 0, -2)), 2)
  world.entities.set('test-only-body', swordResponse, {})
  world.entities.set('test-only-body', contactSphere, { radius: 0.22 })
  a.swordControl.swordSwing = { start: 1, direction: forward, struck: [] }
  b.swordControl.swordSwing = { start: 1, direction: vec(0, 0, 1), struck: [] }
  const turns = [{ pilot: b, input: { ...idle, aim: { ...idle.aim, yaw: Math.PI } } }, { pilot: a, input: idle }]
  stepCombat(world, turns)
  expect(free.velocity).toEqual(vec(0, 0, 6))
  const impacts = world.events.filter(({ event }) => event.type === 'impact')
  expect(impacts).toMatchObject([{ owner: 'b' }])
  expect(impacts[0].event).not.toHaveProperty('deflection')
  stepCombat(world, turns)
  expect(free.velocity).toEqual(vec(0, 0, 6))
})

it('caps repeated deliberate redirection and gives an eligible firmware flight one ricochet', () => {
  const world = arena()
  const striker = spawnPilot(world, vec(0, 8), { id: 'striker' })
  installModification(striker, { kind: 'firmware', modification: 'resonance' })
  installModification(striker, { kind: 'firmware', modification: 'ricochet' })
  const id = launchFlight(striker, vec(4, 1), vec(0, -1), launcherFlight, { kind: 'launcher' })
  const state = world.entities.get(id, flight)!
  expect(state.extraBounceUntil).toBeGreaterThan(world.tick)
  for (let i = 0; i < 4; i++) stepPilot(striker, idle)
  expect(world.entities.get(id, flight)).toBe(state)
  expect(state.extraBounceUntil).toBeUndefined()
  expect(state.direction.y).toBeGreaterThan(0)
  const free = world.entities.get(id, motion)!
  const point = world.entities.get(id, transform)!
  for (let i = 0; i < 3; i++) {
    point.position = plus(chestPoint(striker.movement), vec(0, 0, -1.8))
    free.velocity = vec(0, 0, 59)
    striker.swordControl.swordSwing = { start: world.tick + 1, direction: forward, struck: [] }
    stepPilot(striker, idle)
    expect(state.reflections).toBe(Math.min(i + 1, 2))
    if (i < 2) expect(length(free.velocity)).toBeCloseTo(60)
  }
})

it('derives hardware from baseline after restore and scales only the eligible hostile impulses', () => {
  const world = arena()
  const source = spawnPilot(world, vec(0, 8), { id: 'source' })
  const receiver = spawnPilot(world, vec(-6, 8), { id: 'receiver' })
  installModification(source, { kind: 'hardware', modification: 'actuators' })
  installModification(source, { kind: 'hardware', modification: 'actuators' })
  installModification(receiver, { kind: 'hardware', modification: 'dampers' })
  installModification(receiver, { kind: 'hardware', modification: 'chassis' })
  expect(receiver.vitals.max).toBe(110)
  expect(receiver.vitals.value).toBe(100)
  receiver.vitals.value = receiver.vitals.max
  const saved = snapshotPilot(receiver)
  const push = { vector: vec(12), strong: true, cause: { kind: 'actor', source: source.id } } as const
  impulseBody(world, receiver.id, push)
  expect(receiver.movement.velocity.x).toBeCloseTo(12 * (1 - hardware.dampers.resistance) * (1 + 2 * hardware.actuators.impulse))
  restorePilot(receiver, saved)
  impulseBody(world, receiver.id, { ...push, cause: { kind: 'environment' } })
  expect(receiver.movement.velocity.x).toBeCloseTo(12)
  restorePilot(receiver, saved)
  expect(receiver.vitals.value).toBe(110)
  expect(installModification(receiver, { kind: 'hardware', modification: 'thrusters' }, 1)).toBe(true)
  expect(receiver.movement.tuning.rocket.acceleration).toBeCloseTo(pilotMovement.rocket.acceleration * (1 + hardware.thrusters.acceleration))
  expect(source.movement.tuning.rocket.acceleration).toBe(pilotMovement.rocket.acceleration)
  expect(installModification(receiver, { kind: 'hardware', modification: 'capacitor' }, 0)).toBe(true)
  expect(receiver.movement.tuning.rocket.groundRefuel).toBeCloseTo(pilotMovement.rocket.groundRefuel * (1 + hardware.capacitor.recovery))
  expect(receiver.vitals.max).toBe(100)
})

it('applies Pursuit to the base dash price and Elastic only after a timed rebound press', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 8))
  installModification(pilot, { kind: 'hardware', modification: 'reservoir' })
  installModification(pilot, { kind: 'firmware', modification: 'pursuit' })
  installModification(pilot, { kind: 'firmware', modification: 'elastic' })
  const dash = dashState(pilot)!
  dash.pursuit = { actionId: 1, grantedAt: 0, expiresAt: 24 }
  stepPilot(pilot, { ...idle, combat: { ...idle.combat, dashPressed: true } })
  expect(pilot.movement.rocket.fuel).toBeCloseTo(100 - 100 * pilotDash.pursuitFuelFraction * firmware.pursuit.fuelScale)
  expect(dash.pursuit).toBeUndefined()
  pilot.defense.recovery.reboundUntil = world.tick + 3
  expect(prepareWallRebound(pilot, { ...idle.movement })).toBeUndefined()
  expect(prepareWallRebound(pilot, { ...idle.movement, jump: true })).toMatchObject({
    tangentialRetention: firmware.elastic.tangentialRetention, restitution: firmware.elastic.restitution,
  })
})

it('replays Slipstream from a voluntary release and expires it before later turns', () => {
  const wall: StageBox = { center: vec(0, 7, -12), size: vec(12, 12, 0.6), tone: 'wall' }
  const world = arena({}, [wall])
  const pilot = spawnPilot(world, vec(0, 5))
  installModification(pilot, { kind: 'firmware', modification: 'slipstream' })
  stepPilot(pilot, { ...idle, combat: { ...idle.combat, grapplePressed: true, grappleHeld: true } })
  expect(tetherOf(pilot)).toBeDefined()
  pilot.movement.velocity = vec(0, 0, -20)
  const backward = { ...idle, movement: { ...idle.movement, wish: vec(0, 0, 1) },
    combat: { ...idle.combat, grappleReleased: true } }
  stepPilot(pilot, backward)
  expect(pilot.build.slipstreamUntil).toBe(world.tick + firmware.slipstream.durationTicks)
  const saved = snapshotPilot(pilot)
  const boostedCarry = -pilot.movement.velocity.z
  const comparison = spawnPilot(arena({}, [wall]), vec(0, 5))
  restorePilot(comparison, saved)
  stepPilot(pilot, backward)
  stepPilot(comparison, backward)
  expect(snapshotPilot(comparison)).toEqual(snapshotPilot(pilot))
  expect(-pilot.movement.velocity.z).toBeGreaterThan(boostedCarry - 0.1)
  for (let i = 0; i < firmware.slipstream.durationTicks; i++) stepPilot(pilot, idle)
  expect(pilot.build.slipstreamUntil).toBeUndefined()
})

it('adds one Aftershock pulse to a Meteor or ordinary hard landing', () => {
  const run = (height: number, equipped: boolean, meteor: boolean) => {
    const world = arena({ authoritative: true })
    const pilot = spawnPilot(world, vec(0, height))
    if (equipped) installModification(pilot, { kind: 'firmware', modification: 'aftershock' })
    const aim = { ...idle.aim, pitch: -1.25 }
    const landing = meteor ? solveCast(pilot, 'meteor', aim).landing!.point : vec()
    const prop = testBody(world, 'shock-sample', plus(landing, vec(2, 0.35)), 2)
    if (meteor) {
      setPracticeCards(pilot, ['meteor'])
      stepPilot(pilot, { ...idle, aim, combat: { ...idle.combat, castCard: true, cardId: pilot.weaponControl.arsenal.cards[0].id } })
    }
    for (let i = 0; i < 160; i++) stepPilot(pilot, { ...idle, aim })
    return { velocity: prop.velocity, pulses: world.events.filter(({ event }) =>
      event.type === 'firmware' && event.perk === 'aftershock').length }
  }
  for (const meteor of [false, true]) {
    const ordinary = run(16, false, meteor)
    const upgraded = run(16, true, meteor)
    expect(upgraded.pulses).toBe(1)
    expect(ordinary.pulses).toBe(0)
    expect(length(upgraded.velocity)).toBeGreaterThan(length(ordinary.velocity))
  }
  expect(run(0.018, true, true)).toEqual(run(0.018, false, true))
  expect(run(2, true, false)).toEqual(run(2, false, false))
})

import { addPatches } from './patches'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities } from '../../content/abilities/pilot'
import { airCombatFuel, heavyFuelCharge, launchTuning, pilotHang, pilotLaunch } from '../../content/combat/pilot'
import { swordDeflection } from '../../content/combat/pilot'
import { launcherFlight, swordMomentum, swordTuning, swordVolume } from '../../content/weapons/pilot'
import { length, plus, unit, vec, type Vec3 } from '../movement/math'
import { airChargeSpeed, momentumFraction } from './air-duel'
import { weaponSpread } from './weapons'
import { resetMovement } from '../movement/motor'
import { TICK } from '../movement/tuning'
import { type StageBox } from '../physics/stage'
import { contactSphere, health, lifetime, motion, ownership, transform } from './components'
import { createCombatWorld, disposeCombatWorld, removePilot, spawnPilot, stepCombat, stepPilot, type CombatWorld } from './world'
import { grantPower } from './orbital'
import { radialForce, addBody, bladeBat, impulseBody, queueImpulse, resolveSpatialImpulses, spawnForceField, swordResponse, spawnRedirectSurface } from './spatial'
import { flight } from './flight-components'
import { launchFlight, spawnFlight } from './projectiles'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import type { ArenaInput } from './combat-input'
import { setPracticeLoadout } from './practice'
import { droneOf } from './drone'
import { createVitals, isDead, ticks } from './rules'
import { addPropHurtbox, sphereShape, sweepTarget, traceShot } from './hitboxes'
import { freshRecovery, dashState, healthImpulseMultiplier } from './recovery'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { resetForPhase, respawn } from './combatant'
import { chestPoint } from './aim'

/** A pull field and a launch pad built straight from the spatial mechanics, no ability needed. */
const skyhook = { radius: 10, strength: 64 }
const launchPad = { normal: vec(0, 1, 0), direction: unit(vec(0, 1, 0.3)), radius: 1.3, speed: 19, reuse: 48 }

const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(120, 1, 120), tone: 'floor' }
const forward = vec(0, 0, -1)
const idle: ArenaInput = {
  movement: { wish: vec(), facing: forward, jump: false, crouch: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  combat: { fire: false, melee: false, meleePressed: false },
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

it('hits an offset spherical prop crossed between distant sweep endpoints', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(), { id: 'observer' })
  testBody(world, 'orb', vec(3, 2, -12))
  const orb = addPropHurtbox(world, 'orb', [{ center: vec(-3), shape: sphereShape(1) }], createVitals())
  const start = vec(0, 2)
  expect(sweepTarget(sphereShape(0.5), start, forward, orb, 24)).toBeCloseTo(10.5)
  expect(traceShot(pilot, start, forward, 24, [orb]).target).toBe(orb)
  expect(sweepTarget(sphereShape(0.5), start, forward, orb, 10)).toBeUndefined()
})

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
  const momentum = momentumFraction(Math.max(14, airChargeSpeed(pilot.swordControl.airCharge)))
  stepPilot(pilot, idle)
  const damage = heavy ? swordTuning.heavyDamage : swordTuning.damage
  const { impulseBonus } = heavy ? swordMomentum.heavy : swordMomentum.light
  const push = (heavy ? swordTuning.heavyPush : swordTuning.lightPush) * (1 + momentum * impulseBonus)
  expect(propVitals.value).toBe(100 - damage)
  expect(length(prop.velocity)).toBeCloseTo(push / 2)

  pilot.movement.velocity = vec()
  resetMovement(victim.movement, plus(pilot.movement.position, vec(0, 0, -2)))
  stepPilot(pilot, idle)
  expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(momentum)
  expect(propVitals.value).toBe(100 - damage)
  expect(victim.vitals.value).toBe(victim.vitals.max - damage)
  const response = Math.min(launchTuning.maximumImpulse, push * (1 + 0.6 * damage / victim.vitals.max) / victim.movement.tuning.mass)
  if (heavy) expect(length(victim.movement.velocity)).toBeCloseTo(response)
  else {
    const liftShare = 0.17 / Math.sqrt(1 + 0.17 ** 2)
    expect(Math.hypot(victim.movement.velocity.x, victim.movement.velocity.z))
      .toBeCloseTo(response * Math.sqrt(1 - liftShare ** 2))
    expect(victim.movement.velocity.y).toBeCloseTo(pilotHang.lift)
  }
  expect(victim.defense.recovery.until > world.tick).toBe(heavy)
})

const dashPress = { ...idle, combat: { ...idle.combat, dashPressed: true, actionSequence: 43 } }
const holdHeavy = { ...idle, combat: { ...idle.combat, melee: true } }

it.each([true, false])('holds dash through a heavy commitment and replays the refusal (hit: %s)', hit => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10))
  const copy = spawnPilot(arena({ prediction: true }), pilot.spawn.position)
  const victim = hit ? spawnPilot(world, vec(20, 10), { id: 'target' }) : undefined
  stepPilot(pilot, { ...holdHeavy, combat: { ...holdHeavy.combat, meleePressed: true } })
  for (let i = 1; i < ticks(swordTuning.heavyWindup) - 2; i++) stepPilot(pilot, holdHeavy)
  expect(dashState(pilot)?.commitment?.kind).toBe('heavy')
  restorePilot(copy, snapshotPilot(pilot))
  const press = { ...dashPress, combat: { ...dashPress.combat, melee: true } }
  stepPilot(pilot, press)
  stepPilot(copy, press)
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  const dashes = () => world.events.filter(({ event }) => event.type === 'dash')
  expect(dashes()).toHaveLength(0)
  expect(pilot.movement.rocket.fuel).toBe(pilot.movement.tuning.rocket.capacity)
  if (victim) resetMovement(victim.movement, plus(pilot.movement.position, vec(0, 0, -2.5)))
  for (let i = 0; i < 120 && dashState(pilot)?.commitment; i++) stepPilot(pilot, idle)
  expect(dashState(pilot)?.commitment).toBeUndefined()
  if (victim) expect(victim.vitals.value).toBe(victim.vitals.max - swordTuning.heavyDamage)
  stepPilot(pilot, dashPress)
  expect(dashes()).toHaveLength(1)
  expect(dashes()[0].event).toMatchObject({ actionId: 43 })
})

it.each([false, true])('spends fuel for a longer heavy and replays the release (empty tank: %s)', empty => {
  const world = arena()
  const pilot = spawnPilot(world, vec())
  const copy = spawnPilot(arena({ prediction: true }), pilot.spawn.position)
  // One Lift provides enough fuel for the full 40-tick extension.
  addPatches(pilot, 'lift', 1)
  const prop = testBody(world, 'distant test prop', vec(0, 1, -11))
  const vitals = createVitals()
  addPropHurtbox(world, 'distant test prop', [{ center: vec(), shape: sphereShape(0.25) }], vitals)

  stepPilot(pilot, holdHeavy)
  for (let i = 1; i < ticks(swordTuning.heavyWindup); i++) stepPilot(pilot, holdHeavy)
  const standard = snapshotPilot(pilot)
  const capacity = pilot.baseline.movement.rocket.capacity
  const perTick = capacity * heavyFuelCharge.fuelPerSecond * TICK
  const extensionTicks = 40
  const initialFuel = empty ? perTick * (extensionTicks + 0.5) : standard.movement.rocket.fuel
  pilot.movement.rocket.fuel = initialFuel
  for (let i = 0; i < extensionTicks; i++) stepPilot(pilot, holdHeavy)
  expect(pilot.swordControl.swordSwing).toBeUndefined()
  expect(pilot.movement.rocket.fuel).toBeCloseTo(initialFuel - extensionTicks * perTick)
  expect(dashState(pilot)?.commitment?.until).toBe(standard.dash!.commitment!.until + extensionTicks)

  restorePilot(copy, JSON.parse(JSON.stringify(snapshotPilot(pilot))))
  const release = empty ? holdHeavy : idle
  stepPilot(pilot, release)
  stepPilot(copy, release)
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  expect(pilot.swordControl.swordSwing?.fuelCharge).toBeCloseTo(
    (empty ? initialFuel : extensionTicks * perTick) / capacity)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(empty ? 0 : initialFuel - extensionTicks * perTick)

  for (let i = 1; i < swordTuning.heavyLungeTicks; i++) stepPilot(pilot, release)
  expect(vitals.value).toBe(100 - swordTuning.heavyDamage)
  expect(length(prop.velocity)).toBeGreaterThan(0)

  // Replaying from before the fuel charge still produces the ordinary heavy.
  restorePilot(copy, standard)
  stepPilot(copy, idle)
  expect(copy.swordControl.swordSwing?.fuelCharge).toBeUndefined()
  for (let i = 1; i < swordTuning.heavyLungeTicks; i++) stepPilot(copy, idle)
  expect(-copy.movement.position.z).toBeLessThan(11 - swordVolume.heavy.reach - swordVolume.heavy.radius)
})

it('clears dash state at life and phase boundaries', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10))
  const second = spawnPilot(world, vec(30, 10), { id: 'second' })
  stepPilot(pilot, dashPress)
  stepPilot(pilot, { ...holdHeavy, combat: { ...holdHeavy.combat, meleePressed: true } })
  for (let i = 1; i < ticks(swordTuning.heavyWindup); i++) stepPilot(pilot, holdHeavy)
  const committed = snapshotPilot(pilot)
  expect(committed.dash?.commitment?.kind).toBe('heavy')
  expect(committed.dash?.readyAt).toBeGreaterThan(0)

  for (const reset of [() => resetForPhase(pilot), () => respawn(pilot),
    () => applyDamage(world, { source: second.id, target: pilot.id, delivery: 'weapon', amount: pilot.vitals.max }), () => restorePilot(pilot, { ...committed, dash: undefined })]) {
    restorePilot(pilot, committed)
    expect(dashState(pilot)?.commitment).toBeDefined()
    reset()
    expect(dashState(pilot)).toEqual({ readyAt: 0 })
  }

  restorePilot(pilot, committed)
  impulseBody(world, pilot.id, { vector: vec(10), strong: true, cause: { kind: 'actor', source: second.id } })
  expect(pilot.defense.recovery.until).toBeGreaterThan(world.tick)
  expect(dashState(pilot)?.commitment).toBeUndefined()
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
    const propDistance = blocked ? 2 : speed * TICK + lunge + swordVolume.heavy.reach + swordVolume.heavy.radius + 0.62
    const position = plus(chestPoint(pilot.movement), vec(0, 0, -propDistance))
    const prop = testBody(world, 'test prop', position)
    const vitals = createVitals()
    addPropHurtbox(world, 'test prop', [{ center: vec(), shape: sphereShape(0.2) }], vitals)
    pilot.movement.velocity = vec(0, 0, -speed)
    stepPilot(pilot, idle)
    expect(pilot.swordControl.swordSwing?.momentum).toBe(1)
    if (blocked) expect(pilot.movement.position.z - pilot.movement.tuning.radius).toBeGreaterThan(-1.15)
    expect(vitals.value).toBe(100)
    expect(prop.velocity).toEqual(vec())
  }
})

it('adds cross-owner fields against one pose, scales by mass, and restores and expires a test body', () => {
  const world = arena()
  const light = testBody(world, 'light', vec(0, 4), 1)
  const heavy = testBody(world, 'heavy', vec(0, 4), 2)
  const rocket = spawnFlight(world, 'rocket', vec(0, 4), forward, launcherFlight, { kind: 'launcher' })
  const ball = spawnFlight(world, 'ball', vec(0, 12), forward, pilotAbilities.dodgeball, { kind: 'ability', ability: 'dodgeball' })
  const { strength, radius } = skyhook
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
  expect(pilot.defense.recovery.resistUntil).toBeGreaterThan(world.tick)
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
  expect(world.events.some(({ event }) => event.type === 'launch')).toBe(false)
})

it.each([[-5.2, 0], [-5.2, 8], [-10, 0]])('rejects recovery when the hostile contribution cancels or opposes the resultant (self x: %s, z: %s)', (selfX, selfZ) => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 3))
  pilot.movement.velocity = vec()
  pilot.vitals.value = pilot.vitals.max / 2
  queueImpulse(world, pilot.id, { vector: vec(4), strong: true, cause: { kind: 'actor', source: 'opponent' } })
  queueImpulse(world, pilot.id, { vector: vec(selfX, 0, selfZ), strong: false,
    cause: { kind: 'actor', source: pilot.id } })
  resolveSpatialImpulses(world)
  expect(pilot.defense.recovery.resistUntil).toBe(0)
  expect(pilot.movement.velocity.x).toBeCloseTo(selfX + 5.2)
  expect(pilot.movement.velocity.z).toBeCloseTo(selfZ)
})

it('keeps steering and resistance independent across replay and life changes', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 3))
  const from = { vector: vec(5), strong: true, cause: { kind: 'actor', source: 'opponent' } } as const
  world.tick = 1
  pilot.vitals.value = pilot.vitals.max / 2
  pilot.movement.velocity = vec(2)
  impulseBody(world, pilot.id, from)
  const initial = snapshotPilot(pilot)
  expect(pilot.movement.velocity.x).toBeCloseTo(8.5)
  expect(initial.defense.recovery).toMatchObject({
    until: 1 + ticks(pilotLaunch.recovery), resistUntil: 1 + ticks(launchTuning.resistance),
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
    })
  }
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
  restorePilot(copy, { ...initial, defense: { ...initial.defense, recovery: freshRecovery() } })
  expect(copy.defense.recovery).toEqual(freshRecovery())

  for (const reset of [resetForPhase, respawn,
    () => applyDamage(world, { source: 'opponent', target: pilot.id, delivery: 'weapon', amount: pilot.vitals.max })]) {
    pilot.life.spawnProtectedUntil = 0
    world.tick += ticks(launchTuning.resistance)
    impulseBody(world, pilot.id, from)
    expect(pilot.defense.recovery.resistUntil).toBeGreaterThan(world.tick)
    reset(pilot)
    expect(pilot.defense.recovery).toEqual(freshRecovery())
  }
  impulseBody(world, pilot.id, from)
  expect(pilot.defense.recovery.until).toBe(0)
})

it('preserves self-explosion response at low health', () => {
  for (const health of [50, 100]) {
    const world = arena()
    const pilot = spawnPilot(world, vec(0, 3))
    pilot.vitals.max = 100
    pilot.vitals.value = health
    pilot.movement.velocity = vec()
    detonate(world, pilot.id, { kind: 'actor', source: pilot.id }, vec(-2, chestPoint(pilot.movement).y), {
      radius: 6, damage: 10, selfScale: 0.5, impulse: 8, strongThreshold: 0, terrainStress: 0, cue: 'launcher',
    })
    expect(pilot.vitals.value).toBeLessThan(health)
    expect(pilot.movement.velocity.x).toBeCloseTo(8)
    expect(pilot.defense.recovery.resistUntil).toBe(0)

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
    spawnForceField(world, source.id, chestPoint(source.movement), 60, skyhook)
    stepPilot(target, idle)
    expect(target.movement.velocity.z).toBe(0)
    for (let tick = 0; tick < 3; tick++) stepPilot(target, idle)
    expect(target.defense.recovery).toEqual(freshRecovery())
    return target.movement.velocity
  }
})

it('replays a remote launch flight against props while the server resolves character recovery', () => {
  const server = arena({ authoritative: true })
  const client = arena({ prediction: true })
  const pilot = spawnPilot(server, vec(0, 2), { id: 'local' })
  const predicted = spawnPilot(client, vec(0, 2), { id: 'local' })
  const remote = spawnPilot(server, vec(10, 2), { id: 'remote' })
  pilot.vitals.value = pilot.vitals.max / 2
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

it('returns an unfamiliar blast flight and rewards the airborne defender once per exchange', () => {
  const world = arena({ authoritative: true })
  const defender = spawnPilot(world, vec(0, 10), { id: 'defender' })
  const shooter = spawnPilot(world, vec(0, 10, 12), { id: 'shooter' })
  defender.movement.rocket.fuel = 25
  defender.movement.rocket.refuelIn = 1
  for (const id of ['test flare A', 'test flare B']) {
    spawnFlight(world, id, vec(0, 11, 2), forward, { ...launcherFlight, speed: 180, radius: 0.3 },
      { kind: 'launcher' }, { origin: shooter.id, credit: shooter.id })
  }
  stepPilot(defender, { ...idle, combat: { ...idle.combat, parryPressed: true } })
  for (const id of ['test flare A', 'test flare B']) expect(world.entities.get(id, ownership)?.credit).toBe(defender.id)
  expect(defender.vitals.value).toBe(defender.vitals.max)
  expect(defender.movement.rocket.fuel).toBe(25 + airCombatFuel.fraction * defender.baseline.movement.rocket.capacity)
  expect(world.events.filter(({ event }) => event.type === 'impact' && event.deflection?.returned)).toHaveLength(1)
})

it('removes flights and props with their lifecycle owner, not with the pilot holding their credit', () => {
  const world = arena()
  const opponent = spawnPilot(world, vec(15, 0.018), { id: 'thrower' })
  const defender = spawnPilot(world, vec(0, 0.018), { id: 'defender' })
  const ball = launchFlight(opponent, vec(0, 3, -6), vec(0, 0, 1), { ...launcherFlight, speed: 12 }, { kind: 'launcher' })
  world.entities.set(ball, ownership, { ...world.entities.get(ball, ownership)!, credit: defender.id })
  testBody(world, 'owned-prop', vec(25, 6))
  world.entities.set('owned-prop', ownership, { lifecycle: opponent.id })
  removePilot(world, defender.id)
  expect(world.entities.has(ball)).toBe(true)
  expect(world.entities.has('owned-prop')).toBe(true)
  removePilot(world, opponent.id)
  expect(world.entities.has(ball)).toBe(false)
  expect(world.entities.has('owned-prop')).toBe(false)
})

it('redirects a falling Dodgeball and a prop with no health off a redirect surface', () => {
  const world = arena()
  const padder = spawnPilot(world, vec(0, 0.018))
  const pad = { point: vec(0, 0.05, -3) }
  spawnRedirectSurface(world, padder.id, pad.point, 600, launchPad)
  const ball = spawnFlight(world, 'ball', { ...pad.point, y: 6.2 }, vec(0, -1),
    pilotAbilities.dodgeball, { kind: 'ability', ability: 'dodgeball' })
  for (let tick = 0; tick < 3; tick++) stepCombat(world, [])
  expect(world.entities.get(ball, motion)!.velocity.y).toBeGreaterThan(pilotAbilities.dodgeball.bounce.minimumLift)
  expect(world.entities.get(ball, transform)!.position.y).toBeGreaterThan(5.3)

  const quiet = arena()
  const host = spawnPilot(quiet, vec(0, 0.018))
  const free = { point: vec(0, 0.05, -3) }
  spawnRedirectSurface(quiet, host.id, free.point, 600, launchPad)
  const prop = testBody(quiet, 'prop', { ...free.point, y: free.point.y + 1.2 })
  quiet.entities.set('prop', contactSphere, { radius: 0.4 })
  prop.velocity = vec(0, -6)
  for (let tick = 0; tick < 20 && prop.velocity.y < 0; tick++) stepCombat(quiet, [])
  expect(quiet.entities.get('prop', health)).toBeUndefined()
  expect(prop.velocity.y).toBeGreaterThan(5)
})

it('launches a body without a hurtbox when the gunbot Meteor lands', () => {
  const world = arena()
  const caster = spawnPilot(world, vec(0, 7))
  const prop = testBody(world, 'prop', vec(0, 1, -3))
  const ball = spawnFlight(world, 'ball', vec(0, 1.2, -2.5), forward, { ...pilotAbilities.dodgeball, speed: 0.5 },
    { kind: 'ability', ability: 'dodgeball' })
  const dive = { ...idle, aim: { ...idle.aim, pitch: -1.2 } }
  setPracticeLoadout(caster, { ability: 'meteor' })
  stepPilot(caster, { ...dive, combat: { ...idle.combat, deployPressed: true } })
  expect(caster.movement.rocket.plunge).toBe(1)
  expect(droneOf(caster)?.ability).toBe('meteor')
  for (let tick = 0; tick < 60 && prop.velocity.y < 10; tick++) stepPilot(caster, dive)
  expect(prop.velocity.y).toBeGreaterThan(10)
  expect(world.entities.get(ball, motion)!.velocity.y).toBeGreaterThan(10)
})

it('replays a remote field against the local motor, while a remote rocket cannot deal predicted damage', () => {
  const server = arena({ authoritative: true })
  const client = arena()
  const local = spawnPilot(server, vec(0, 0.018), { id: 'local' })
  const predicted = spawnPilot(client, vec(0, 0.018), { id: 'local' })
  const remote = spawnPilot(server, vec(20, 0.018), { id: 'remote' })
  spawnForceField(server, remote.id, vec(0, 2, -4), 60, skyhook)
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
  // The batted rocket heads for the striker's crosshair, which is on the shooter.
  const batted = world.entities.get(id, flight)!
  expect(batted).toMatchObject({ reflections: 1, discontinuity: { index: 1 } })
  expect(batted.direction.z).toBeLessThan(-0.95)
  expect(world.events).toContainEqual(expect.objectContaining({ owner: striker.id,
    event: expect.objectContaining({ type: 'impact', deflection: { direction: batted.direction, heavy: false } }) }))
  const replay = arena({ prediction: true })
  restoreCombatEntities(replay, snapshotCombatEntities(world), striker.id)
  expect(replay.entities.get(id, swordResponse)?.lastHitAt).toBe(world.tick)

  for (let i = 0; i < 20; i++) stepPilot(striker, idle)
  expect(shooter.vitals.value).toBe(shooter.vitals.max - launcherFlight.blast.damage)
  expect(world.events).toContainEqual(expect.objectContaining({ owner: striker.id,
    event: expect.objectContaining({ type: 'hit', target: shooter.id, targetRevision: shooter.life.revision,
      delivery: 'weapon', amount: launcherFlight.blast.damage }) }))
})

it.each(['launcher', 'dodgeball'] as const)('selects sword response from %s flight capabilities', kind => {
  const world = arena()
  const striker = spawnPilot(world, vec(0, 8), { id: 'striker' })
  const profile = kind === 'launcher' ? launcherFlight : pilotAbilities[kind]
  const outgoing = plus(chestPoint(striker.movement), vec(0, 0, -profile.radius - 1.1))
  const id = spawnFlight(world, 'incoming', outgoing, vec(1), profile,
    kind === 'launcher' ? { kind } : { kind: 'ability', ability: kind }, { origin: 'other', credit: 'other' })
  striker.swordControl.swordSwing = { start: 1, direction: forward, struck: [] }
  stepPilot(striker, idle)
  expect(world.entities.get(id, ownership)?.credit).toBe(striker.id)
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
  const b = spawnPilot(world, vec(0, 0.018, -5.6), { id: 'b', spawnYaw: Math.PI })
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

it('caps repeated deliberate redirection', () => {
  const world = arena()
  const striker = spawnPilot(world, vec(0, 8), { id: 'striker' })
  const id = launchFlight(striker, vec(4, 8), vec(1, 0), launcherFlight, { kind: 'launcher' })
  const state = world.entities.get(id, flight)!
  const free = world.entities.get(id, motion)!
  const point = world.entities.get(id, transform)!
  for (let i = 0; i < 3; i++) {
    point.position = plus(chestPoint(striker.movement), vec(0, 0, -1.8))
    free.velocity = vec(0, 0, 59)
    striker.swordControl.swordSwing = { start: world.tick + 1, direction: forward, struck: [] }
    stepPilot(striker, idle)
    expect(state.reflections).toBe(Math.min(i + 1, 2))
    if (i < 2) expect(length(free.velocity)).toBeCloseTo(59 * swordDeflection.boost)
  }
})


it('keeps weapon spread independent of how fast the shooter moves', () => {
  const world = arena()
  const still = spawnPilot(world, vec(0, 8), { id: 'still' })
  const moving = spawnPilot(world, vec(10, 8), { id: 'moving' })
  for (const ads of [false, true]) {
    for (const pilot of [still, moving]) pilot.look.aim = { ...pilot.look.aim, ads }
    moving.movement.velocity = vec(24, 6, -18)
    still.movement.velocity = vec()
    expect(weaponSpread(moving)).toBe(weaponSpread(still))
    moving.look.recoil = still.look.recoil = 0.02
    expect(weaponSpread(moving)).toBe(weaponSpread(still))
    moving.look.recoil = still.look.recoil = 0
  }
})

it('bats any loose object with a blade bat: a light toward the crosshair, a heavy along the swing, once per swing', () => {
  const world = arena({ authoritative: true })
  const pilot = spawnPilot(world, vec(0, 0.018), { id: 'batter' })
  // Not a flight, not a body: only a transform, a sword response and a blade bat.
  const struck: { striker: string; velocity: Vec3 }[] = []
  world.entities.create('pebble')
  world.entities.set('pebble', transform, { position: vec(0.4, 1, -2.4) })
  world.entities.set('pebble', swordResponse, {})
  world.entities.set('pebble', bladeBat, { light: 18, heavy: 30, lift: 2,
    batted: (striker, velocity) => struck.push({ striker, velocity }) })
  stepCombat(world, [{ pilot, input: { ...idle, combat: { ...idle.combat, meleePressed: true } } }])
  for (let tick = 0; tick < ticks(swordTuning.lightWindup) + 4; tick++) stepCombat(world, [{ pilot, input: idle }])
  expect(struck).toHaveLength(1)
  expect(struck[0].striker).toBe('batter')
  expect(struck[0].velocity.z).toBeLessThan(-12)
  expect(struck[0].velocity.y).toBeGreaterThan(0)
  expect(world.events.some(({ event }) => event.type === 'impact' && Boolean(event.deflection))).toBe(true)
})

it('replays a wall run interrupted by an independent pull field', () => {
  const wall: StageBox = { center: vec(0.7, 5, 0), size: vec(0.4, 10, 40), tone: 'wall' }
  const server = arena({ authoritative: true }, [wall])
  const client = arena(undefined, [wall])
  const local = spawnPilot(server, vec(0, 4), { id: 'runner' })
  const predicted = spawnPilot(client, vec(0, 4), { id: 'runner' })
  const run = { ...idle, movement: { ...idle.movement, wish: forward } }
  local.movement.velocity = vec(0, -1, -9)
  for (let i = 0; i < 10; i++) stepPilot(local, run)
  expect(local.movement.mode).toBe('Wall run')
  testBody(server, 'magnet', vec(-3, 5, -2))
  spawnForceField(server, 'magnet', vec(-3, 5, -2), 60, skyhook)
  restorePilot(predicted, JSON.parse(JSON.stringify(snapshotPilot(local))))
  restoreCombatEntities(client, snapshotCombatEntities(server), predicted.id)
  for (let i = 0; i < 6; i++) {
    stepPilot(local, run)
    stepPilot(predicted, run)
    expect(snapshotPilot(predicted)).toEqual(snapshotPilot(local))
  }
  expect(local.movement.mode).not.toBe('Wall run')
  expect(local.movement.velocity.x).toBeLessThan(-1)
})

it('replays an expanding orbit, pulling unfamiliar bodies by mass and releasing them with flights', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10), { id: 'caster' })
  grantPower(world, pilot.id, 'blackHole')
  for (let i = 0; i < 20; i++) stepPilot(pilot, idle)
  stepPilot(pilot, { ...idle, combat: { ...idle.combat, strikePressed: true } })
  const [[id, field, life]] = world.entities.query(radialForce, lifetime)
  const orbit = field.orbit!
  expect(orbit.end.z).toBeLessThan(orbit.start.z - 30)
  const light = testBody(world, 'kite', plus(orbit.end, vec(12)))
  const heavy = testBody(world, 'anvil', plus(orbit.end, vec(12)), 2)
  while (field.radius <= 12 && world.tick < life.until) stepCombat(world, [])
  expect(light.velocity.x).toBeLessThan(0)
  expect(light.velocity.z).toBeGreaterThan(0)
  expect(length(heavy.velocity)).toBeCloseTo(length(light.velocity) / 2)
  const replay = arena({ prediction: true })
  replay.tick = world.tick
  restoreCombatEntities(replay, snapshotCombatEntities(world))
  while (world.tick < life.until - 2) {
    stepCombat(world, [])
    stepCombat(replay, [])
  }
  expect(replay.entities.get('kite', transform)).toEqual(world.entities.get('kite', transform))
  spawnFlight(world, 'comet', plus(orbit.end, vec(5)), forward, { ...launcherFlight, speed: 1 }, { kind: 'launcher' })
  stepCombat(world, [])
  stepCombat(replay, [])
  expect(replay.entities.get('kite', motion)).toEqual(light)
  expect(light.velocity.y).toBeGreaterThan(30)
  expect(world.entities.get('comet', motion)!.velocity.x).toBeGreaterThan(40)
  stepCombat(world, [])
  expect(world.entities.has(id)).toBe(false)
})

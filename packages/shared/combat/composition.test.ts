import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities } from '../../content/abilities/pilot'
import { pilotMovement } from '../movement/pilot'
import { launchTuning, pilotLaunch, pilotDash, pilotWallRebound } from '../../content/combat/pilot'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import { launcherFlight, swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { length, plus, unit, vec, type Vec3 } from '../movement/math'
import { weaponSpread } from './weapons'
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
import { setPracticeModule } from './practice'
import { droneOf } from './drone'
import type { ModuleId } from '../../content/drone/modules'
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

/** Sends the pilot's drone out with a module and waits for its deployed form. */
function deploy(pilot: ReturnType<typeof spawnPilot>, module: ModuleId, pitch = 0) {
  setPracticeModule(pilot, module)
  const aim = { ...idle.aim, pitch }
  stepPilot(pilot, { ...idle, aim, combat: { ...idle.combat, deployPressed: true } })
  for (let tick = 0; tick < 90 && droneOf(pilot)!.phase !== 'deployed'; tick++) stepPilot(pilot, { ...idle, aim })
  expect(droneOf(pilot)!.phase).toBe('deployed')
  while (pilot.world.tick < droneOf(pilot)!.armedAt) stepPilot(pilot, { ...idle, aim })
  return droneOf(pilot)!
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

  pilot.movement.velocity = vec()
  resetMovement(victim.movement, plus(pilot.movement.position, vec(0, 0, -2)))
  stepPilot(pilot, idle)
  expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(0.5)
  expect(propVitals.value).toBe(100 - damage)
  expect(victim.vitals.value).toBe(100 - damage)
  expect(length(victim.movement.velocity)).toBeCloseTo(Math.min(launchTuning.maximumImpulse,
    push * (1 + 0.6 * damage / 100) / victim.movement.tuning.mass))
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
  for (let i = 0; i < 120 && dashState(pilot)?.commitment; i++) stepPilot(pilot, holdHeavy)
  expect(dashState(pilot)?.commitment).toBeUndefined()
  if (victim) expect(victim.vitals.value).toBe(100 - swordTuning.heavyDamage)
  stepPilot(pilot, dashPress)
  expect(dashes()).toHaveLength(1)
  expect(dashes()[0].event).toMatchObject({ actionId: 43 })
})

it('clears dash state at life, role and phase boundaries', () => {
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
    () => applyDamage(world, { source: second.id, target: pilot.id, delivery: 'weapon', amount: pilot.vitals.max }), () => {
    setRole(pilot, 'mech')
    expect(dashState(pilot)).toBeUndefined()
    setRole(pilot, 'pilot')
  }, () => restorePilot(pilot, { ...committed, dash: undefined })]) {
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

it('sets off a Scatter mine on a pilot, redirecting a Dodgeball and launching a prop that has no health', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 0.018))
  const drone = deploy(pilot, 'scatter', -0.6)
  const mine = drone.pose.position
  const ball = launchFlight(pilot, plus(mine, vec(0, 0.6, -1.6)), vec(0, 0, 1), { ...pilotAbilities.dodgeball, speed: 2 },
    { kind: 'ability', ability: 'dodgeball' })
  const prop = testBody(world, 'prop', plus(mine, vec(0, 0.5, -3)))
  world.entities.set('prop', contactSphere, { radius: 0.4 })
  const intruder = spawnPilot(world, plus(mine, vec(0, -0.5, -4)), { id: 'intruder' })
  intruder.life.spawnProtectedUntil = 0
  stepPilot(pilot, idle)
  expect(intruder.vitals.value).toBeLessThan(100)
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
  const mirror = deploy(defender, 'prism', -0.6).pose.position
  const ball = launchFlight(opponent, plus(mirror, vec(0, 0, -6)), vec(0, 0, 1), { ...launcherFlight, speed: 12 },
    { kind: 'launcher' })
  for (let tick = 0; tick < 40; tick++) stepPilot(defender, idle)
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
  deploy(padder, 'rocket', -1.1)
  const pad = pilotView(padder).pads[0]
  const ball = spawnFlight(world, 'ball', { ...pad.point, y: 6.2 }, vec(0, -1),
    pilotAbilities.dodgeball, { kind: 'ability', ability: 'dodgeball' })
  for (let tick = 0; tick < 3; tick++) stepCombat(world, [])
  expect(world.entities.get(ball, motion)!.velocity.y).toBeGreaterThan(pilotAbilities.dodgeball.bounce.minimumLift)
  expect(world.entities.get(ball, transform)!.position.y).toBeGreaterThan(5.3)
})

it('launches a body without a hurtbox when a Meteor dive lands', () => {
  const world = arena()
  const caster = spawnPilot(world, vec(0, 7))
  const prop = testBody(world, 'prop', vec(0, 1, -3))
  const ball = spawnFlight(world, 'ball', vec(0, 1.2, -2.5), forward, { ...pilotAbilities.dodgeball, speed: 0.5 },
    { kind: 'ability', ability: 'dodgeball' })
  const dive = { ...idle, aim: { ...idle.aim, pitch: -1.2 } }
  stepPilot(caster, { ...dive, combat: { ...idle.combat, melee: true, meleePressed: true } })
  for (let tick = 0; tick < ticks(swordTuning.heavyWindup); tick++) stepPilot(caster, { ...dive, combat: { ...idle.combat, melee: true } })
  expect(caster.movement.rocket.plunge).toBe(1)
  for (let tick = 0; tick < 60 && prop.velocity.y < 10; tick++) stepPilot(caster, dive)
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
  const b = spawnPilot(world, vec(0, 0.018, -4.8), { id: 'b', spawnYaw: Math.PI })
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
    if (i < 2) expect(length(free.velocity)).toBeCloseTo(59)
  }
})


it('arms the authored wall rebound only after a timed press', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 8))
  pilot.defense.recovery.reboundUntil = world.tick + 3
  expect(prepareWallRebound(pilot, { ...idle.movement })).toBeUndefined()
  expect(prepareWallRebound(pilot, { ...idle.movement, jump: true })).toBe(pilotWallRebound)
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

import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities } from '../../content/abilities/pilot'
import { launchTuning, pilotLaunch, pilotMovementCancel } from '../../content/combat/pilot'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import { launcherFlight, swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { length, plus, unit, vec, type Vec3 } from '../movement/math'
import { resetMovement } from '../movement/motor'
import { TICK } from '../movement/tuning'
import { type StageBox } from '../physics/stage'
import { contactSphere, health, lifetime, motion, ownership, transform } from './components'
import { createCombatWorld, disposeCombatWorld, removePilot, spawnPilot, stepCombat, stepPilot, type CombatWorld } from './world'
import { addBody, impulseBody, queueImpulse, reflectSurface, resolveSpatialImpulses, spawnForceField } from './spatial'
import { flight, terminalGuidance } from './flight-components'
import { advanceFlights, launchFlight, spawnFlight } from './projectiles'
import { addGuidanceTarget } from './guidance'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import type { ArenaInput } from './combat-input'
import { equipAbility } from './casting'
import { pilotView } from './presentation'
import { createVitals, isDead, ticks } from './rules'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { tetherOf } from './effects'
import { freshRecovery, healthImpulseMultiplier, movementCancelAvailable } from './recovery'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { resetForPhase, respawn, setRole } from './combatant'
import { chestPoint } from './aim'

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
  if (!pilot.abilities.slots.includes(ability)) expect(equipAbility(pilot, ability)).toBe(true)
  stepPilot(pilot, { ...idle, aim: { ...idle.aim, pitch }, combat: { ...idle.combat, abilitySlot: pilot.abilities.slots.indexOf(ability) } })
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
  const grant = pilot.defense.movementCommitment?.cancel
  expect(grant).toMatchObject({ grantedAt: world.tick, consumed: false })
  expect(movementCancelAvailable(pilot)).toBe(false)

  pilot.movement.velocity = vec()
  resetMovement(victim.movement, plus(pilot.movement.position, vec(0, 0, -2)))
  stepPilot(pilot, idle)
  expect(pilot.swordControl.swordSwing?.momentum).toBeCloseTo(0.5)
  expect(propVitals.value).toBe(100 - damage)
  expect(victim.vitals.value).toBe(100 - damage)
  expect(pilot.defense.movementCommitment?.cancel).toBe(grant)
  expect(length(victim.movement.velocity)).toBeCloseTo(Math.min(launchTuning.maximumImpulse,
    push * (1 + 0.6 * damage / 100) / victim.movement.tuning.mass))
  expect(victim.defense.recovery.until > world.tick).toBe(heavy)
})

it('spends an authoritative prop-hit cancel once on a fresh jet press and replays the transaction', () => {
  const world = arena()
  const prediction = arena({ prediction: true })
  const pilot = spawnPilot(world, vec(0, 10))
  const copy = spawnPilot(prediction, pilot.spawn.position)
  for (const [combatWorld, actor] of [[world, pilot], [prediction, copy]] as const) {
    testBody(combatWorld, 'hinged prop', plus(chestPoint(actor.movement), vec(0, 0, -2)))
    addPropHurtbox(combatWorld, 'hinged prop', [{ center: vec(), shape: sphereShape(0.45) }], createVitals(15))
    stepPilot(actor, { ...idle, combat: { ...idle.combat, meleePressed: true } })
    for (let i = 0; i < ticks(swordTuning.lightWindup); i++) stepPilot(actor, idle)
  }
  expect(pilot.defense.movementCommitment?.cancel).toBeDefined()
  expect(copy.defense.movementCommitment?.cancel).toBeUndefined()
  expect(prediction.entities.get('hinged prop', health)?.value).toBe(15)
  const surcharge = pilot.movement.tuning.rocket.capacity * pilotMovementCancel.jetFuelFraction
  const boostCost = pilot.movement.tuning.rocket.consumption * TICK
  const rocket = pilot.movement.rocket
  const boost = { ...idle, movement: { ...idle.movement, boost: true, boostPressed: true } }
  rocket.fuel = surcharge + boostCost / 2
  rocket.refuelIn = 1
  stepPilot(pilot, boost)
  expect(rocket.fuel).toBeCloseTo(surcharge + boostCost / 2)
  expect(pilot.defense.movementCommitment?.cancel?.consumed).toBe(false)
  const hold = { ...boost, movement: { ...boost.movement, boostPressed: false } }
  rocket.fuel = 100
  stepPilot(pilot, hold)
  expect(rocket.fuel).toBe(100)
  const cooldown = pilot.swordControl.meleeAt
  restorePilot(copy, snapshotPilot(pilot))

  const tap = { ...boost, movement: { ...boost.movement, boost: false } }
  stepPilot(pilot, tap)
  stepPilot(copy, tap)
  expect(rocket.boosting).toBe(true)
  expect(rocket.fuel).toBeCloseTo(100 - surcharge - boostCost)
  expect(pilot.swordControl.swordSwing).toBeUndefined()
  expect(pilot.swordControl.meleeAt).toBe(cooldown)
  expect(pilot.defense.movementCommitment?.cancel?.consumed).toBe(true)
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))

  restorePilot(copy, snapshotPilot(pilot))
  stepPilot(pilot, hold)
  stepPilot(copy, hold)
  expect(rocket.fuel).toBeCloseTo(100 - surcharge - 2 * boostCost)
  expect(snapshotPilot(copy)).toEqual(snapshotPilot(pilot))
})

it('keeps the first grant through later heavy hits and expires it during movement recovery', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10))
  const heavy = { ...idle, combat: { ...idle.combat, melee: true } }
  stepPilot(pilot, { ...heavy, combat: { ...heavy.combat, meleePressed: true } })
  for (let i = 1; i < ticks(swordTuning.heavyWindup); i++) stepPilot(pilot, heavy)
  testBody(world, 'first prop', plus(chestPoint(pilot.movement), vec(0, 0, -2)))
  addPropHurtbox(world, 'first prop', [{ center: vec(), shape: sphereShape(0.4) }], createVitals())
  stepPilot(pilot, heavy)
  const grant = pilot.defense.movementCommitment!.cancel!
  expect(grant).toBeDefined()
  for (let i = 0; i < ticks(swordTuning.heavyActive) - 2; i++) stepPilot(pilot, idle)

  testBody(world, 'late prop', plus(chestPoint(pilot.movement), vec(0, 0, -2)))
  const vitals = createVitals()
  addPropHurtbox(world, 'late prop', [{ center: vec(), shape: sphereShape(0.4) }], vitals)
  stepPilot(pilot, idle)
  expect(vitals.value).toBe(100 - swordTuning.heavyDamage)
  expect(pilot.defense.movementCommitment?.cancel).toBe(grant)
  expect(movementCancelAvailable(pilot)).toBe(true)
  while (world.tick < grant.expiresAt) stepPilot(pilot, idle)
  expect(pilot.defense.movementCommitment?.cancel).toBe(grant)
  expect(movementCancelAvailable(pilot)).toBe(false)
  const beforeRoleChange = snapshotPilot(pilot)
  setRole(pilot, 'mech')
  expect(pilot.defense.movementCommitment).toBeUndefined()
  expect(pilot.defense.movementActionSequence).toBeUndefined()
  restorePilot(pilot, beforeRoleChange)
  expect(pilot.defense.movementCommitment?.id).toBe(beforeRoleChange.defense.movementCommitment?.id)
  resetForPhase(pilot)
  expect(pilot.defense.movementActionSequence).toBeUndefined()
  expect(pilot.defense.movementCommitment).toBeUndefined()
})

it.each([true, false])('buffers an anticipatory Shift tap with a jet payoff only on a confirmed hit (%s)', hit => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 10))
  if (hit) {
    testBody(world, 'practice plate', plus(chestPoint(pilot.movement), vec(0, 0, -2)))
    addPropHurtbox(world, 'practice plate', [{ center: vec(), shape: sphereShape(0.4) }], createVitals())
  }
  stepPilot(pilot, { ...idle, combat: { ...idle.combat, meleePressed: true } })
  const boostTap = { ...idle, movement: { ...idle.movement, boostPressed: true } }
  stepPilot(pilot, boostTap)
  for (let i = 1; i < ticks(swordTuning.lightWindup); i++) stepPilot(pilot, idle)
  expect(pilot.movement.rocket.boosting).toBe(false)
  expect(pilot.movement.rocket.fuel).toBe(pilot.movement.tuning.rocket.capacity)
  const control = spawnPilot(arena(), pilot.spawn.position)
  restorePilot(control, snapshotPilot(pilot))
  resetForPhase(control)
  stepPilot(control, { ...idle, movement: { ...idle.movement, boost: true } })
  stepPilot(pilot, idle)
  expect(pilot.movement.rocket.boosting).toBe(hit)
  if (hit) {
    expect(pilot.defense.movementCommitment?.cancel?.consumed).toBe(true)
    expect(control.movement.velocity.z - pilot.movement.velocity.z).toBeGreaterThan(4)
  } else {
    for (let i = 0; i < pilotMovementCancel.jetInputBufferTicks; i++) stepPilot(pilot, idle)
    expect(pilot.defense.movementCommitment?.jetInputUntil).toBeUndefined()
    expect(pilot.movement.rocket.fuel).toBe(pilot.movement.tuning.rocket.capacity)
  }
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

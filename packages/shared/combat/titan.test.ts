import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { titanGrip, titanMovement, titanPounce, titanRoar, titanSmash } from '../../content/mechs/titan'
import { vec, length, minus, plus, scale, unit, flat, type Vec3 } from '../movement/math'
import { titanClearance } from '../movement/titan-motor'
import { type StageBox } from '../physics/stage'
import { type ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { contactSphere, motion, practiceMotor, transform } from './components'
import { setRole, type Pilot } from './combatant'
import { applyDamage } from './damage'
import { aimedPounce, damageEnergy, grip, held, sweepingStrike, thrown, transformation } from './operator-actions'
import { createVitals, ticks } from './rules'
import { addBody, spawnForceField } from './spatial'
import { addPropHurtbox, castPlayer } from './hitboxes'
import { titanView, chestPoint } from './aim'
import { armor } from './armor'
import { launchFlight } from './projectiles'
import { pilotWeapons } from '../../content/weapons/pilot'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat, type CombatWorld } from './world'
import type { TargetDefinition } from './practice-targets'

const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const wall: StageBox = { center: vec(0, 4, -9), size: vec(10, 8, 0.5), tone: 'wall' }
const block: StageBox = { center: vec(0, 4, -12), size: vec(30, 8, 6), tone: 'wall' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
}
const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function setup(solids = [floor], prediction = false, targets: TargetDefinition[] = []) {
  const world = createCombatWorld(solids, { prediction, targets })
  worlds.push(world)
  const titan = spawnPilot(world, vec(0, 0.018), { id: 'titan' })
  setRole(titan, 'mech')
  Object.assign(titan.vitals, createVitals(5000))
  const addPilot = (id: string, point: Vec3, hp = 250) => {
    const actor = spawnPilot(world, point, { id })
    Object.assign(actor.vitals, createVitals(hp))
    return actor
  }
  /** Steps the Titan, and any `others` with idle input. Pilots left out stay where they were placed. */
  const step = (combat: Partial<ArenaInput['combat']> = {}, count = 1,
    aim: Partial<ArenaInput['aim']> = {}, movement: Partial<ArenaInput['movement']> = {}, others: Pilot[] = []) => {
    for (let index = 0; index < count; index++) stepCombat(world, [
      { pilot: titan, input: { combat: { ...idle.combat, ...combat }, aim: { ...idle.aim, ...aim },
        movement: { ...idle.movement, ...movement } } },
      ...others.map(pilot => ({ pilot, input: idle })),
    ])
  }
  const at = {
    strike: () => world.entities.get(titan.id, sweepingStrike)!,
    pounce: () => world.entities.get(titan.id, aimedPounce)!,
    energy: () => world.entities.get(titan.id, damageEnergy)!,
    grip: () => world.entities.get(titan.id, grip),
  }
  const events = () => world.events.map(({ event }) => event)
  step({}, 3)
  return { world, titan, step, addPilot, at, events }
}

/** The pitch that points the Titan's camera ray, with yaw 0, at `point`. */
function pitchAt(titan: Pilot, point: Vec3) {
  const { origin } = titanView(titan.movement, titan.movement.position, { yaw: 0, pitch: 0 })
  return Math.asin(unit(minus(point, origin)).y)
}

it('runs fast, stops on a dime and flies on jets', () => {
  const { titan, step } = setup()
  step({}, 12, {}, { wish: vec(0, 0, -1) })
  expect(length(flat(titan.movement.velocity))).toBeCloseTo(titanMovement.runSpeed, 0)
  step({}, 30)
  expect(length(flat(titan.movement.velocity))).toBeLessThan(0.1)
  step({}, 1, {}, { jump: true })
  step({}, 40, {}, { jumpHeld: true })
  expect(titan.movement.position.y).toBeLessThan(titanMovement.jumpHeight + 0.5)
})

it('kills a pilot through armor, launches a survivor and empties its jets, and respects cover and protection', () => {
  const cover = { ...wall, center: vec(-1.7, 2, -2.6), size: vec(0.64, 4, 2) }
  const { world, step, addPilot, events } = setup([floor, cover])
  const feet = addPilot('feet', vec(0, 0.018, -1.5), 200)
  const air = addPilot('air', vec(1.65, 5.3, -3))
  const hidden = addPilot('covered', vec(-2.6, 0.018, -3.6))
  const protectedPilot = addPilot('protected', vec(1.9, 0.018, -4))
  protectedPilot.life.spawnProtectedUntil = 100
  world.entities.set(feet.id, armor, { value: 50, max: 50, share: 0.5 })
  step({ fireHeld: true, meleePressed: true })
  step({}, 18)
  expect(feet.vitals.value).toBe(0)
  expect(air.vitals.value).toBe(250 - titanSmash.damage)
  expect(air.movement.rocket.fuel).toBe(0)
  expect(length(air.movement.velocity)).toBeGreaterThan(10)
  expect(hidden.vitals.value).toBe(250)
  expect(protectedPilot.vitals.value).toBe(250)
  expect(events().filter(event => event.type === 'melee')).toHaveLength(1)
})

it('lets a parry survive the Smash, throws the parrier clear and locks the Titan', () => {
  const { world, titan, step, addPilot, events } = setup()
  const guard = addPilot('guard', vec(0, 0.018, -1.8))
  guard.defense.guard.until = 50
  step({ fireHeld: true })
  step({}, 12)
  expect(guard.vitals.value).toBe(250)
  expect(events().filter(event => event.type === 'parry')).toHaveLength(1)
  expect(guard.movement.velocity.z).toBeLessThan(-10)
  expect(titan.defense.attackLockUntil).toBeGreaterThan(world.tick - 10)
})

it('bats a deflectable shot inside the arc back at its shooter', () => {
  const { world, titan, step, addPilot } = setup()
  const shooter = addPilot('shooter', vec(0, 0.018, -30))
  const id = launchFlight(shooter, plus(chestPoint(titan.movement), vec(0, 0, -6)), vec(0, 0, 1),
    { ...pilotWeapons.pistol.flight, speed: 20 }, { kind: 'launcher', model: 'bolt' })
  step({ fireHeld: true })
  step({}, ticks(titanSmash.windup))
  const velocity = world.entities.get(id, motion)?.velocity
  expect(velocity?.z).toBeLessThan(0)
})

it('repeats a held Smash once per interval and lunges forward with each swing', () => {
  const { titan, step, events } = setup()
  step({ fireHeld: true, melee: true }, 1 + 2 * ticks(titanSmash.interval) + ticks(titanSmash.windup))
  expect(events().filter(event => event.type === 'melee')).toHaveLength(3)
  expect(titan.movement.position.z).toBeLessThan(-10)
})

it('pounces to the crosshair, farther with a longer hold, and lands with a shockwave scaled by the fall', () => {
  const run = (hold: number) => {
    const { titan, step, at, events } = setup()
    const pitch = pitchAt(titan, vec(1.35, 0, -20))
    step({ pounceHeld: true }, hold, { pitch })
    step({}, 1, { pitch })
    expect(at.pounce().flight).toBeDefined()
    expect(at.pounce().charges).toBe(titanPounce.charges - 1)
    step({}, 120, { pitch })
    expect(at.pounce().flight).toBeUndefined()
    const blasts = events().flatMap(event => event.type === 'area' ? [event] : [])
    expect(blasts).toHaveLength(1)
    return { z: blasts[0].point.z, radius: blasts[0].radius }
  }
  const tap = run(1)
  const full = run(ticks(titanPounce.fullHold))
  expect(full.z).toBeCloseTo(-20, -0.3)
  expect(tap.z).toBeGreaterThan(-11)
  expect(tap.z).toBeLessThan(-7)
  expect(full.radius).toBeGreaterThanOrEqual(tap.radius)
})

it('spends charges, recharges them one at a time and pounces in the air', () => {
  const { titan, step, at } = setup()
  step({ pounceHeld: true }, 2, { pitch: 0.6 })
  step({}, 1, { pitch: 0.6 })
  step({}, 10)
  expect(titan.movement.grounded).toBe(false)
  step({ pounceHeld: true }, 2, { pitch: 0.6 })
  step({}, 1, { pitch: 0.6 })
  expect(at.pounce().charges).toBe(0)
  step({ pounceHeld: true }, 2)
  step({}, 1)
  expect(at.pounce().holdSince).toBeUndefined()
  step({}, ticks(titanPounce.recharge) + 2)
  expect(at.pounce().charges).toBe(1)
  step({}, ticks(titanPounce.recharge))
  expect(at.pounce().charges).toBe(2)
})

it('keeps horizontal speed when pouncing again right after a landing', () => {
  const { titan, step, at } = setup()
  const pitch = pitchAt(titan, vec(1.35, 0, -25))
  step({ pounceHeld: true }, ticks(titanPounce.fullHold), { pitch })
  step({}, 1, { pitch })
  for (let index = 0; index < 200 && at.pounce().flight; index++) step({}, 1, { pitch })
  const carried = at.pounce().landingSpeed
  expect(carried).toBeGreaterThan(10)
  step({ pounceHeld: true }, 1, { pitch: -1 })
  step({}, 1, { pitch: -1 })
  expect(length(flat(titan.movement.velocity))).toBeGreaterThan(carried)
})

/** Pounces at a pilot frozen in the air across the arc, and returns once it is held. */
function grabbed(solids = [floor]) {
  const scene = setup(solids)
  const { titan, step, addPilot, at } = scene
  const victim = addPilot('victim', vec(1.35, 3.5, -10))
  const pitch = pitchAt(titan, vec(1.35, 0, -20))
  step({ pounceHeld: true }, ticks(titanPounce.fullHold), { pitch })
  step({}, 1, { pitch })
  for (let index = 0; index < 80 && !at.grip(); index++) step({}, 1, { pitch })
  expect(at.grip()?.target).toBe(victim.id)
  return { ...scene, victim, pitch }
}

it('grabs a pilot it touches in flight, carries it and spikes it on landing', () => {
  const { world, titan, step, at, victim, pitch, events } = grabbed()
  expect(world.entities.get(victim.id, held)?.holder).toBe(titan.id)
  step({}, 2, { pitch }, {}, [victim])
  expect(length(minus(victim.movement.position, titan.movement.position))).toBeLessThan(titanMovement.radius + titanGrip.reach + 4)
  for (let index = 0; index < 120 && at.pounce().flight; index++) step({}, 1, { pitch }, {}, [victim])
  expect(at.grip()).toBeUndefined()
  expect(world.entities.get(victim.id, held)).toBeUndefined()
  expect(victim.vitals.value).toBeLessThanOrEqual(250 - titanPounce.spike.damage)
  expect(victim.movement.velocity.y).toBeGreaterThan(0)
  expect(events().some(event => event.type === 'grab' && event.phase === 'hold')).toBe(true)
})

it('throws a held pilot along the aim as a bouncing body that bowls over another, credited to the Titan', () => {
  const { world, titan, step, addPilot, victim, events } = grabbed()
  step({}, ticks(0.2), { pitch: 0 }, {}, [victim])
  const start = { ...victim.movement.position }
  const bystander = addPilot('bystander', plus(start, vec(0, -0.5, -4)))
  step({ fire: true }, 1, { pitch: 0 }, {}, [victim])
  expect(world.entities.get(victim.id, thrown)?.thrower).toBe(titan.id)
  step({}, 8, { pitch: 0 }, {}, [victim])
  // The Titan's own pounce landing may also clip the bystander; the bowl is the first hit on it.
  const bowled = world.events.find(({ event }) => event.type === 'hit' && event.target === bystander.id)?.event
  expect(bowled?.type === 'hit' && bowled.amount).toBe(titanGrip.bowlDamage)
  expect(victim.vitals.value).toBeLessThanOrEqual(250 - titanGrip.impactDamage)
  expect(length(bystander.movement.velocity)).toBeGreaterThan(5)
  const credited = world.events.filter(({ owner, event }) => owner === titan.id && event.type === 'hit')
  expect(credited.map(({ event }) => event.type === 'hit' && event.target)).toEqual(expect.arrayContaining([bystander.id, victim.id]))
  expect(events().some(event => event.type === 'grab' && event.phase === 'throw')).toBe(true)
})

it('bounces a thrown pilot off a wall', () => {
  const { world, step, victim } = grabbed([floor, { ...wall, center: vec(0, 4, -24), size: vec(30, 12, 1) }])
  step({}, ticks(0.2), { pitch: 0 }, {}, [victim])
  step({ fire: true }, 1, { pitch: 0 }, {}, [victim])
  let bounced = false
  for (let index = 0; index < 60 && world.entities.get(victim.id, thrown); index++) {
    step({}, 1, { pitch: 0 }, {}, [victim])
    bounced ||= victim.movement.velocity.z > 1
  }
  expect(bounced).toBe(true)
})

it('throws a held pilot forward on its own when the hold runs out', () => {
  const { world, titan, step, victim } = grabbed([floor, { ...floor, center: vec(0, 9, -12), size: vec(40, 1, 40) }])
  step({}, ticks(titanGrip.duration) + 2, {}, {}, [victim])
  expect(world.entities.get(titan.id, grip)).toBeUndefined()
  expect(world.entities.get(victim.id, held)).toBeUndefined()
})

it('lets teammates break a hold with enough damage to the Titan', () => {
  const { world, titan, step, addPilot, victim } = grabbed()
  const rescuer = addPilot('rescuer', vec(10, 0.018, 0))
  applyDamage(world, { source: rescuer.id, target: titan.id, amount: titanGrip.rescueDamage - 1, delivery: 'weapon' })
  expect(world.entities.get(titan.id, grip)).toBeDefined()
  applyDamage(world, { source: rescuer.id, target: titan.id, amount: 1, delivery: 'weapon' })
  expect(world.entities.get(titan.id, grip)).toBeUndefined()
  expect(world.entities.get(victim.id, held)).toBeUndefined()
  expect(victim.movement.velocity.y).toBeGreaterThan(titanGrip.rescuePop - 1)
  step({}, 1)
})

it('releases a held pilot that dies before it respawns', () => {
  const { world, titan, step, victim } = grabbed()
  applyDamage(world, { source: 'fall', target: victim.id, amount: 999, delivery: 'environment' })
  step({}, 1)
  expect(world.entities.get(victim.id, held)).toBeUndefined()
  expect(world.entities.get(titan.id, grip)).toBeUndefined()
})

it('grabs and throws a practice target built from the same body and hurtbox components', () => {
  const { world, titan, step, at } = setup([floor], false,
    [{ id: 'target', position: vec(1.35, 3.5, -10), patrol: { offset: vec(), period: 1, airborne: true } }])
  const dummy = world.entities.get('target', practiceMotor)!
  const pitch = pitchAt(titan, vec(1.35, 0, -20))
  step({ pounceHeld: true }, ticks(titanPounce.fullHold), { pitch })
  step({}, 1, { pitch })
  for (let index = 0; index < 90 && !at.grip(); index++) step({}, 1, { pitch })
  expect(at.grip()?.target).toBe('target')
  step({}, ticks(0.2), { pitch: 0 })
  step({ fire: true }, 1, { pitch: 0.2 })
  expect(world.entities.get('target', thrown)).toBeDefined()
  expect(length(dummy.velocity)).toBeGreaterThan(titanGrip.throwSpeed - 2)
})

it('lets a deflectable shot hit a thrown pilot in flight without ending the throw', () => {
  const { world, step, addPilot, victim } = grabbed()
  step({}, ticks(0.2), { pitch: 0.3 }, {}, [victim])
  step({ fire: true }, 1, { pitch: 0.3 }, {}, [victim])
  const shooter = addPilot('shooter', plus(victim.movement.position, vec(6, 0, 0)))
  const lead = plus(chestPoint(victim.movement), scale(victim.movement.velocity, 1 / 60 + 6 / 230))
  launchFlight(shooter, chestPoint(shooter.movement), unit(minus(lead, chestPoint(shooter.movement))),
    pilotWeapons.sniper.flight, { kind: 'launcher', model: 'bolt' })
  const before = victim.vitals.value
  step({}, 2, { pitch: 0.3 }, {}, [victim])
  expect(victim.vitals.value).toBeLessThan(before)
  expect(world.entities.get(victim.id, thrown)).toBeDefined()
})

it('fills the Roar meter from hostile damage, then cuts the jets of nearby pilots, pushes them down and refills pounces', () => {
  const { world, titan, step, addPilot, at, events } = setup()
  const shooter = addPilot('shooter', vec(30, 0.018))
  const flier = addPilot('flier', vec(6, 8, 0))
  const far = addPilot('far', vec(0, 8, 40))
  applyDamage(world, { source: shooter.id, target: titan.id, amount: 5000 * titanRoar.damageFraction / 2, delivery: 'weapon' })
  expect(at.energy().value).toBe(50)
  applyDamage(world, { source: 'fall', target: titan.id, amount: 100, delivery: 'environment' })
  expect(at.energy().value).toBe(50)
  applyDamage(world, { source: shooter.id, target: titan.id, amount: 1500, delivery: 'weapon' })
  expect(at.energy().value).toBe(100)
  at.pounce().charges = 0
  step({ roarPressed: true })
  expect(at.energy().value).toBe(0)
  expect(flier.movement.rocket.fuel).toBe(100)
  step({}, ticks(titanRoar.windup))
  expect(flier.movement.rocket.fuel).toBe(0)
  expect(flier.movement.rocket.refuelIn).toBeCloseTo(titanRoar.jetLock)
  expect(flier.movement.velocity.y).toBeLessThan(-titanRoar.downward / 2)
  expect(far.movement.rocket.fuel).toBe(100)
  expect(at.pounce().charges).toBe(titanPounce.charges)
  expect(events().filter(event => event.type === 'action' && event.action === 'roar')).toHaveLength(2)
  step({}, ticks(1))
  expect(at.energy().until).toBeGreaterThan(world.tick)
})

it('grounds a pilot under a Skyhook field with a Roar: no jets until the lock ends', () => {
  const { world, titan, step, addPilot, at } = setup()
  const flier = addPilot('flier', vec(6, 6, 0))
  spawnForceField(world, 'skyhook', vec(6, 9, 0), 400, { radius: 8, strength: 40, cue: 'gravity' })
  at.energy().value = 100
  step({ roarPressed: true })
  step({}, ticks(titanRoar.windup), {}, {}, [flier])
  const boost = { ...idle, movement: { ...idle.movement, boost: true, boostPressed: true } }
  for (let index = 0; index < ticks(1); index++) {
    stepCombat(world, [{ pilot: titan, input: idle }, { pilot: flier, input: boost }])
    expect(flier.movement.rocket.boosting).toBe(false)
  }
  expect(flier.movement.rocket.fuel).toBe(0)
})

it.each(['aim', 'pounce', 'strike', 'roar'])('replays mid-%s identically from a snapshot', action => {
  const local = setup([floor, block])
  const replica = setup([floor, block], true)
  const { titan, step, at, events } = local
  if (action === 'aim') step({ pounceHeld: true }, 8, { pitch: -0.2 })
  else if (action === 'pounce') {
    step({ pounceHeld: true }, 12, { pitch: 0.2, yaw: Math.PI })
    step({}, 6, { yaw: Math.PI })
  } else if (action === 'strike') {
    step({ fireHeld: true })
    step({}, 2)
  } else {
    at.energy().value = 100
    step({ roarPressed: true })
  }
  const wire = (actor: typeof titan) => JSON.stringify(snapshotPilot(actor))
  const alreadyEmitted = events().length
  restorePilot(replica.titan, JSON.parse(wire(titan)))
  const held = action === 'aim' ? { pounceHeld: true } : {}
  const wish = {}
  for (let index = 0; index < 55; index++) {
    step(held, 1, action === 'pounce' ? { yaw: Math.PI } : { pitch: -0.2 }, wish)
    replica.step(held, 1, action === 'pounce' ? { yaw: Math.PI } : { pitch: -0.2 }, wish)
    expect(wire(replica.titan)).toBe(wire(titan))
  }
  const projected = (all: ReturnType<typeof events>) => all.filter(event => event.type === 'action' || event.type === 'melee')
  expect(projected(replica.events())).toEqual(projected(events().slice(alreadyEmitted)))
  expect(replica.events().some(event => event.type === 'area')).toBe(false)
})

it('roots a growing Titan where it stands until the transformation ends', () => {
  const { world, titan, step } = setup()
  world.entities.set(titan.id, transformation, { start: world.tick, until: world.tick + 30 })
  const start = { ...titan.movement.position }
  step({ fireHeld: true, pounceHeld: true }, 20, {}, { wish: vec(0, 0, -1), jump: true })
  expect(titan.movement.position.z).toBeCloseTo(start.z, 3)
  expect(world.events.some(({ event }) => event.type === 'melee')).toBe(false)
  step({}, 20, {}, { wish: vec(0, 0, -1) })
  expect(titan.movement.position.z).toBeLessThan(start.z - 0.5)
})

it('finds the nearest spot where the Titan fits under a low ceiling, and nothing under a full one', () => {
  const ceiling: StageBox = { center: vec(0, 3.5), size: vec(10, 1, 10), tone: 'deck' }
  const world = createCombatWorld([floor, ceiling])
  worlds.push(world)
  const site = titanClearance(world.terrain, vec(0, 0.018), true)!
  expect(site).toBeDefined()
  expect(Math.max(Math.abs(site.x), Math.abs(site.z))).toBeGreaterThan(5 + titanMovement.radius)
  const covered = createCombatWorld([floor, { ...ceiling, size: vec(150, 1, 150) }])
  worlds.push(covered)
  expect(titanClearance(covered.terrain, vec(0, 0.018), true)).toBeUndefined()
  expect(titanClearance(world.terrain, vec(20, 0.018), true)).toEqual(expect.objectContaining({ x: 20 }))
})

it('fills energy on an unrelated entity using the same damage and health capabilities', () => {
  const { world, at } = setup()
  const id = world.entities.create('capacitor')
  world.entities.set(id, transform, { position: vec(0, 3, 0) })
  addPropHurtbox(world, id, [{ shape: new RAPIER.Ball(1), center: vec() }], createVitals(80))
  const meter = { profile: at.energy().profile, value: 0, until: 0 }
  world.entities.set(id, damageEnergy, meter)
  applyDamage(world, { source: 'external', target: id, amount: 80 * titanRoar.damageFraction, delivery: 'weapon' })
  expect(meter.value).toBe(100)
})

it('sums simultaneous Smash launches independently of entity insertion order', () => {
  const result = (order: string[]) => {
    const { world, at } = setup()
    const neutral = world.entities.create('neutral target')
    const momentum = { velocity: vec() }
    addBody(world, neutral, { position: vec(0, 0.6, -2) }, momentum, { mass: 2 })
    world.entities.set(neutral, contactSphere, { radius: 0.5 })
    const sources = order.map(id => {
      const actor = spawnPilot(world, vec(id === 'a' ? -1 : 1, 0.018, 0), { id })
      world.entities.set(id, sweepingStrike, { profile: { ...at.strike().profile, lunge: 0 }, readyAt: 0 })
      return { pilot: actor, input: { ...idle, combat: { ...idle.combat, fire: true } } }
    })
    for (let index = 0; index <= ticks(0.12); index++) stepCombat(world, sources)
    return momentum.velocity
  }
  const forward = result(['a', 'b'])
  expect(forward.x).toBeCloseTo(0, 1)
  expect(forward.z).toBeLessThan(-10)
  expect(result(['b', 'a'])).toEqual(forward)
})

it('uses the scaled humanoid for hitscan and keeps the head at base damage', () => {
  const { titan, addPilot } = setup()
  const pilot = addPilot('normal', vec(5, 0.018, 0))
  const trace = (actor: typeof titan, x: number, y: number) =>
    castPlayer(actor, new RAPIER.Ray(vec(x, y, 5), vec(0, 0, -1)), actor.movement, 10)
  expect(trace(titan, 0, 0.22)).toMatchObject({ headshot: false })
  expect(trace(titan, 0, 6.0)).toMatchObject({ headshot: false })
  expect(trace(titan, 1.65, 2.8)).toBeUndefined()
  expect(trace(pilot, 5, 1.6)).toMatchObject({ headshot: true })
})


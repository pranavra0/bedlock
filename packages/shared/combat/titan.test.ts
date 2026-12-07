import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { titanLeap } from '../../content/mechs/titan'
import { vec, length, type Vec3 } from '../movement/math'
import { resetMovement } from '../movement/motor'
import { decodeInput, encodeInput } from '../match/protocol'
import { type StageBox } from '../physics/stage'
import { type ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { contactSphere, transform } from './components'
import { setRole } from './combatant'
import { applyDamage } from './damage'
import { landingOf } from './effects'
import { damageEnergy, directionalCharge, extraJump, landingAttack, sweepingStrike } from './operator-actions'
import { createVitals, ticks } from './rules'
import { addBody, impulseBody, spawnForceField, spawnRedirectSurface } from './spatial'
import { addPropHurtbox, castPlayer } from './hitboxes'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat, type CombatWorld } from './world'

const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const wall: StageBox = { center: vec(0, 4, -9), size: vec(10, 8, 0.5), tone: 'wall' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, reload: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
}
const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function setup(solids = [floor], prediction = false) {
  const world = createCombatWorld(solids, { prediction })
  worlds.push(world)
  const titan = spawnPilot(world, vec(0, 0.018), { id: 'titan' })
  setRole(titan, 'mech')
  const addPilot = (id: string, point: Vec3, hp = 250) => {
    const actor = spawnPilot(world, point, { id })
    Object.assign(actor.vitals, createVitals(hp))
    return actor
  }
  const step = (combat: Partial<ArenaInput['combat']> = {}, count = 1,
    aim: Partial<ArenaInput['aim']> = {}, movement: Partial<ArenaInput['movement']> = {}) => {
    for (let index = 0; index < count; index++) stepCombat(world, [
      { pilot: titan, input: { combat: { ...idle.combat, ...combat }, aim: { ...idle.aim, ...aim },
        movement: { ...idle.movement, ...movement } } },
    ])
  }
  const at = { charge: () => world.entities.get(titan.id, directionalCharge)!,
    slam: () => world.entities.get(titan.id, landingAttack)!,
    strike: () => world.entities.get(titan.id, sweepingStrike)!,
    energy: () => world.entities.get(titan.id, damageEnergy)!,
    jumps: () => world.entities.get(titan.id, extraJump)!.remaining,
  }
  const events = () => world.events.map(({ event }) => event)
  step({}, 3)
  return { world, titan, step, addPilot, at, events }
}

it('reaches leap height, uses one airborne press and refills after landing', () => {
  const { titan, step, at } = setup()
  step({}, 1, {}, { jump: true })
  step({}, 72, {}, { jumpHeld: true })
  expect(titan.movement.position.y).toBeCloseTo(9, 0)
  expect(at.jumps()).toBe(1)
  step({}, 1, {}, { jump: true, wish: vec(0, 0, -1) })
  expect(at.jumps()).toBe(0)
  expect(titan.movement.velocity.y).toBeCloseTo(titanLeap.lift - 0.2, 4)
  expect(titan.movement.velocity.z).toBeLessThan(-7)
  step({}, 1, {}, { jump: true })
  expect(titan.movement.velocity.y).toBeLessThan(13.8)
  step({}, 250)
  expect(titan.movement.grounded).toBe(true)
  expect(at.jumps()).toBe(1)
})

it('locks a steep launch direction after the windup and carries velocity at exit', () => {
  const { titan, step, at } = setup()
  step({ chargePressed: true })
  step({}, ticks(0.18), { yaw: Math.PI / 2, pitch: 1.1 })
  const direction = at.charge().active!.direction
  expect(length(direction!)).toBeCloseTo(1)
  step({}, ticks(0.48) - 1, { yaw: -Math.PI / 2, pitch: -1 })
  expect(at.charge().active).toBeUndefined()
  expect(titan.movement.position.y).toBeCloseTo(55 * Math.sin(1.1) * ticks(0.48) / 60, 0)
  expect(titan.movement.position.x).toBeLessThan(-11)
  expect(length(titan.movement.velocity)).toBeCloseTo(33)
})

it('sweeps along the floor, contacts a body-only prop once and stops at cover', () => {
  const { world, titan, step, addPilot, at, events } = setup([floor, wall])
  const near = addPilot('near', vec(0, 0.018, -4))
  const behind = addPilot('behind', vec(0, 0.018, -10.2))
  const prop = world.entities.create('unfamiliar crate')
  const propMotion = { velocity: vec() }
  addBody(world, prop, { position: vec(0.95, 0.65, -5) }, propMotion, { mass: 2 })
  world.entities.set(prop, contactSphere, { radius: 0.6 })
  step({ chargePressed: true })
  step({}, 45)
  expect(titan.movement.position.z).toBeLessThan(-6)
  expect(titan.movement.position.z).toBeGreaterThan(-8)
  expect(near.vitals.value).toBe(185)
  expect(behind.vitals.value).toBe(250)
  expect(propMotion.velocity.z).toBeLessThan(-6)
  expect(events().filter(event => event.type === 'hit' && event.target === near.id)).toHaveLength(1)
  expect(at.charge().cooldown).toBeGreaterThan(0)
  expect(length(titan.movement.velocity)).toBeLessThan(34)
})

it('strikes at feet height and in the air, hits each target once and respects cover and protection', () => {
  const cover = { ...wall, center: vec(-1.7, 2, -2.6), size: vec(0.64, 4, 2) }
  const { step, addPilot, events } = setup([floor, cover])
  const feet = addPilot('feet', vec(0, 0.018, -1.5))
  const air = addPilot('air', vec(1.65, 5.3, -3))
  const hidden = addPilot('covered', vec(-2.6, 0.018, -3.6))
  const protectedPilot = addPilot('protected', vec(1.9, 0.018, -4))
  protectedPilot.life.spawnProtectedUntil = 100
  step({ fireHeld: true, meleePressed: true })
  step({}, 18)
  expect(feet.vitals.value).toBe(125)
  expect(air.vitals.value).toBe(125)
  expect(hidden.vitals.value).toBe(250)
  expect(protectedPilot.vitals.value).toBe(250)
  expect(events().filter(event => event.type === 'melee')).toHaveLength(1)
})

it('locks a Seismic swing at activation, respects a parry and emits a single splash', () => {
  const { world, titan, step, addPilot, at, events } = setup()
  const guard = addPilot('guard', vec(0, 0.018, -1.8))
  const hit = addPilot('hit', vec(1.2, 0.018, -3.2))
  const splash = addPilot('splash', vec(2.25, 0.018, -0.6))
  guard.defense.guard.until = 50
  at.strike().empoweredAt = 0
  step({ fireHeld: true })
  step({}, 15)
  expect(guard.vitals.value).toBe(250)
  expect(hit.vitals.value).toBe(90)
  expect(splash.vitals.value).toBeLessThan(250)
  expect(splash.vitals.value).toBeGreaterThan(200)
  expect(events().filter(event => event.type === 'area' && event.blast === 'seismic')).toHaveLength(1)
  expect(events().filter(event => event.type === 'parry')).toHaveLength(1)
  expect(titan.defense.attackLockUntil).toBeGreaterThan(world.tick)
  expect(at.strike().empoweredAt - world.tick).toBeGreaterThan(ticks(11))
})

it.each(['miss', 'parry'])('consumes Seismic on a %s without a secondary blast', outcome => {
  const { step, addPilot, at, events } = setup()
  if (outcome === 'parry') addPilot('guard', vec(0, 0.018, -2)).defense.guard.until = 50
  at.strike().empoweredAt = 0
  step({ fire: true })
  step({}, 20)
  expect(at.strike().empoweredAt).toBeGreaterThan(ticks(11))
  expect(events().some(event => event.type === 'area')).toBe(false)
})

it('uses the physical landing, scales Cataclysm with descent speed and respects cover', () => {
  const run = (altitude: number) => {
    const { step, titan, addPilot, events } = setup([floor, { ...wall, center: vec(0, 4, -5) }])
    resetMovement(titan.movement, vec(0, altitude))
    const hidden = addPilot('hidden', vec(0, 0.018, -6))
    const exposed = addPilot('exposed', vec(2, 0.018, -3))
    step({ slamPressed: true })
    expect(landingOf(titan)).toBeDefined()
    step({}, 110)
    const blasts = events().filter(event => event.type === 'area')
    expect(blasts).toHaveLength(1)
    expect(blasts[0]).toMatchObject({ blast: 'cataclysm', point: { y: expect.closeTo(0.195, 1) } })
    expect(hidden.vitals.value).toBe(250)
    expect(exposed.vitals.value).toBeLessThan(250)
    return exposed.vitals.value
  }
  expect(run(22)).toBeLessThan(run(3))
})

it('clears commitments on an accepted launch and keeps the consumed cooldown', () => {
  const { world, titan, step, addPilot, at, events } = setup()
  const attacker = addPilot('attacker', vec(5, 0.018))
  resetMovement(titan.movement, vec(0, 19))
  step({ slamPressed: true })
  expect(at.slam().started).toBeDefined()
  impulseBody(world, titan.id, { vector: vec(35, 20), strong: true, cause: { kind: 'actor', source: attacker.id } })
  expect(titan.movement.rocket.plunge).toBe(0)
  expect(at.slam().started).toBeUndefined()
  expect(at.slam().cooldown).toBeGreaterThan(0)
  step({}, 100)
  expect(events().some(event => event.type === 'area')).toBe(false)
  expect(landingOf(titan)).toBeUndefined()
})

it('gains Overdrive from accepted hostile damage, modifies cooldown progress and expires', () => {
  const { world, titan, step, addPilot, at, events } = setup()
  const shooter = addPilot('shooter', vec(2, 0.018))
  const fire = (amount: number, source = shooter.id, delivery: 'weapon' | 'environment' = 'weapon') =>
    applyDamage(world, { source, target: titan.id, amount, delivery })
  Object.assign(titan.vitals, createVitals(600))
  titan.life.spawnProtectedUntil = world.tick + 1
  fire(50)
  step()
  fire(5, titan.id)
  fire(5, 'fall', 'environment')
  expect(at.energy().value).toBe(0)
  fire(90)
  expect(at.energy().value).toBe(50)
  fire(120)
  expect(at.energy().value).toBe(100)
  at.charge().cooldown = 20
  step({ overdrivePressed: true })
  expect(at.energy().value).toBe(0)
  expect(at.charge().cooldown).toBe(18)
  step()
  expect(at.charge().cooldown).toBe(15)
  expect(shooter.vitals.value).toBe(250)
  expect(length(shooter.movement.velocity)).toBeGreaterThan(0)
  fire(100)
  expect(at.energy().value).toBe(0)
  expect(events().filter(event => event.type === 'area' && event.blast === 'overdrive')).toHaveLength(1)
  step({}, ticks(6))
  fire(90)
  expect(at.energy().value).toBe(50)
  fire(250, 'fall', 'environment')
  expect(at.energy()).toBeUndefined()
})

it('fills energy on an unrelated entity using the same damage and health capabilities', () => {
  const { world, at } = setup()
  const id = world.entities.create('capacitor')
  world.entities.set(id, transform, { position: vec(0, 3, 0) })
  addPropHurtbox(world, id, [{ shape: new RAPIER.Ball(1), center: vec() }], createVitals(80))
  const meter = { profile: at.energy().profile, value: 0, until: 0 }
  world.entities.set(id, damageEnergy, meter)
  applyDamage(world, { source: 'external', target: id, amount: 24, delivery: 'weapon' })
  expect(meter.value).toBe(100)
})

it('replays locked charge and held input, with no remote damage in prediction', () => {
  const server = setup()
  const peer = setup([floor], true)
  const { titan, world, step, at } = server
  const remote = peer.addPilot('remote', vec(0, 0.018, -4))
  step({ chargePressed: true })
  step({}, 15)
  restorePilot(peer.titan, JSON.parse(JSON.stringify(snapshotPilot(titan))))
  const reused = decodeInput(encodeInput(1, 0, { ...idle,
    combat: { ...idle.combat, fireHeld: true, chargePressed: true, slamPressed: true, overdrivePressed: true },
  }, true, titan.life.revision), true)
  expect(reused.combat).toMatchObject({ fireHeld: true, chargePressed: false, slamPressed: false, overdrivePressed: false })
  for (let index = 0; index < 16; index++) {
    step(reused.combat)
    peer.step(reused.combat)
    expect(JSON.stringify(snapshotPilot(peer.titan))).toBe(JSON.stringify(snapshotPilot(titan)))
  }
  expect(world.events.filter(({ event }) => event.type === 'action' && event.action === 'charge')).toHaveLength(2)
  expect(remote.vitals.value).toBe(250)
  setRole(titan, 'pilot')
  restorePilot(peer.titan, snapshotPilot(titan))
  expect(peer.world.entities.get(peer.titan.id, directionalCharge)).toBeUndefined()
  expect(at.charge()).toBeUndefined()
})

it.each([false, true])('cancels a plunge on an unfamiliar redirect surface with recharge %s', recharge => {
  const { titan, world, step, at, events } = setup()
  resetMovement(titan.movement, vec(0, 7))
  world.entities.get(titan.id, extraJump)!.remaining = 0
  spawnRedirectSurface(world, 'unfamiliar surface', vec(0, 0.04, -2.4), 200,
    { normal: vec(0, 1), direction: vec(1, 1, 0), speed: 28, radius: 6, reuse: 30, rechargeAirJump: recharge, cue: 'bouncePad' })
  step({ slamPressed: true })
  step({}, 40)
  expect(events().some(event => event.type === 'ability' && event.cue === 'bounce')).toBe(true)
  expect(events().some(event => event.type === 'area')).toBe(false)
  expect(landingOf(titan)).toBeUndefined()
  expect(at.slam().started).toBeUndefined()
  expect(at.jumps()).toBe(Number(recharge))
})

it('pushes on charge through a force field and retains an unused air jump', () => {
  const { world, titan, step, at } = setup()
  resetMovement(titan.movement, vec(0, 15))
  spawnForceField(world, 'unfamiliar field', vec(15, 16, -10), 120, { radius: 42, strength: 125 })
  step({ chargePressed: true })
  step({}, ticks(0.18) + ticks(0.48) - 1)
  expect(titan.movement.position.x).toBeGreaterThan(1)
  expect(at.charge().active).toBeUndefined()
  expect(at.jumps()).toBe(1)
  step({}, 1, {}, { jump: true })
  expect(at.jumps()).toBe(0)
})

it.each(['leap', 'plunge', 'strike', 'overdrive'])('restores mid-%s and clears one-shot events after confirmation', action => {
  const local = setup()
  const replica = setup([floor], true)
  const { titan, step, at, events } = local
  if (action === 'leap') {
    step({}, 1, {}, { jump: true })
    step({}, 20)
    step({}, 1, {}, { jump: true })
  } else if (action === 'plunge') {
    resetMovement(titan.movement, vec(0, 17))
    step({ slamPressed: true })
    step({}, 7)
  } else if (action === 'strike') {
    at.strike().empoweredAt = 0
    step({ fireHeld: true })
    step({}, 2)
  } else {
    at.energy().value = 100
    at.charge().cooldown = 400
    step({ overdrivePressed: true })
    step({}, 5)
  }

  const wire = (actor: typeof titan) => JSON.stringify(snapshotPilot(actor))
  const alreadyEmitted = events().length
  restorePilot(replica.titan, JSON.parse(wire(titan)))
  for (let index = 0; index < 55; index++) {
    step()
    replica.step()
    expect(wire(replica.titan)).toBe(wire(titan))
  }
  const projected = (all: ReturnType<typeof events>) => all.filter(event => event.type === 'action' || event.type === 'melee')
  expect(projected(replica.events())).toEqual(projected(events().slice(alreadyEmitted)))
  expect(replica.events().some(event => event.type === 'area')).toBe(false)

  if (action === 'plunge') {
    const settled = setup()
    restorePilot(settled.titan, JSON.parse(wire(titan)))
    settled.step({}, 20)
    expect(settled.events().some(event => event.type === 'area')).toBe(false)
    expect(events().filter(event => event.type === 'area')).toHaveLength(1)
  }
})

it('sums simultaneous launches independently of entity insertion order', () => {
  const result = (order: string[]) => {
    const { world, at } = setup()
    const neutral = world.entities.create('neutral target')
    const momentum = { velocity: vec() }
    addBody(world, neutral, { position: vec(0, 0.6, -2) }, momentum, { mass: 2 })
    world.entities.set(neutral, contactSphere, { radius: 0.5 })
    const sources = order.map(id => {
      const actor = spawnPilot(world, vec(id === 'a' ? -1 : 1, 0.018, 0), { id })
      world.entities.set(id, sweepingStrike, { profile: at.strike().profile, readyAt: 0, empoweredAt: ticks(12) })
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

it('repeats a held primary only after a complete cycle', () => {
  const { step, events } = setup()
  step({ fireHeld: true, melee: true, meleePressed: true }, 1 + 2 * ticks(0.85) + ticks(0.12))
  expect(events().filter(event => event.type === 'melee')).toHaveLength(3)
})

it('rejects Cataclysm over void and during an ordinary low hop', () => {
  const voidStage = setup([])
  resetMovement(voidStage.titan.movement, vec(0, 15))
  voidStage.step({ slamPressed: true })
  expect(voidStage.at.slam().cooldown).toBe(0)
  expect(voidStage.events().some(event => event.type === 'area')).toBe(false)

  const low = setup()
  resetMovement(low.titan.movement, vec(0, 1.4))
  low.step({ slamPressed: true })
  expect(low.at.slam().cooldown).toBe(0)
  low.step({}, 80)
  expect(low.events().some(event => event.type === 'area')).toBe(false)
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

it('collects charge contact with a pilot who moves out of the sweep during the same tick', () => {
  const { titan, world, addPilot, step } = setup()
  resetMovement(titan.movement, vec(0, 6))
  step({ chargePressed: true })
  step({}, ticks(0.18) - 1)
  const target = addPilot('crossing', vec(1.24, titan.movement.position.y, -0.2))
  target.movement.velocity = vec(54)
  stepCombat(world, [{ pilot: titan, input: idle }, { pilot: target, input: idle }])
  expect(target.movement.position.x).toBeGreaterThan(2)
  expect(target.vitals.value).toBe(185)
})

import { landingOf } from './effects'
import { equipAbility } from './abilities'
import { pilotView } from './presentation'
import { clearFlights } from './flight-components'
import { flightViews } from './projectiles'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { operatorMotor } from './components'
import { disposeCombatWorld, createCombatWorld, spawnPilot, stepCombat, stepPilot } from './world'
import { impulseMovement, resetMovement } from '../movement/motor'
import { meteorPlan } from './meteor'
import { dockedMuzzle, droneOf } from './drone'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { aimPose } from './aim'
import { decodeInput, encodeInput } from '../match/protocol'
import { canShoot } from './weapons'
import { type Pilot } from './combatant'
import { recovering } from './reaction'
import { pilotSnapshotView, restorePilot, snapshotPilot } from './combat-snapshot'
import { setPracticeLoadout } from './practice'
import type { ArenaInput } from './combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities, type Ability } from '../../content/abilities/pilot'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { stageSurface, type StageBox } from '../physics/stage'
import { createVitals, ticks } from './rules'
import { TICK } from '../movement/tuning'
import { swordMomentum, swordTuning } from '../../content/weapons/pilot'
import { parryTuning, pilotDash } from '../../content/combat/pilot'
import { dashState } from './recovery'
import { addBody, impulseBody, queueImpulse } from './spatial'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const wall: StageBox = { center: vec(0, 2, -4), size: vec(12, 6, 0.5), tone: 'wall' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: true },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })

function stage(solids = [floor], arenaBounds?: { x: number; z: number }) {
  const world = createCombatWorld(solids, { authoritative: true, arenaBounds })
  const make = (id: string, position: Vec3, yaw = 0) => {
    const spawn = { ...position, y: position.y + 0.018 }
    const arena = spawnPilot(world, spawn, { id, spawnYaw: yaw, seed: 1, baseHealth: 100 })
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
  /** Equips Meteor and settles the aim, short of the press that sends the gunbot to cast it. */
  const diveWindup = (arena: Pilot, aim?: Controls['aim']) => {
    setPracticeLoadout(arena, { ability: 'meteor' })
    step({ [arena.id]: { aim } })
  }
  /** The gunbot casts Meteor: the pilot dives toward the camera's aim point. */
  const dive = (arena: Pilot, aim?: Controls['aim']) => {
    diveWindup(arena, aim)
    step({ [arena.id]: { combat: { deployPressed: true }, aim } })
    expect(arena.movement.rocket.plunge).toBeGreaterThan(0)
  }
  /** Equips an ability, sends the gunbot to perform it and waits for its deployed form. */
  const deploy = (arena: Pilot, ability: Ability, aim?: Controls['aim']) => {
    setPracticeLoadout(arena, { ability })
    step({ [arena.id]: { combat: { deployPressed: true }, aim } })
    const drone = droneOf(arena)!
    for (let tick = 0; tick < 90 && drone.phase !== 'deployed'; tick++) step({ [arena.id]: { aim } })
    expect(drone.phase).toBe('deployed')
    return drone
  }
  return { make, step, dive, diveWindup, deploy, events: () => world.events.map(({ event }) => event) }
}

/** A hostile strong launch from `source`, like a rocket blast. */
function blast(target: Pilot, source: Pilot, strength = 26) {
  const away = unit(flat(minus(target.movement.position, source.movement.position)))
  queueImpulse(target.world, target.id, { vector: scale(unit(plus(away, vec(0, 0.36))), strength), strong: true,
    cause: { kind: 'actor', source: source.id } })
}

it('launches enemies with a giant dodgeball that survives repeated bounces and snapshot restore', () => {
  const reboundWall: StageBox = { center: vec(0, 5, 14.25), size: vec(24, 10, 0.5), tone: 'wall' }
  const { make, step, events } = stage([floor, reboundWall], { x: 18, z: 22 })
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -10))
  step({}, 90)
  setPracticeLoadout(caster, { ability: 'dodgeball' })
  step({ caster: { combat: { deployPressed: true }, aim: { pitch: -0.12 } } })
  expect(droneOf(caster)?.phase).toBe('deployed')
  const first = snapshotPilot(caster)
  const entities = snapshotCombatEntities(caster.world)
  expect(entities[0].flight?.style).toMatchObject({ ability: 'dodgeball' })
  clearFlights(caster.world, caster.id)
  restorePilot(caster, first)
  restoreCombatEntities(caster.world, JSON.parse(JSON.stringify(entities)))
  expect(snapshotPilot(caster)).toEqual(first)
  for (let tick = 0; tick < 30 && enemy.movement.velocity.z > -10; tick++) step()
  expect(enemy.movement.velocity.z).toBeLessThan(-10)
  expect(enemy.vitals.value).toBe(100)
  // The drone rides inside the ball, a tick behind its flight.
  expect(length(minus(droneOf(caster)!.pose.position, flightViews(caster.world, caster.id)[0].position))).toBeLessThan(1)
  expect(length(caster.movement.velocity)).toBe(0)
  const cues = () => events().flatMap(event => event.type === 'ability' && event.ability === 'dodgeball' ? [event] : [])
  expect(cues().filter(event => event.cue === 'impact')).toHaveLength(1)
  step({}, 105)
  const bounces = cues().filter(event => event.cue === 'bounce')
  expect(bounces.filter(event => event.point.y < 0.2).length).toBeGreaterThan(1)
  expect(bounces.some(event => Math.abs(event.point.z + 22) < 0.1 || Math.abs(event.point.z - 14) < 0.1)).toBe(true)
  expect(flightViews(caster.world, caster.id)).toHaveLength(1)
  step({}, ticks(pilotAbilities.dodgeball.duration))
  expect(flightViews(caster.world, caster.id)).toHaveLength(0)
})

it('throws a Twister that carries a rival up its funnel, spares its thrower and flies home', () => {
  const { make, step, events } = stage()
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(0, 0, -7))
  step({}, 90)
  setPracticeLoadout(caster, { ability: 'twister' })
  step({ caster: { combat: { deployPressed: true }, aim: { pitch: -0.05 } } })
  const drone = droneOf(caster)!
  expect(drone).toMatchObject({ phase: 'deployed', ability: 'twister' })
  expect(pilotView(caster).fields).toHaveLength(1)
  let lifted = 0
  for (let tick = 0; tick < 70; tick++) {
    step()
    lifted = Math.max(lifted, enemy.movement.position.y)
  }
  expect(lifted).toBeGreaterThan(1)
  expect(enemy.vitals.value).toBeLessThan(100)
  expect(caster.movement.position.y).toBeLessThan(0.1)
  for (let tick = 0; tick < 300 && drone.phase !== 'docked'; tick++) step()
  expect(drone.phase).toBe('docked')
  expect(pilotView(caster).fields).toHaveLength(0)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'twister', cue: 'cast' }))
})

it('damages visible enemies when a Meteor dive lands', () => {
  const { make, step, dive } = stage([floor, { ...wall, center: vec(0, 2, -2) }])
  const caster = make('caster', vec())
  const enemy = make('enemy', vec(2, 0, 0))
  const covered = make('covered', vec(0, 0, -3))
  step({}, 90)
  resetMovement(caster.movement, vec(0, 5.6))
  dive(caster, { pitch: -1.2 })
  expect(enemy.vitals.value).toBe(100)
  step({ caster: { aim: { pitch: -1.2 } } }, 40)
  expect(caster.movement.grounded).toBe(true)
  expect(enemy.vitals.value).toBeLessThan(100 - pilotAbilities.meteor.damage + 1)
  expect(covered.vitals.value).toBe(100)
})

it('scales Meteor damage with distance above the landing surface and caps the bonus', () => {
  function slam(drop: number, floorY = 0) {
    const surface = { ...floor, center: vec(0, floorY - 0.5) }
    const { make, step, dive } = stage([surface])
    const caster = make('caster', vec(0, drop + floorY, 0))
    const aim = { ...idle.aim, pitch: -1.2 }
    const { target } = meteorPlan(caster, aim)
    const enemy = make('enemy', plus(target, vec(1)))
    dive(caster, aim)
    step({ caster: { aim } }, 100)
    expect(caster.movement.grounded).toBe(true)
    return 100 - enemy.vitals.value
  }

  const low = slam(5)
  expect(low).toBeGreaterThanOrEqual(pilotAbilities.meteor.damage)
  expect(slam(5, 12)).toBe(low)
  expect(slam(14)).toBeGreaterThan(low)
  expect(slam(45)).toBe(pilotAbilities.meteor.maxDamage)
})

it('matches the reticle on open ground and brakes without carrying WASD or entry momentum', () => {
  const { make, step, diveWindup, events } = stage()
  const caster = make('caster', vec(0, 14, 0))
  const aim = { ...idle.aim, pitch: -0.95 }
  diveWindup(caster, aim)
  const { origin, direction } = aimPose(caster.look.aimRig, caster.movement, caster.movement.position, aim, 0)
  const hit = stageSurface(caster.world.terrain, origin, direction, 32)!
  const target = plus(origin, scale(direction, hit.timeOfImpact))
  expect(length(flat(minus(meteorPlan(caster, aim).target, target)))).toBeLessThan(0.15)
  expect(meteorPlan(caster, idle.aim).target.z).toBeLessThan(-20)

  impulseMovement(caster.movement, vec(-40, 9, -15))
  step({ caster: { aim, combat: { deployPressed: true } } })
  const landing = landingOf(caster)!
  expect(length(flat(minus(landing.point, target)))).toBeLessThan(2)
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
  const { make, step, dive, events } = stage()
  const caster = make('caster', vec(0, 18, 0))
  const initial = { ...idle.aim, pitch: -0.9 }
  dive(caster, initial)
  step({ caster: { aim: initial } }, 8)
  const first = landingOf(caster)!
  const aim = { ...initial, yaw: -Math.PI / 2, pitch: -1.1 }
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
  const { make, step, dive, events } = stage([floor, { ...wall, center: vec(-2.4, 2, -7.2), size: vec(2.2, 4, 0.6) }])
  const caster = make('caster', vec(0, 9, 0))
  const aim = { ...idle.aim, pitch: -1.2 }
  dive(caster, aim)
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
  const dealt = 100 - insideBoth.vitals.value
  expect(dealt).toBeGreaterThanOrEqual(pilotAbilities.meteor.damage)
  expect(dealt).toBeLessThan(pilotAbilities.meteor.maxDamage)
  for (const target of [insideBoth, rear, diagonal]) {
    expect(target.vitals.value).toBe(100 - dealt)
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
  const initial = { ...idle.aim, pitch: -0.95 }
  authoritative.dive(server, initial)
  prediction.diveWindup(client, initial)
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

it('parries simultaneous air heavies from the front and rear and staggers both attackers', () => {
  const { make, step, events } = stage()
  const defender = make('guard', vec(0, 6, 0))
  const first = make('first', vec(-1, 6, -2.8), Math.PI)
  const second = make('second', vec(1, 6, 2.8))
  const heavy = (from: Vec3, pressed = false) => ({ combat: { melee: true, meleePressed: pressed }, aim: { yaw: Math.atan2(from.x, from.z) } })
  const a = first.movement.position
  const b = second.movement.position
  step({ first: heavy(a, true), second: heavy(b, true) })
  step({ first: heavy(a), second: heavy(b) }, ticks(swordTuning.heavyWindup) - 2)
  step({ guard: { combat: { parryPressed: true } }, first: heavy(a), second: heavy(b) })
  step({ first: { aim: heavy(a).aim }, second: { aim: heavy(b).aim } })
  const pressed = defender.world.tick - 1
  expect(defender.vitals.value).toBe(100)
  expect(events().filter(event => event.type === 'parry')).toHaveLength(2)
  expect(defender.defense.guard.readyAt).toBe(Math.max(defender.world.tick, pressed + ticks(parryTuning.repeatDelay)))
  expect(defender.defense.guard.attackAt).toBe(defender.world.tick + ticks(parryTuning.successRecovery))
  for (const attacker of [first, second]) {
    expect(attacker.defense.staggerUntil).toBe(defender.world.tick + ticks(parryTuning.stagger))
    expect(recovering(attacker)).toBe(false)
    expect(attacker.swordControl.swordSwing).toBeUndefined()
  }
  expect(defender.defense.punish?.until).toBe(defender.world.tick + ticks(parryTuning.stagger))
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
  step({ target: hold })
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
  step({ heavy: hold }, ticks(swordTuning.lightWindup) - 1)
  step()
  expect(light.vitals.value).toBe(100 - swordTuning.heavyDamage)
  expect(heavy.vitals.value).toBe(100 - swordTuning.damage)
  expect(light.swordControl.swordSwing).toBeUndefined()
})

it('stops a parried heavy from hitting on later active ticks and delays its gunfire', () => {
  const { make, step, events } = stage()
  const a = make('a', vec())
  const b = make('b', vec(0, 0, -3.6))
  step({ a: { combat: { melee: true, meleePressed: true } } }, ticks(swordTuning.heavyWindup))
  step({ a: { combat: { fire: true } }, b: { combat: { parryPressed: true } } })
  const shots = () => a.world.events.filter(({ event }) => event.type === 'shot' && event.source === 'a')
  expect(snapshotPilot(a).swordControl.swordSwing).toBeUndefined()
  expect(shots()).toHaveLength(0)
  expect(canShoot(a)).toBe(true)
  expect(b.vitals.value).toBe(100)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'parry', source: 'b', attacker: 'a', heavy: true }))
  expect(a.defense.attackLockUntil).toBe(a.world.tick + ticks(parryTuning.stagger))
  expect(a.defense.staggerUntil).toBe(a.world.tick + ticks(parryTuning.stagger))
  expect(b.defense.punish).toEqual({ target: 'a', until: a.world.tick + ticks(parryTuning.stagger) })
  step({ a: { combat: { melee: true, fire: true } } }, 13)
  expect(b.vitals.value).toBe(100)
  expect(shots()).toHaveLength(0)
})

it('limits total displacement impulse and preserves the first recovery window near a wall', () => {
  const { make, step } = stage([floor, wall])
  const a = make('a', vec(-0.7, 0, 1))
  const b = make('b', vec(0, 0, 1.5))
  const c = make('c', vec(0.7, 0, 1))
  const d = make('d', vec(0, 0, -2.65))
  for (const source of [a, b, c]) blast(d, source)
  step()
  expect(d.defense.recovery.impulseUsed).toBeCloseTo(24)
  const recoveredAt = d.defense.recovery.until
  blast(d, a)
  step()
  expect(d.defense.recovery.until).toBe(recoveredAt)
  step({ d: { movement: { boost: true, wish: vec(1) } } }, 17)
  expect(recovering(d)).toBe(false)
  expect(d.movement.position.z).toBeGreaterThan(-3.75)
  expect(d.movement.position.x).toBeGreaterThan(0)
})

it('rolls a Big Wheel where the camera looks, puts the blade away, runs a rival over and bails out on E', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec())
  const enemy = make('enemy', vec(0, 0, -14))
  step({}, 60)
  setPracticeLoadout(pilot, { ability: 'wheel' })
  step({ pilot: { combat: { deployPressed: true } } })
  const drone = droneOf(pilot)!
  expect(drone).toMatchObject({ phase: 'deployed', ability: 'wheel' })
  for (let tick = 0; tick < 120 && enemy.vitals.value === 100; tick++) step({ pilot: { combat: { meleePressed: true, melee: true } } })
  expect(enemy.vitals.value).toBeLessThan(100)
  expect(length(enemy.movement.velocity)).toBeGreaterThan(8)
  expect(events().some(event => event.type === 'melee' || event.type === 'shot')).toBe(false)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'wheel', cue: 'impact' }))
  step({ pilot: { combat: { deployPressed: true } } })
  expect(drone.phase).toBe('recalling')
})

it('carries a fully charged aerial heavy farther than a grounded heavy', () => {
  const { make, step } = stage()
  const ground = make('ground', vec(4, 0, 0))
  const air = make('air', vec(-4, 10, 0))
  const charge = { combat: { meleePressed: true, melee: true } }
  const hold = { combat: { melee: true } }
  step({ ground: charge, air: charge })
  step({ ground: hold, air: hold }, ticks(swordTuning.heavyWindup) + 20)
  step({}, 17)
  expect(ground.movement.position.z).toBeLessThan(-4)
  expect(air.movement.position.z).toBeLessThan(ground.movement.position.z - 3)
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
  expect(pilot.movement.velocity.z).toBeCloseTo(velocity.z / (1 + pilot.movement.tuning.airDrag * Math.abs(velocity.z) * TICK))
  expect(before.z - pilot.movement.position.z + pilot.movement.velocity.z * TICK)
    .toBeCloseTo(swordTuning.lunge * 0.72 * (1 + momentum * swordMomentum.light.lungeBonus))
})

it('captures approach speed at heavy activation and replays the lunge across snapshots', () => {
  const live = stage()
  const pilot = live.make('pilot', vec(0, 10))
  const copy = spawnPilot(createCombatWorld([floor], { prediction: true }), pilot.spawn.position, { id: pilot.id, baseHealth: pilot.baseline.health })
  arenas.push(copy)
  const hold = { combat: { melee: true } }
  live.step({ pilot: { combat: { melee: true, meleePressed: true } } })
  live.step({ pilot: hold }, ticks(swordTuning.heavyWindup) - 1)
  expect(pilot.swordControl.swordSwing).toBeUndefined()
  pilot.movement.velocity = vec(0, 3, -22)
  restorePilot(copy, JSON.parse(JSON.stringify(pilotSnapshotView(pilot))))

  const pitch = 0.3
  const direction = vec(0, Math.sin(pitch), -Math.cos(pitch))
  const velocity = pilot.movement.velocity
  const expected = Math.min(1, Math.max(0, (dot(direction, velocity) - swordMomentum.minimumSpeed)
    / (swordMomentum.fullBonusSpeed - swordMomentum.minimumSpeed)))
  expect(expected).toBeGreaterThan(0)
  const release = { ...idle, aim: { ...idle.aim, pitch } }
  const before = pilot.movement.position
  stepPilot(pilot, release)
  stepPilot(copy, release)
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

it('keeps a pilot launched into a wall steerable at exit', () => {
  const { make, step } = stage([floor, wall])
  const caster = make('caster', vec())
  const target = make('target', vec(0, 0, -3))
  step({}, 30)
  blast(target, caster)
  step({}, 7)
  expect(Math.abs(target.movement.velocity.z)).toBeLessThan(1)
  expect(target.movement.position.z).toBeGreaterThan(-4)
  step({ target: { movement: { boost: true, wish: vec(1) } } }, 17)
  expect(recovering(target)).toBe(false)
  expect(target.movement.velocity.x).toBeGreaterThan(2)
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
  expect(dot(dash.direction, heading)).toBeCloseTo(1)
  expect(dot(minus(pilot.movement.position, before), heading)).toBeGreaterThan(0.23)
  const delta = minus(pilot.movement.velocity, control.movement.velocity)
  expect(dot(delta, heading)).toBeCloseTo(pilotDash.burstSpeed)
  // The dash costs a share of the base tank; a fresh pilot's tank is smaller (patchHeadlines).
  expect(pilot.movement.rocket.fuel).toBeCloseTo(capacity - pilot.baseline.movement.rocket.capacity * pilotDash.fuelFraction)
  expect(pilot.movement.rocket.refuelIn).toBe(refuelDelay)
})

it('retains lateral momentum and accounts for dash fuel before sustained jet fuel', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec(0, 20))
  const control = make('control', vec(15, 20))
  const dash = dashState(pilot)!
  const { capacity, consumption } = pilot.movement.tuning.rocket
  const base = pilot.baseline.movement.rocket.capacity
  pilot.movement.velocity = control.movement.velocity = vec(10, 0, 12)
  const boost = { movement: { boost: true } }
  step({ pilot: { ...boost, combat: { dashPressed: true } }, control: boost })
  expect(pilot.movement.velocity.x).toBeCloseTo(control.movement.velocity.x)
  expect(pilot.movement.velocity.z).toBeCloseTo(control.movement.velocity.z * pilotDash.opposingRetention - pilotDash.burstSpeed)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(capacity - pilot.baseline.movement.rocket.capacity * pilotDash.fuelFraction - TICK * consumption)
  const readyAt = dash.readyAt
  expect(readyAt).toBe(pilot.world.tick + pilotDash.rearmTicks)
  step({ pilot: { combat: { dashPressed: true } } })
  expect(dash.readyAt).toBe(readyAt)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)

  step({}, readyAt - pilot.world.tick - 1)
  pilot.movement.rocket.fuel = base * pilotDash.fuelFraction - 0.01
  step({ pilot: { combat: { dashPressed: true } } })
  expect(dash.readyAt).toBe(readyAt)
  expect(pilot.movement.rocket.fuel).toBeCloseTo(base * pilotDash.fuelFraction - 0.01)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)
  pilot.movement.rocket.fuel = base * pilotDash.fuelFraction
  step({ pilot: { ...boost, combat: { dashPressed: true } } })
  expect(pilot.movement.rocket.fuel).toBe(0)
  expect(pilot.movement.rocket.boosting).toBe(false)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(2)
})

it('clips an ordinary dash against terrain', () => {
  const cover = { ...wall, center: vec(0, 2, -0.72), size: vec(12, 6, 0.1) }
  const { make, step, events } = stage([floor, cover])
  const pilot = make('pilot', vec())
  resetMovement(pilot.movement, pilot.spawn.position)
  pilot.movement.velocity = vec(0, 0, -45)
  step({ pilot: { combat: { dashPressed: true } } })
  expect(pilot.movement.position.z - pilot.movement.tuning.radius).toBeGreaterThan(cover.center.z + 0.05 - 0.01)
  expect(pilot.movement.velocity.z).toBeGreaterThan(-1)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)
})

it('keeps a light swing active through jet, dash and sliding', () => {
  const { make, step, events } = stage([floor, { ...wall, center: vec(0, 4, -25) }])
  const pilot = make('pilot', vec(0, 3))
  const slider = make('slider', vec(10))
  slider.movement.velocity = vec(0, 0, -18)
  const held = { movement: { boost: true } }
  const slide = { movement: { crouch: true } }
  step({ pilot: { ...held, combat: { meleePressed: true } }, slider: { ...slide, combat: { meleePressed: true } } })
  step({ pilot: held, slider: slide }, ticks(swordTuning.lightWindup))
  expect(pilot.movement.rocket.boosting).toBe(true)
  const swing = pilot.swordControl.swordSwing
  expect(swing?.momentum).toBeDefined()
  expect(slider.swordControl.swordSwing?.momentum).toBeGreaterThan(0)
  expect(slider.movement.sliding).toBe(true)
  step({ pilot: { ...held, combat: { dashPressed: true } } })
  expect(pilot.movement.rocket.boosting).toBe(true)
  expect(pilot.swordControl.swordSwing).toBe(swing)
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)
})

it('parries simultaneous swings and holds dash until the commitment ends', () => {
  const { make, step, events } = stage([floor, { ...wall, center: vec(0, 2, -16) }])
  const pilot = make('pilot', vec())
  make('first', vec(-0.3, 0, -2), Math.PI)
  make('second', vec(0.3, 0, -2), Math.PI)
  step({}, 10)
  const heavy = { combat: { melee: true } }
  step({ first: { combat: { melee: true, meleePressed: true } }, second: { combat: { melee: true, meleePressed: true } } })
  step({ first: heavy, second: heavy }, ticks(swordTuning.heavyWindup) - 3)
  step({ pilot: { combat: { dashPressed: true }, movement: { wish: vec(0, 0, 1) } }, first: heavy, second: heavy })
  step({ pilot: { combat: { parryPressed: true }, movement: { boost: true } }, first: heavy, second: heavy })
  step({ pilot: { movement: { boost: true } } })
  expect(events().filter(event => event.type === 'parry')).toHaveLength(2)
  const dash = dashState(pilot)!
  expect(dash.commitment?.kind).toBe('parry')
  const guard = { ...pilot.defense.guard }
  const fuel = pilot.movement.rocket.fuel
  step({ pilot: { combat: { dashPressed: true }, movement: { wish: vec(0, 0, 1) } } })
  expect(events().filter(event => event.type === 'dash')).toHaveLength(1)
  expect(pilot.movement.rocket.fuel).toBe(fuel)

  step({}, Math.max(dash.commitment!.until, dash.readyAt) - pilot.world.tick)
  expect(dash.commitment).toBeUndefined()
  step({ pilot: { combat: { dashPressed: true }, movement: { wish: vec(0, 0, 1) } } })
  expect(pilot.movement.rocket.fuel).toBeCloseTo(fuel - pilot.baseline.movement.rocket.capacity * pilotDash.fuelFraction)
  expect(pilot.defense.guard).toEqual(guard)
  const bursts = events().filter(event => event.type === 'dash')
  expect(bursts).toHaveLength(2)
  expect(bursts[1].direction.z).toBeCloseTo(1)
})

it('buffers a dash through the short parry recovery and keeps the pressed heading', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec())
  make('attacker', vec(0, 0, -2), Math.PI)
  const heavy = { combat: { melee: true } }
  step({ attacker: { combat: { melee: true, meleePressed: true } } })
  step({ attacker: heavy }, ticks(swordTuning.heavyWindup) - 2)
  step({ pilot: { combat: { parryPressed: true } }, attacker: heavy })
  step()
  expect(events().some(event => event.type === 'parry')).toBe(true)

  const dash = dashState(pilot)!
  const until = dash.commitment!.until
  step({ pilot: { combat: { dashPressed: true }, movement: { wish: vec(1, 0, 0) } } })
  expect(events().some(event => event.type === 'dash')).toBe(false)
  step({}, Math.max(0, until - pilot.world.tick))
  step()

  const burst = events().find(event => event.type === 'dash')
  expect(burst).toMatchObject({ type: 'dash' })
  if (burst?.type === 'dash') expect(burst.direction.x).toBeCloseTo(1)
})

it('releases dash when parry movement recovery ends and blocks it when another guard starts', () => {
  for (const newGuard of [false, true]) {
    const { make, step, events } = stage()
    const pilot = make('pilot', vec())
    make('attacker', vec(0, 0, -2), Math.PI)
    const heavy = { combat: { melee: true } }
    step({ attacker: { combat: { melee: true, meleePressed: true } } })
    step({ attacker: heavy }, ticks(swordTuning.heavyWindup) - 2)
    step({ pilot: { combat: { parryPressed: true } }, attacker: heavy })
    step()
    expect(events().some(event => event.type === 'parry')).toBe(true)
    const dash = dashState(pilot)!
    expect(dash.commitment?.kind).toBe('parry')
    step({ pilot: { combat: { dashPressed: true } } })
    expect(events().some(event => event.type === 'dash')).toBe(false)
    step({}, Math.max(dash.commitment!.until, pilot.defense.guard.readyAt) - pilot.world.tick)
    expect(dash.commitment).toBeUndefined()
    step({ pilot: { combat: { dashPressed: true, parryPressed: newGuard } } })
    // The earlier dash press auto-fires as soon as the short parry movement recovery clears.
    expect(events().filter(event => event.type === 'dash')).toHaveLength(newGuard ? 1 : 2)
    if (!newGuard) continue

    const fuel = pilot.movement.rocket.fuel
    const dashCount = events().filter(event => event.type === 'dash').length
    step({ pilot: { combat: { dashPressed: true } } })
    expect(pilot.movement.rocket.fuel).toBe(fuel)
    expect(events().filter(event => event.type === 'dash')).toHaveLength(dashCount)
  }
})

it('lets a dash feint a preparing heavy, then blocks dash from commitment through the whiff while jets keep reduced thrust', () => {
  for (const feint of [true, false]) {
    const { make, step, events } = stage([floor, { ...wall, center: vec(0, 2, -45) }])
    const pilot = make('pilot', vec())
    step({}, 10)
    const hold = { movement: { boost: true }, combat: { melee: true } }
    step({ pilot: { ...hold, combat: { ...hold.combat, meleePressed: true } } })
    step({ pilot: hold }, ticks(feint ? swordTuning.heavyCue : swordTuning.heavyCommit))
    expect(pilot.movement.rocket.boosting).toBe(true)
    const fuel = pilot.movement.rocket.fuel
    step({ pilot: { ...hold, combat: { ...hold.combat, dashPressed: true } } })
    if (feint) {
      expect(events().some(event => event.type === 'dash')).toBe(true)
      expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'feint' }))
      expect(pilot.movement.rocket.fuel).toBeLessThan(fuel - pilot.movement.tuning.rocket.capacity * pilotDash.fuelFraction + 1)
      step({ pilot: hold }, ticks(swordTuning.heavyWindup))
      expect(events().some(event => event.type === 'melee')).toBe(false)
      continue
    }
    expect(events().some(event => event.type === 'dash')).toBe(false)
    step({ pilot: hold }, ticks(swordTuning.heavyWindup) + ticks(swordTuning.heavyActive) - ticks(swordTuning.heavyCommit) - 1)
    expect(pilot.swordControl.swordSwing).toBeUndefined()
    step({ pilot: { combat: { dashPressed: true }, movement: { boost: true } } })
    expect(events().some(event => event.type === 'dash')).toBe(false)
  }
})

it('keeps launch steering recovery when Shift is pressed during a launch', () => {
  const { make, step, events } = stage()
  const launcher = make('launcher', vec())
  const pilot = make('pilot', vec(0, 6, -5))
  const cause = { kind: 'actor', source: launcher.id } as const
  impulseBody(pilot.world, pilot.id, { vector: vec(0, 2, -18), strong: true, cause })
  const { until, resistUntil } = pilot.defense.recovery
  const wish = vec(1)
  step({ pilot: { movement: { wish, boost: true, boostPressed: true }, combat: { dashPressed: true } } })
  expect(recovering(pilot)).toBe(true)
  expect(pilot.defense.recovery).toMatchObject({ until, resistUntil })
  expect(dashState(pilot)?.readyAt).toBe(0)
  expect(events().some(event => event.type === 'dash')).toBe(false)
})

it('flies a Wild Goose toward the crosshair while the body stands idle, explodes on a rival and spends its only charge', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec())
  const enemy = make('enemy', vec(6, 0, -22))
  step({}, 60)
  equipAbility(pilot.abilities, 'goose')
  step({ pilot: { combat: { deployPressed: true } } })
  const drone = droneOf(pilot)!
  expect(drone).toMatchObject({ phase: 'deployed', ability: 'goose' })
  expect(pilot.abilities.equipped).toBeUndefined()
  const body = { ...pilot.movement.position }
  for (let tick = 0; tick < 240 && drone.phase === 'deployed'; tick++) {
    const toward = unit(minus(plus(enemy.movement.position, vec(0, 1.2)), drone.pose.position))
    step({ pilot: { aim: { yaw: Math.atan2(-toward.x, -toward.z), pitch: Math.asin(toward.y) },
      movement: { wish: vec(0, 0, -1), jump: true }, combat: { meleePressed: true, melee: true } } })
  }
  expect(drone.phase).toBe('recalling')
  expect(enemy.vitals.value).toBeLessThan(100)
  expect(length(flat(minus(pilot.movement.position, body)))).toBeLessThan(0.1)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'goose', cue: 'impact' }))
})

it('cruises, boosts with held forward through the wire input, and turns back when forward is released', () => {
  const { make, step, deploy, events } = stage()
  const pilot = make('pilot', vec())
  const drone = deploy(pilot, 'goose')
  const { cruiseSpeed, topSpeed } = pilotAbilities.goose
  step({}, 30)
  expect(length(drone.motion.velocity)).toBeCloseTo(cruiseSpeed)
  const command = { ...idle, combat: { ...idle.combat, forwardHeld: true } }
  const held = decodeInput(encodeInput(1, 0, command, true, 0), true)
  expect(held.combat.forwardHeld).toBe(true)
  expect(decodeInput(encodeInput(1, 0, command, false, 0), true).combat.forwardHeld).toBe(false)
  step({ pilot: held }, 36)
  expect(length(drone.motion.velocity)).toBeCloseTo(topSpeed)
  const snapshot = snapshotPilot(pilot)
  const tick = pilot.world.tick
  const reverse = { pilot: { aim: { yaw: Math.PI } } }
  step(reverse, 46)
  expect(length(drone.motion.velocity)).toBeCloseTo(cruiseSpeed)
  expect(drone.facing.z).toBeCloseTo(1)
  const end = snapshotPilot(pilot).drone
  restorePilot(pilot, snapshot)
  pilot.world.tick = tick
  step(reverse, 46)
  expect(snapshotPilot(pilot).drone).toEqual(end)
  step({ pilot: { combat: { deployPressed: true } } })
  expect(drone.phase).toBe('recalling')
  expect(events().filter(event => event.type === 'area' && event.blast === 'goose')).toHaveLength(1)
})

it('triggers the Goose on a prop hurtbox only once it can reach the target through cover', () => {
  const partition: StageBox = { center: vec(0, 2, -2.5), size: vec(.2, 4, 5), tone: 'wall' }
  const { make, step, deploy, events } = stage([floor, partition])
  const pilot = make('pilot', vec())
  const world = pilot.world
  const id = world.entities.create('test prop')
  const muzzle = dockedMuzzle(pilot)
  const pose = { position: vec(-.58, muzzle.y, -2.4) }
  addBody(world, id, pose, { velocity: vec() }, { mass: 1 })
  const vitals = createVitals(100)
  addPropHurtbox(world, id, [{ center: vec(), shape: sphereShape(.25) }], vitals)
  const drone = deploy(pilot, 'goose')
  step({}, 8)
  expect(drone.phase).toBe('deployed')
  expect(vitals.value).toBe(100)
  pose.position = plus(drone.pose.position, vec(0, 0, -1.1))
  step()
  expect(drone.phase).toBe('recalling')
  expect(vitals.value).toBeLessThan(100)
  expect(events().filter(event => event.type === 'area' && event.blast === 'goose')).toHaveLength(1)
})

it('blasts a cone with the Boombox, louder each charge, and refills the set in practice', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  const front = make('front', vec(0, 0, -5))
  const behind = make('behind', vec(0, 0, 5))
  step({}, 60)
  setPracticeLoadout(pilot, { ability: 'boombox' })
  const shout = () => {
    step({ pilot: { combat: { deployPressed: true } } })
    for (let tick = 0; tick < 60 && droneOf(pilot)!.phase !== 'docked'; tick++) step()
    expect(droneOf(pilot)!.phase).toBe('docked')
  }
  step({ pilot: { combat: { deployPressed: true } } })
  step({}, 2)
  expect(front.vitals.value).toBeLessThan(100)
  expect(front.movement.velocity.z).toBeLessThan(-5)
  expect(behind.vitals.value).toBe(100)
  expect(pilot.abilities.charges).toBe(2)
  const first = 100 - front.vitals.value
  for (let tick = 0; tick < 60 && droneOf(pilot)!.phase !== 'docked'; tick++) step()
  const before = front.vitals.value
  resetMovement(front.movement, vec(0, 0.018, -5))
  shout()
  expect(before - front.vitals.value).toBeGreaterThan(first)
  shout()
  expect(pilot.abilities).toMatchObject({ equipped: 'boombox', charges: 3 })
})

it('rejects a deploy with no ability equipped without sending the gunbot', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step({ pilot: { combat: { deployPressed: true } } })
  expect(droneOf(pilot)?.phase).toBe('docked')
  expect(pilot.abilities.rejection?.reason).toBe('No ability')
})

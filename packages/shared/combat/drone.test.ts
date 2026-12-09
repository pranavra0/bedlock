import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { disposeCombatWorld, createCombatWorld, practicePolicy, spawnPilot, stepCombat, type CombatPolicy } from './world'
import { operatorMotor } from './components'
import type { ArenaInput } from './combat-input'
import type { Pilot } from './combatant'
import { aimPose, chestPoint } from './aim'
import { pilotView } from './presentation'
import { applyDamage } from './damage'
import { impulseBody } from './spatial'
import { setPracticeLoadout, type PracticeLoadout } from './practice'
import { droneId, droneOf } from './drone'
import { canShoot } from './weapons'
import { ticks } from './rules'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { droneTuning } from '../../content/drone/gunbot'
import { pilotAbilities, type Ability } from '../../content/abilities/pilot'
import { pilotWeapons } from '../../content/weapons/pilot'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

// Abilities the content never ships, built from existing forms under new ids.
const abilities = pilotAbilities as unknown as Record<string, unknown>
const testAbility = 'test-lift' as Ability
abilities[testAbility] = { name: 'Test lift', symbol: '?', description: '', color: 0xffffff, price: 1,
  kind: 'pad', radius: 1, duration: 4, reuse: 0.5, speed: 12 }
// A gunbot that only hovers, so a test can push it around without its form acting on anyone.
const inertAbility = 'test-inert' as Ability
abilities[inertAbility] = { name: 'Test inert', symbol: '?', description: '', color: 0xffffff, price: 1,
  kind: 'field', radius: 0.2, duration: 30, strength: 0 }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })
afterAll(() => {
  delete abilities[testAbility]
  delete abilities[inertAbility]
})

function stage(policy?: CombatPolicy) {
  const world = createCombatWorld([floor], { authoritative: true, policy })
  const make = (id: string, position: Vec3, yaw = 0) => {
    const arena = spawnPilot(world, { ...position, y: position.y + 0.018 }, { id, spawnYaw: yaw, seed: 1 })
    arena.life.spawnProtectedUntil = 0
    if (world.entities.query(operatorMotor).length === 1) arenas.push(arena)
    return arena
  }
  const step = (controls: Record<string, Controls> = {}, count = 1) => {
    for (let index = 0; index < count; index++) {
      const turns = [...world.entities.values(operatorMotor)].map(pilot => {
        const input = controls[pilot.id]
        return { pilot, input: {
          aim: { ...idle.aim, yaw: pilot.spawn.yaw, ...input?.aim },
          movement: { ...idle.movement, ...input?.movement },
          combat: { ...idle.combat, ...input?.combat },
        } }
      })
      stepCombat(world, turns, true, false)
    }
  }
  /** Equips an ability, sends the pilot's gunbot to perform it and waits for its deployed form. */
  const deploy = (arena: Pilot, ability: Ability, aim?: Controls['aim'], loadout: PracticeLoadout = {}) => {
    setPracticeLoadout(arena, { ...loadout, ability })
    step({ [arena.id]: { combat: { deployPressed: true }, aim } })
    const drone = droneOf(arena)!
    for (let tick = 0; tick < 120 && drone.phase !== 'deployed'; tick++) step({ [arena.id]: { aim } })
    expect(drone.phase).toBe('deployed')
    return drone
  }
  return { world, make, step, deploy, events: () => world.events.map(({ event }) => event) }
}

/** Yaw and pitch that put the camera ray through `point`. */
function lookAt(arena: Pilot, point: Vec3) {
  let aim = { ...arena.look.aim, ads: true }
  for (let index = 0; index < 3; index++) {
    const { origin } = aimPose(arena.look.aimRig, arena.movement, arena.movement.position, aim, arena.look.recoil)
    const toward = unit(minus(point, origin))
    aim = { ...aim, yaw: Math.atan2(-toward.x, -toward.z), pitch: Math.asin(toward.y) - arena.look.recoil }
  }
  return aim
}

it('runs an ability id the content never ships through its deployed form and recall, holding fire while it is out', () => {
  const { make, step, deploy, events } = stage()
  const pilot = make('pilot', vec())
  setPracticeLoadout(pilot, { weapon: 'smg', ability: testAbility })
  step({ pilot: { combat: { fire: true } } })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'shot', weapon: 'smg' }))
  step({}, ticks(1 / pilotWeapons.smg.rate) + 1)
  deploy(pilot, testAbility, { pitch: -1 }, { weapon: 'smg' })
  const pad = pilotView(pilot).pads[0]
  expect(pad).toMatchObject({ cue: testAbility })
  expect(pad.normal.y).toBeGreaterThan(0.9)
  expect(canShoot(pilot)).toBe(false)
  const shots = () => events().filter(event => event.type === 'shot' && event.source === pilot.id).length
  const before = shots()
  step({ pilot: { combat: { fire: true } } }, 6)
  expect(shots()).toBe(before)
  step({ pilot: { combat: { deployPressed: true } } })
  expect(pilotView(pilot).pads).toHaveLength(0)
  for (let tick = 0; tick < 120 && !canShoot(pilot); tick++) step()
  expect(canShoot(pilot)).toBe(true)
  expect(pilot.abilities.equipped).toBe(testAbility)
})

it('redirects a drone knocked into a rival pad, but not off the pad it is holding', () => {
  const { make, step, deploy, events, world } = stage()
  const padder = make('padder', vec(6, 0, 0))
  const owner = make('owner', vec(-6, 0, 0))
  const pad = deploy(padder, 'bouncePad', { pitch: -1.1 })
  const padPoint = pad.pose.position
  const drone = deploy(owner, inertAbility, { pitch: 0.2 })
  drone.pose.position = plus(padPoint, vec(0, 1.6, 0))
  drone.motion.velocity = vec()
  impulseBody(world, droneId(owner.id), { vector: vec(0, -12, 0), strong: true, cause: { kind: 'actor', source: padder.id } })
  expect(drone.motion.velocity.y).toBeLessThan(-15)
  for (let tick = 0; tick < 12 && drone.motion.velocity.y < 0; tick++) step()
  expect(drone.motion.velocity.y).toBeGreaterThan(5)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'bouncePad', cue: 'bounce', source: owner.id }))

  // The pad drone itself ignores its own pad when knocked through it.
  const before = pad.pose.position
  impulseBody(world, droneId(padder.id), { vector: vec(0, -4, 0), strong: true, cause: { kind: 'actor', source: owner.id } })
  step()
  expect(pad.motion.velocity.y).toBeLessThanOrEqual(0)
  expect(pad.pose.position.y).toBeLessThanOrEqual(before.y)
})

it('pulls a rival drone into a Skyhook field', () => {
  const { make, step, deploy } = stage()
  const hooker = make('hooker', vec(0, 0, 4))
  const rival = make('rival', vec(6, 0, 4))
  const field = deploy(hooker, 'gravity', { pitch: -0.15 })
  const center = field.pose.position
  const drone = deploy(rival, inertAbility, { pitch: 0.2 })
  drone.pose.position = plus(center, vec(3, 0.5, 0))
  drone.motion.velocity = vec()
  const start = length(minus(drone.pose.position, center))
  step({}, 20)
  expect(length(minus(drone.pose.position, center))).toBeLessThan(start - 0.3)
})

it('lets a blade bat a deployed gunbot and damage it', () => {
  const { make, step, deploy, world } = stage()
  const owner = make('owner', vec(0, 0, -16), Math.PI)
  const batter = make('batter', vec(3, 0, -8))
  const drone = deploy(owner, inertAbility, { yaw: Math.PI, pitch: 0.25 })
  drone.pose.position = vec(0, 6, -8)
  drone.motion.velocity = vec()
  const target = drone.pose.position
  batter.movement.position = plus(vec(target.x, target.y - 1.3, target.z), vec(1.6, 0, 0))
  batter.movement.velocity = vec()
  batter.movement.grounded = false
  const swing = lookAt(batter, target)
  step({ batter: { aim: swing, combat: { meleePressed: true } } })
  for (let tick = 0; tick < 20 && drone.vitals.value === droneTuning.health; tick++) step({ batter: { aim: swing } })
  expect(world.events.map(({ event }) => event)).toContainEqual(expect.objectContaining({ type: 'hit', delivery: 'melee', target: droneId(owner.id) }))
  expect(drone.vitals.value).toBeLessThan(droneTuning.health)
  expect(length(drone.motion.velocity)).toBeGreaterThan(0.5)
})

it('reboots a gunbot destroyed while recalling, keeps its ability equipped, and keeps the pilot from shooting until it is back', () => {
  const { make, step, deploy, world, events } = stage()
  const pilot = make('pilot', vec())
  const rival = make('rival', vec(8, 0, 0))
  const drone = deploy(pilot, inertAbility, { pitch: -0.3 })
  step({ pilot: { combat: { deployPressed: true } } })
  expect(drone.phase).toBe('recalling')
  step()
  applyDamage(world, { source: rival.id, target: droneId(pilot.id), amount: droneTuning.health, delivery: 'weapon',
    point: drone.pose.position })
  step()
  expect(drone.phase).toBe('rebooting')
  expect(events()).toContainEqual(expect.objectContaining({ type: 'drone', phase: 'destroyed', ability: inertAbility }))
  expect(drone.ability).toBeUndefined()
  expect(pilot.abilities.equipped).toBe(inertAbility)
  expect(canShoot(pilot)).toBe(false)
  step({ pilot: { combat: { fire: true, deployPressed: true } } }, ticks(droneTuning.reboot) - 3)
  expect(events().filter(event => event.type === 'shot' && event.source === pilot.id)).toHaveLength(0)
  expect(drone.phase).toBe('rebooting')
  step({}, 3)
  expect(drone.phase).toBe('docked')
  expect(drone.vitals.value).toBe(droneTuning.health)
  expect(canShoot(pilot)).toBe(true)
})

it('lands a 120 ms shooter’s lead on a strafing target only with spawn-time lag compensation', () => {
  const lag = Math.round(0.12 * 60)
  function duel(compensate: boolean) {
    const history: Vec3[] = []
    const { make, step, world } = stage({ ...practicePolicy,
      latency: () => compensate ? lag : 0,
      rewind: (_source, target) => {
        const position = history[world.tick - lag]
        return compensate && position ? { position, height: target.movement.height } : undefined
      } })
    const shooter = make('shooter', vec())
    const runner = make('runner', vec(-8, 0, -24))
    const strafe = { runner: { movement: { wish: vec(1, 0, 0) } } }
    for (let tick = 0; tick < 60; tick++) {
      step(strafe)
      history[world.tick] = { ...runner.movement.position }
    }
    const velocity = flat(runner.movement.velocity)
    expect(length(velocity)).toBeGreaterThan(5)
    // The shooter sees the runner `lag` ticks late and leads that image by the bolt's flight time.
    const seen = history[world.tick - lag]
    const muzzle = chestPoint(shooter.movement)
    const flight = length(minus(seen, muzzle)) / pilotWeapons.pistol.flight.speed
    const aimPoint = plus(chestPoint({ ...runner.movement, position: seen }), scale(velocity, flight))
    const aim = lookAt(shooter, aimPoint)
    step({ ...strafe, shooter: { aim, combat: { fire: true } } })
    history[world.tick] = { ...runner.movement.position }
    for (let tick = 0; tick < 30; tick++) {
      step({ ...strafe, shooter: { aim } })
      history[world.tick] = { ...runner.movement.position }
    }
    return runner.vitals.value
  }
  expect(duel(true)).toBeLessThan(100)
  expect(duel(false)).toBe(100)
})

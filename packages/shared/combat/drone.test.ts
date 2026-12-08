import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { disposeCombatWorld, createCombatWorld, practicePolicy, spawnPilot, stepCombat, type CombatPolicy } from './world'
import { operatorMotor, transform } from './components'
import type { ArenaInput } from './combat-input'
import type { Pilot } from './combatant'
import { aimPose, chestPoint } from './aim'
import { tetherOf } from './effects'
import { pilotView } from './presentation'
import { applyDamage } from './damage'
import { impulseBody } from './spatial'
import { setPracticeModule } from './practice'
import { droneId, droneOf, type HeldModule } from './drone'
import { canShoot } from './weapons'
import { ticks } from './rules'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { droneModules, droneTuning, type DroneModule, type ModuleId } from '../../content/drone/modules'
import { pilotWeapons } from '../../content/weapons/pilot'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

// A module the content never ships: an existing weapon and an existing deployed form under a new id.
const testModule = 'test-lift' as ModuleId
const modules = droneModules as unknown as Record<string, DroneModule>
modules[testModule] = { name: 'Test lift', symbol: '?', color: 0xffffff, weapon: 'rifle', shotCost: 10, deployDrain: 0,
  deployed: { kind: 'pad', ability: 'bouncePad' } }
// A drone that only hovers, so a test can push it around without its form acting on anyone.
const inertModule = 'test-inert' as ModuleId
modules[inertModule] = { name: 'Test inert', symbol: '?', color: 0xffffff, weapon: 'pistol', shotCost: 0, deployDrain: 0,
  deployed: { kind: 'mirror', radius: 0.2, cue: 'mirror' } }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })
afterAll(() => {
  delete modules[testModule]
  delete modules[inertModule]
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
  /** Sends a pilot's drone out with a module and waits until its deployed form is armed. */
  const deploy = (arena: Pilot, module: ModuleId, aim?: Controls['aim']) => {
    setPracticeModule(arena, module)
    step({ [arena.id]: { combat: { deployPressed: true }, aim } })
    const drone = droneOf(arena)!
    for (let tick = 0; tick < 120 && (drone.phase !== 'deployed' || world.tick < drone.armedAt); tick++) step({ [arena.id]: { aim } })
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

it('runs a module id the content never ships through firing, charge, its deployed form and recall', () => {
  const { make, step, deploy, events } = stage()
  const pilot = make('pilot', vec())
  setPracticeModule(pilot, testModule)
  step({ pilot: { combat: { fire: true } } })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'shot', weapon: 'rifle' }))
  expect(droneOf(pilot)!.charge).toBe(droneTuning.charge - 10)
  step({}, ticks(1 / pilotWeapons.rifle.rate))
  deploy(pilot, testModule, { pitch: -1 })
  const pad = pilotView(pilot).pads[0]
  expect(pad).toMatchObject({ cue: 'bouncePad' })
  expect(pad.normal.y).toBeGreaterThan(0.9)
  step({ pilot: { combat: { deployPressed: true } } })
  expect(pilotView(pilot).pads).toHaveLength(0)
})

it('redirects a drone knocked into a rival pad, but not off the pad it is holding', () => {
  const { make, step, deploy, events, world } = stage()
  const padder = make('padder', vec(6, 0, 0))
  const owner = make('owner', vec(-6, 0, 0))
  const pad = deploy(padder, 'rocket', { pitch: -1.1 })
  const padPoint = pad.pose.position
  const drone = deploy(owner, inertModule, { pitch: 0.2 })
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
  const field = deploy(hooker, 'hook', { pitch: -0.15 })
  const center = field.pose.position
  const drone = deploy(rival, inertModule, { pitch: 0.2 })
  drone.pose.position = plus(center, vec(3, 0.5, 0))
  drone.motion.velocity = vec()
  const start = length(minus(drone.pose.position, center))
  step({}, 20)
  expect(length(minus(drone.pose.position, center))).toBeLessThan(start - 0.3)
})

it('latches a grapple onto a moving drone, follows it, and lets a blade cut the tether by batting the drone', () => {
  const { make, step, deploy, world } = stage()
  const owner = make('owner', vec(0, 0, -16), Math.PI)
  const climber = make('climber', vec())
  const batter = make('batter', vec(3, 0, -8))
  const drone = deploy(owner, inertModule, { yaw: Math.PI, pitch: 0.25 })
  drone.pose.position = vec(0, 6, -8)
  const aim = lookAt(climber, drone.pose.position)
  step({ climber: { aim, combat: { grapplePressed: true, grappleHeld: true } } })
  const cable = tetherOf(climber)
  expect(cable?.anchor).toBe(droneId(owner.id))
  drone.motion.velocity = vec(9, 0, 0)
  step({ climber: { aim, combat: { grappleHeld: true } } }, 4)
  expect(tetherOf(climber)?.point.x).toBeGreaterThan(0.2)
  expect(world.entities.get(droneId(owner.id), transform)!.position.x).toBeGreaterThan(0.2)

  // The batter swings at the drone. Any strong enough knock frees the climber.
  const target = drone.pose.position
  resetBesideDrone(batter, target)
  const swing = lookAt(batter, target)
  step({ climber: { aim, combat: { grappleHeld: true } }, batter: { aim: swing, combat: { meleePressed: true } } })
  for (let tick = 0; tick < 20 && tetherOf(climber); tick++) step({ climber: { aim, combat: { grappleHeld: true } }, batter: { aim: swing } })
  expect(tetherOf(climber)).toBeUndefined()
  expect(world.events.map(({ event }) => event)).toContainEqual(expect.objectContaining({ type: 'hit', delivery: 'melee', target: droneId(owner.id) }))
  expect(drone.vitals.value).toBeLessThan(droneTuning.health)

  function resetBesideDrone(pilot: Pilot, point: Vec3) {
    pilot.movement.position = plus(vec(point.x, point.y - 1.3, point.z), vec(1.6, 0, 0))
    pilot.movement.velocity = vec()
    pilot.movement.grounded = false
  }
})

it('reboots a drone destroyed while recalling, spills what it carried, and keeps the pilot from shooting until it is back', () => {
  const spills: { at: Vec3; chips: number; modules: HeldModule[] }[] = []
  const { make, step, deploy, world, events } = stage({ ...practicePolicy,
    droneSpill: (_owner, at, chips, held) => { spills.push({ at, chips, modules: [...held] }) } })
  const pilot = make('pilot', vec())
  const rival = make('rival', vec(8, 0, 0))
  const drone = deploy(pilot, 'rail', { pitch: -0.3 })
  drone.chips = 4
  drone.carried = { module: 'hook', charge: 30 }
  step({ pilot: { combat: { deployPressed: true } } })
  expect(drone.phase).toBe('recalling')
  step()
  applyDamage(world, { source: rival.id, target: droneId(pilot.id), amount: droneTuning.health, delivery: 'weapon',
    point: drone.pose.position })
  step()
  expect(drone.phase).toBe('rebooting')
  expect(events()).toContainEqual(expect.objectContaining({ type: 'drone', phase: 'destroyed', module: 'rail' }))
  expect(spills).toHaveLength(1)
  expect(spills[0].chips).toBe(4)
  expect(spills[0].modules).toEqual([expect.objectContaining({ module: 'rail' }), { module: 'hook', charge: 30 }])
  expect(drone).toMatchObject({ module: 'base', chips: 0, carried: undefined })
  expect(canShoot(pilot)).toBe(false)
  step({ pilot: { combat: { fire: true, deployPressed: true } } }, ticks(droneTuning.reboot) - 3)
  expect(events().filter(event => event.type === 'shot' && event.source === pilot.id)).toHaveLength(0)
  expect(drone.phase).toBe('rebooting')
  step({}, 3)
  expect(drone.phase).toBe('docked')
  expect(drone.vitals.value).toBe(droneTuning.health)
  expect(canShoot(pilot)).toBe(true)
  expect(spills).toHaveLength(1)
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

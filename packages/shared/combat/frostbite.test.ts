import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { pilotAbilities } from '../../content/abilities/pilot'
import { flat, length, vec } from '../movement/math'
import { resetMovement } from '../movement/motor'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { pilotView } from './presentation'
import { setPracticeLoadout } from './practice'
import { createVitals, ticks } from './rules'
import { addBody } from './spatial'
import { chilled, chillTarget, slickSurface, spawnSlickSurface } from './traction'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat, stepPilot, type CombatWorld } from './world'

const tuning = pilotAbilities.frostbite
const floor: StageBox = { center: vec(0, -.5), size: vec(200, 1, 200), tone: 'floor' }
const idle: ArenaInput = {
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
}
const cast = { ...idle, combat: { ...idle.combat, deployPressed: true } }
const strafe = { ...idle, movement: { ...idle.movement, wish: vec(1) } }
const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function stage(options?: Parameters<typeof createCombatWorld>[1], obstacles: StageBox[] = []) {
  const world = createCombatWorld([floor, ...obstacles], options)
  worlds.push(world)
  return world
}

function prop(world: CombatWorld, id: string, point: ReturnType<typeof vec>) {
  const vitals = createVitals()
  world.entities.create(id)
  addBody(world, id, { position: point }, { velocity: vec() }, {})
  addPropHurtbox(world, id, [{ center: vec(), shape: sphereShape(.3) }], vitals)
  world.entities.set(id, chillTarget, true)
  return vitals
}

it('casts a travelling wave that hits unfamiliar susceptible bodies once and respects cover and teams', () => {
  const world = stage({ allowsDamage: (_, target) => target !== 'ally' }, [
    { center: vec(8, 2, -11), size: vec(4, 4, 1), tone: 'wall' },
  ])
  const caster = spawnPilot(world, vec(0, .018), { id: 'caster' })
  const near = prop(world, 'near', vec(0, 1, -6))
  const far = prop(world, 'far', vec(-5, 1, -21))
  const wall = prop(world, 'cover', vec(10, 1, -14))
  const behind = prop(world, 'behind', vec(0, 1, 5))
  const ally = prop(world, 'ally', vec(-3, 1, -8))
  const high = prop(world, 'high', vec(0, 12, -14))
  setPracticeLoadout(caster, { ability: 'frostbite' })

  stepPilot(caster, cast)
  expect(caster.abilities.charges).toBe(tuning.charges - 1)
  expect(near.value).toBe(near.max)
  for (let tick = 0; tick < 8; tick++) stepPilot(caster, idle)
  expect(near.value).toBe(near.max - tuning.damage)
  expect(far.value).toBe(far.max)
  for (let tick = 0; tick < ticks(tuning.travel); tick++) stepPilot(caster, idle)
  expect(near.value).toBe(near.max - tuning.damage)
  expect(far.value).toBe(far.max - tuning.damage)
  expect(world.entities.get('far', chilled)).toMatchObject({ source: 'caster', cue: 'frostbite', steering: 0.05 })
  for (const safe of [wall, behind, ally, high, caster.vitals]) expect(safe.value).toBe(safe.max)
  expect(caster.abilities.stats).toMatchObject({ hits: 2, misses: 0 })
  expect(pilotView(caster).slicks!.length).toBeGreaterThan(10)
  for (let tick = 0; tick <= ticks(tuning.ice.duration); tick++) stepPilot(caster, idle)
  expect(world.entities.query(slickSurface)).toHaveLength(0)
})

it('preserves a frozen pilot’s momentum through replay, then restores normal steering and shatters once', () => {
  const world = stage()
  const caster = spawnPilot(world, vec(0, .018), { id: 'caster' })
  const victim = spawnPilot(world, vec(0, .018, -12), { id: 'victim' })
  setPracticeLoadout(caster, { ability: 'frostbite' })
  const step = (a = idle, b = idle) => stepCombat(world, [{ pilot: caster, input: a }, { pilot: victim, input: b }], true, false)
  step(cast)
  while (!world.entities.get(victim.id, chilled)) {
    expect(world.tick).toBeLessThan(ticks(tuning.travel))
    step()
  }
  expect(pilotView(victim).chill?.cue).toBe('frostbite')
  const until = world.entities.get(victim.id, chilled)!.until
  const client = stage({ prediction: true })
  const local = spawnPilot(client, vec(), { id: victim.id })
  restorePilot(local, snapshotPilot(victim))
  restoreCombatEntities(client, snapshotCombatEntities(world), local.id)

  for (const pilot of [victim, local]) pilot.movement.velocity = vec(0, 0, -19)
  for (let i = 0; i < 28; i++) {
    step(idle, strafe)
    stepPilot(local, strafe)
  }
  expect(length(flat(victim.movement.velocity))).toBeGreaterThan(17)
  expect(victim.movement.velocity.x).toBeLessThan(7)
  expect(snapshotPilot(local).movement).toEqual(snapshotPilot(victim).movement)
  expect(snapshotCombatEntities(client)).toEqual(snapshotCombatEntities(world))
  expect(caster.vitals.value).toBe(caster.vitals.max)

  while (world.tick < until + 3) step()
  expect(pilotView(victim).chill).toBeUndefined()
  expect(world.events.filter(({ event }) => event.type === 'ability' && event.cue === 'recover' && event.target === victim.id))
    .toHaveLength(1)
  resetMovement(victim.movement, vec(36, .018))
  for (let i = 0; i < 28; i++) step(idle, strafe)
  expect(victim.movement.velocity.x).toBeCloseTo(victim.movement.tuning.runSpeed)
})

it('predicts remote, unthemed slippery surfaces for every grounded pilot and leaves the level above alone', () => {
  const ledge = { center: vec(0, 3.5, -4), size: vec(10, 1, 16), tone: 'floor' } satisfies StageBox
  const server = stage({}, [ledge])
  spawnSlickSurface(server, 'unfamiliar spill', 'remote', vec(0, 0, -7), {
    from: 0, normal: vec(0, 1), radius: 12, steering: .12, drag: .02,
  }, 120)
  const client = stage({ prediction: true }, [ledge])
  const local = spawnPilot(client, vec(0, .018), { id: 'local' })
  const upstairs = spawnPilot(client, vec(0, 4.018), { id: 'upstairs' })
  restoreCombatEntities(client, snapshotCombatEntities(server), local.id)
  for (const pilot of [local, upstairs]) {
    stepPilot(pilot, idle)
    pilot.movement.velocity = vec(0, 0, -19)
  }
  for (let i = 0; i < 24; i++) stepCombat(client, [local, upstairs].map(pilot => ({ pilot, input: idle })))
  expect(-local.movement.velocity.z).toBeGreaterThan(18)
  expect(length(upstairs.movement.velocity)).toBeLessThan(3)
  while (client.tick <= 120) stepPilot(local, idle)
  expect(client.entities.has('unfamiliar spill')).toBe(false)
})

it('predicts the caster’s frost and ground zones without predicting damage or an enemy debuff', () => {
  const world = stage({ prediction: true })
  const local = spawnPilot(world, vec(0, .018), { id: 'local' })
  const target = prop(world, 'target', vec(0, 1, -8))
  setPracticeLoadout(local, { ability: 'frostbite' })
  stepPilot(local, cast)
  for (let i = 0; i < ticks(tuning.travel); i++) stepPilot(local, idle)
  expect(target.value).toBe(target.max)
  expect(world.entities.get('target', chilled)).toBeUndefined()
  expect(pilotView(local).slicks!.length).toBeGreaterThan(10)
})

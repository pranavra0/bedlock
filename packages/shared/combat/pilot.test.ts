import { pilotHealth } from '../../content/combat/pilot'
import { flightViews, spawnFlight } from './projectiles'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { practiceMotor } from './components'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { addBody } from './spatial'
import { stepPilot, disposeCombatWorld, createCombatWorld, practicePolicy, spawnPilot, type CombatPolicy } from './world'
import { impulseMovement } from '../movement/motor'
import { canShoot, chargingMelee, shouldTopOff } from './weapons'
import type { Pilot } from './combatant'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import type { ArenaInput } from './combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { setPracticeLoadout } from './practice'
import { droneOf } from './drone'
import { activeSlot, droneMuzzle } from './pilot'
import { createVitals, ticks } from './rules'
import { launcherFlight, pilotWeapons, swordTuning } from '../../content/weapons/pilot'
import type { FlightDefinition } from '../../content/weapons/projectiles'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  aim: { yaw: 0, pitch: -0.033, shoulder: 1, ads: true },
  combat: { fire: false, melee: false, meleePressed: false },
}

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })

function pilot(target = vec(0.65, 0, -8), obstacles: StageBox[] = [], start = vec(0, 0.018, 0), policy?: CombatPolicy) {
  const world = createCombatWorld([floor, ...obstacles], { targets: [{ id: 'target', position: target }], policy })
  const arena = spawnPilot(world, start, { seed: 42 })
  arenas.push(arena)
  const step = (combat: Partial<ArenaInput['combat']> = {}, count = 1, aim = idle.aim) => {
    for (let index = 0; index < count; index++) stepPilot(arena, { ...idle, aim, combat: { ...idle.combat, ...combat } })
  }
  return { arena, events: () => world.events.map(({ event }) => event), step }
}

const targetHealth = (arena: Pilot) => arena.world.entities.get('target', practiceMotor)!.vitals.value

it('fires a travelling bolt from the drone anchor and checks obstruction between pilot and muzzle', () => {
  const good = pilot()
  good.step({ fire: true })
  const { movement } = good.arena
  expect(good.arena.vitals.max).toBe(pilotHealth)
  expect(good.events()).toContainEqual(expect.objectContaining({ type: 'shot', weapon: 'pistol',
    from: droneMuzzle(movement.position, movement.height, idle.movement.facing) }))
  expect(flightViews(good.arena.world, good.arena.id)).toMatchObject([{ kind: 'launcher', model: 'bolt' }])
  // Bolts travel, so the target is untouched on the firing tick.
  expect(targetHealth(good.arena)).toBe(100)
  good.step({}, 6)
  const hit = good.events().find(event => event.type === 'hit')
  const { damage, headshot } = pilotWeapons.pistol.flight.pierce!
  expect(hit).toMatchObject({ target: 'target' })
  expect(hit?.type === 'hit' && hit.amount).toBeCloseTo(hit?.type === 'hit' && hit.headshot ? damage * headshot! : damage)
  expect(targetHealth(good.arena)).toBeCloseTo(100 - (hit?.type === 'hit' ? hit.amount : 0))
  expect(flightViews(good.arena.world, good.arena.id)).toHaveLength(0)

  const blocked = pilot(vec(0.65, 0, -8), [{ center: vec(0.51, 1.5, -0.13), size: vec(0.2, 3, 0.65), tone: 'wall' }])
  blocked.step({ fire: true })
  blocked.step({}, 10)
  expect(targetHealth(blocked.arena)).toBe(100)
})

it('deals full bolt damage to a prop within falloff range and less beyond it', () => {
  const { arena, events, step } = pilot(vec(40, 0, -8))
  const { world } = arena
  const near = world.entities.create('near-prop')
  const nearVitals = createVitals()
  addBody(world, near, { position: vec(0.65, 1.2, -8) }, { velocity: vec() }, { mass: 2 })
  addPropHurtbox(world, near, [{ center: vec(), shape: sphereShape(0.65) }], nearVitals)
  step({ fire: true })
  step({}, 6)
  const { damage, falloff } = pilotWeapons.pistol.flight.pierce!
  expect(nearVitals.value).toBe(100 - damage)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'hit', target: near, amount: damage, headshot: false }))

  world.entities.destroy(near)
  const far = world.entities.create('far-prop')
  const farVitals = createVitals()
  addBody(world, far, { position: vec(0.65, 1.2, -45) }, { velocity: vec() }, { mass: 2 })
  addPropHurtbox(world, far, [{ center: vec(), shape: sphereShape(1.2) }], farVitals)
  const level = { ...idle.aim, pitch: 0 }
  step({}, 20, level)
  step({ fire: true }, 1, level)
  step({}, 40, level)
  const dealt = 100 - farVitals.value
  expect(dealt).toBeGreaterThanOrEqual(damage * falloff!.floor)
  expect(dealt).toBeLessThan(damage)
})

it('lands a full close-range shotgun blast, kicking the shooter back and shoving the target upward', () => {
  const { arena, step } = pilot(vec(40, 0, -8))
  const { world } = arena
  setPracticeLoadout(arena, { weapon: 'shotgun' })
  const prop = world.entities.create('crate')
  const propMotion = { velocity: vec() }
  addBody(world, prop, { position: vec(0.65, 1.2, -4) }, propMotion, { mass: 2 })
  const vitals = createVitals()
  const health = vitals.value
  addPropHurtbox(world, prop, [{ center: vec(), shape: sphereShape(0.9) }], vitals)
  const level = { ...idle.aim, pitch: 0 }
  step({}, 20, level)
  const before = arena.movement.velocity.z
  step({ fire: true }, 1, level)
  // Aiming down -z, the kick sends the shooter toward +z.
  expect(arena.movement.velocity.z - before).toBeGreaterThan(pilotWeapons.shotgun.kick * 0.5)
  step({}, 4, level)
  expect(health - vitals.value).toBe(pilotWeapons.shotgun.pellets * pilotWeapons.shotgun.flight.pierce!.damage)
  expect(propMotion.velocity.z).toBeLessThan(-2)
  expect(propMotion.velocity.y).toBeGreaterThan(0)
  expect(activeSlot(arena.weaponControl.arsenal)!.ammo).toBe(pilotWeapons.shotgun.magazine - 1)
})

it('fires the pistol at its cadence and reloads its magazine without ever spending reserve', () => {
  const { arena, events, step } = pilot(vec(40, 0, -8))
  const { magazine, rate, reload } = pilotWeapons.pistol
  const shots = () => arena.world.events.filter(({ event }) => event.type === 'shot').map(({ tick }) => tick)
  step({ fire: true }, ticks(1 / rate) * (magazine - 1) + ticks(reload) + 1)
  const fired = shots()
  expect(fired.length).toBe(magazine + 1)
  expect(fired.slice(1, magazine).map((tick, index) => tick - fired[index])).toEqual(Array(magazine - 1).fill(ticks(1 / rate)))
  expect(fired[magazine] - fired[magazine - 1]).toBe(ticks(reload))
  expect(events().filter(event => event.type === 'reload').map(event => event.type === 'reload' && event.phase)).toEqual(['start', 'finish'])
  expect(activeSlot(arena.weaponControl.arsenal)).toMatchObject({ weapon: 'pistol', ammo: magazine - 1, reserve: 0 })
})

it('reloads from reserve on demand and when empty, and stops firing once both run out', () => {
  const { arena, events, step } = pilot(vec(40, 0, -8))
  setPracticeLoadout(arena, { weapon: 'sniper' })
  const { magazine, rate, reload, reserve } = pilotWeapons.sniper
  const slot = activeSlot(arena.weaponControl.arsenal)!
  expect(slot).toMatchObject({ weapon: 'sniper', ammo: magazine, reserve: reserve * magazine })
  step({ fire: true })
  step({}, ticks(1 / rate))
  step({ fire: true })
  expect(slot.ammo).toBe(magazine - 2)
  step({ reload: true })
  expect(slot.reloadAt).toBeGreaterThan(0)
  step({}, ticks(reload))
  expect(slot).toMatchObject({ ammo: magazine, reserve: reserve * magazine - 2, reloadAt: 0 })
  step({ fire: true }, (magazine + reserve * magazine) * (ticks(1 / rate) + ticks(reload)))
  const shots = events().filter(event => event.type === 'shot')
  expect(shots).toHaveLength(magazine + reserve * magazine)
  expect(shots.every(event => event.type === 'shot' && event.weapon === 'sniper')).toBe(true)
  expect(slot).toMatchObject({ ammo: 0, reserve: 0, reloadAt: 0 })
})

it('selects and cycles weapon slots, and drops the selected weapon to the policy', () => {
  const dropped: string[] = []
  const { arena, step } = pilot(vec(40, 0, -8), [], undefined,
    { ...practicePolicy, dropWeapon: (_owner, slot) => { dropped.push(slot.weapon) } })
  setPracticeLoadout(arena, { weapon: 'smg' })
  const arsenal = arena.weaponControl.arsenal
  expect(arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol', 'smg'])
  expect(arsenal.selected).toBe(1)
  step({ selectSlot: 0 })
  expect(arsenal.selected).toBe(0)
  step({ cycleWeapon: true })
  expect(arsenal.selected).toBe(1)
  step({ dropWeapon: true })
  expect(dropped).toEqual(['smg'])
  expect(arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol'])
  step({ dropWeapon: true })
  expect(dropped).toEqual(['smg'])
})

it('keeps fire cadence during a grounded slide without spending rounds', () => {
  const { arena, events, step } = pilot()
  const slide = { ...idle.movement, crouch: true }
  const shots = () => events().filter(event => event.type === 'shot')
  const fire = () => stepPilot(arena, { ...idle, movement: slide, combat: { ...idle.combat, fire: true } })
  impulseMovement(arena.movement, vec(0, 0, -12))
  fire()
  expect(arena.movement.sliding).toBe(true)
  expect(shots()).toHaveLength(1)
  const interval = ticks(1 / pilotWeapons.pistol.rate)
  for (let tick = 1; tick < interval; tick++) fire()
  expect(shots()).toHaveLength(1)
  fire()
  expect(shots()).toHaveLength(2)
  expect(activeSlot(arena.weaponControl.arsenal)!.ammo).toBe(pilotWeapons.pistol.magazine)
  step()
})

it('cannot shoot or reload while the gunbot is away, and shoots again once it docks', () => {
  const { arena, events, step } = pilot(vec(40, 0, -8))
  setPracticeLoadout(arena, { ability: 'twister' })
  const drone = droneOf(arena)!
  step({ deployPressed: true })
  expect(drone.phase).toBe('deployed')
  expect(canShoot(arena)).toBe(false)
  step({ fire: true }, 30)
  expect(drone.phase).toBe('deployed')
  expect(events().filter(event => event.type === 'shot')).toHaveLength(0)
  activeSlot(arena.weaponControl.arsenal)!.ammo = 3
  step({ reload: true })
  expect(activeSlot(arena.weaponControl.arsenal)!.reloadAt).toBe(0)
  step({ deployPressed: true })
  expect(drone.phase).toBe('recalling')
  let waited = 0
  while (drone.phase !== 'docked' && waited++ < 120) step({ fire: true })
  expect(drone.phase).toBe('docked')
  step({ fire: true }, ticks(1 / pilotWeapons.pistol.rate))
  expect(events().filter(event => event.type === 'shot')).toHaveLength(1)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'drone', phase: 'dock' }))
})

it('replays a deploy and recall identically from a snapshot', () => {
  const { arena, step } = pilot(vec(40, 0, -8))
  setPracticeLoadout(arena, { ability: 'wheel' })
  step({ deployPressed: true })
  step({}, 5)
  const before = JSON.parse(JSON.stringify(snapshotPilot(arena)))
  step({}, 9)
  step({ deployPressed: true })
  step({}, 12)
  const expected = snapshotPilot(arena)
  restorePilot(arena, before)
  step({}, 9)
  step({ deployPressed: true })
  step({}, 12)
  expect(snapshotPilot(arena)).toEqual(expected)
  expect(expected.drone).toMatchObject({ phase: expect.stringMatching(/recalling|docked/) })
})

it('sweeps the sword and hits each victim once with a tap or a charged strike', () => {
  const slash = pilot(vec(-0.42, 0, -1.65))
  slash.step({ meleePressed: true })
  slash.step({}, ticks(swordTuning.lightWindup) - 1)
  expect(slash.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  expect(slash.events()).toEqual([])
  slash.step()
  expect(slash.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - swordTuning.damage)
  slash.step({ meleePressed: true })
  expect(slash.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - swordTuning.damage)

  const heavy = pilot(vec(0.8, 7, -4.2), [], vec(0, 8, 0))
  heavy.step({ meleePressed: true, melee: true })
  heavy.step({ melee: true }, ticks(swordTuning.heavyWindup) - 1)
  expect(chargingMelee(heavy.arena)).toBe(true)
  expect(heavy.events()).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'heavy' }))
  expect(heavy.events()).not.toContainEqual(expect.objectContaining({ type: 'melee' }))
  expect(heavy.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  heavy.step()
  expect(heavy.arena.movement.position.z).toBeLessThan(-0.35)
  heavy.step({}, 68)
  expect(heavy.events().filter(event => event.type === 'melee' && event.heavy)).toHaveLength(1)
  expect(heavy.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - swordTuning.heavyDamage)
})

it('commits to the heavy strike once the charge cue plays', () => {
  const { arena, events, step } = pilot(vec(0, 0, -2))
  step({ meleePressed: true, melee: true })
  step({ melee: true }, ticks(swordTuning.heavyCue))
  expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'heavy' }))

  step({ parryPressed: true })
  step({}, ticks(swordTuning.heavyWindup) - ticks(swordTuning.heavyCue) - 2)
  expect(chargingMelee(arena)).toBe(true)
  expect(events().filter(event => event.type === 'melee')).toHaveLength(0)

  step()
  expect(chargingMelee(arena)).toBe(false)
  step({}, ticks(swordTuning.repeat + swordTuning.heavyActive))
  expect(events().filter(event => event.type === 'melee')).toEqual([
    expect.objectContaining({ heavy: true }),
  ])
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - swordTuning.heavyDamage)
})

it('sweeps a finite-speed rocket and caps direct damage at its blast damage including splash', () => {
  const { arena, events, step } = pilot()
  setPracticeLoadout(arena, { weapon: 'launcher' })
  step({ fire: true })
  expect(flightViews(arena.world, arena.id).filter(projectile => projectile.kind === 'launcher')).toHaveLength(1)
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  step({}, 35)
  expect(flightViews(arena.world, arena.id).filter(projectile => projectile.kind === 'launcher')).toHaveLength(0)
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - launcherFlight.blast.damage)
  expect(events().filter(event => event.type === 'area')).toHaveLength(1)
})

it('preserves a bouncing fused flight and its deadline through snapshots, and detonates only on the authority', () => {
  const wall: StageBox = { center: vec(5, 3, 0), size: vec(0.5, 6, 8), tone: 'wall' }
  const server = pilot(vec(40, 0, -8), [wall])
  const replay = pilot(vec(40, 0, -8), [wall])
  const { world, id } = server.arena
  // No shipped weapon uses a fused bouncing shell. This one is built from existing flight capabilities.
  const definition = { ...launcherFlight, speed: 19, radius: 0.17, gravity: 16, duration: 2.3,
    bounce: { restitution: 0.65, minimumLift: 2.2, tangentialLoss: true }, detonateOnExpiry: true } satisfies FlightDefinition
  spawnFlight(world, 'short-fused-flight', vec(1, 1.3), vec(1), definition, { kind: 'launcher' },
    { origin: id, credit: id, lifecycle: id })
  server.step({}, 19)
  const entities = snapshotCombatEntities(world)
  expect(entities).toContainEqual(expect.objectContaining({ id: 'short-fused-flight',
    flight: expect.objectContaining({ detonateOnExpiry: true, direction: expect.objectContaining({ x: expect.toSatisfy((x: number) => x < 0) }) }),
    lifetime: { until: ticks(definition.duration) }, ownership: { origin: id, credit: id, lifecycle: id },
  }))
  restorePilot(replay.arena, JSON.parse(JSON.stringify(snapshotPilot(server.arena))))
  restoreCombatEntities(replay.arena.world, JSON.parse(JSON.stringify(entities)))
  server.step({}, ticks(definition.duration) - world.tick - 1)
  replay.step({}, server.arena.world.tick - replay.arena.world.tick)
  expect(server.events().filter(event => event.type === 'area')).toHaveLength(0)
  expect(snapshotCombatEntities(replay.arena.world)).toEqual(snapshotCombatEntities(world))
  server.step()
  replay.step()
  const explosions = (stage: typeof server) => stage.events().filter(event => event.type === 'area')
  expect(explosions(server)).toHaveLength(1)
  expect(explosions(replay)).toEqual(explosions(server))
  expect(flightViews(world)).toHaveLength(0)
  expect(flightViews(replay.arena.world)).toHaveLength(0)

  const prediction = createCombatWorld([floor, wall], { prediction: true })
  const predicted = spawnPilot(prediction, vec())
  arenas.push(predicted)
  restoreCombatEntities(prediction, entities, predicted.id)
  prediction.tick = ticks(definition.duration) - 1
  stepPilot(predicted, idle)
  expect(flightViews(prediction)).toHaveLength(0)
  expect(prediction.events.some(({ event }) => event.type === 'area')).toBe(false)
})

it('connects after a high-speed approach enters reach and retains hit history through reconciliation', () => {
  const start = vec(0, 6, 0)
  const target = vec(0.68, 5.9, -4.8)
  const attack = pilot(target, [], start)
  impulseMovement(attack.arena.movement, vec(0, 0, -28))
  attack.step({ meleePressed: true })
  expect(attack.arena.movement.velocity.z).toBeLessThan(-20)
  expect(attack.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  // Approach speed already closes the gap, so the tap stays an ordinary light.
  expect(attack.events()).not.toContainEqual(expect.objectContaining({ type: 'lunge' }))
  attack.step({}, 6)
  expect(attack.events().filter(event => event.type === 'melee')).toHaveLength(1)
  expect(attack.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - swordTuning.damage)

  const state = snapshotPilot(attack.arena)
  expect(state.swordControl.swordSwing?.struck).toEqual(['target'])
  restorePilot(attack.arena, state)
  attack.step({}, 4)
  expect(attack.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100 - swordTuning.damage)
})

it('buffers a follow-up, uses the movement collider for its lunge, and respects cover for the whole window', () => {
  const wall: StageBox = { center: vec(0, 0.9, -0.7), size: vec(4, 1.8, 0.14), tone: 'wall' }
  const { arena, events, step } = pilot(vec(0, 0, -1.6), [wall])
  step({ meleePressed: true })
  step({}, ticks(0.42))
  step({ meleePressed: true })
  step({}, ticks(0.3))
  expect(events().filter(event => event.type === 'melee')).toHaveLength(2)
  expect(arena.movement.position.z).toBeGreaterThan(-0.61)
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
})

it('charges a deliberately held lunge after slash recovery, even if the tap buffer expired', () => {
  const { events, step } = pilot(vec(0.8, 0, 0), [], vec(0, 12, 0))
  step({ meleePressed: true })
  step({}, 2)
  step({ meleePressed: true, melee: true })
  step({ melee: true }, ticks(swordTuning.repeat + swordTuning.heavyCue))
  step({}, ticks(swordTuning.heavyWindup))
  expect(events().filter(event => event.type === 'melee' && event.heavy)).toHaveLength(1)
  expect(events().filter(event => event.type === 'telegraph' && event.attack === 'heavy')).toHaveLength(1)
})

it('tops off between bursts and fires a loaded round immediately when interrupted', () => {
  const { arena, step } = pilot()
  const slot = activeSlot(arena.weaponControl.arsenal)!
  const full = slot.ammo
  step({ fire: true })
  expect(shouldTopOff(arena)).toBe(false)
  step({}, ticks(1 / pilotWeapons.pistol.rate))
  expect(shouldTopOff(arena)).toBe(true)
  step({ reload: true })
  expect(slot.reloadAt).toBeGreaterThan(arena.world.tick)
  step({ fire: true })
  expect(slot).toMatchObject({ ammo: full - 2, reloadAt: 0 })
})

import { installModification } from './modifications'
import { chargeOf } from './effects'
import { pilotAbilities } from '../../content/abilities/pilot'
import { firmware } from '../../content/combat/modifications'
import { flightViews, spawnFlight } from './projectiles'
import { pilotView, spatialView } from './presentation'
import { restoreCombatEntities, snapshotCombatEntities } from './entity-snapshot'
import { practiceMotor } from './components'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { addBody } from './spatial'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from './world'
import { impulseMovement } from '../movement/motor'
import { ammoRemaining, chargingMelee, hasSlideAmmo, reloadRemaining } from './weapons'
import type { Pilot } from './combatant'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import type { ArenaInput } from './combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { setPracticeCards } from './practice'
import { droneMuzzle } from './pilot'
import { createVitals, ticks } from './rules'
import { pilotWeapons, swordTuning } from '../../content/weapons/pilot'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  aim: { yaw: 0, pitch: -0.033, shoulder: 1, ads: true },
  combat: { fire: false, melee: false, meleePressed: false, reload: false },
}

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })

function pilot(target = vec(0.65, 0, -8), obstacles: StageBox[] = [], start = vec(0, 0.018, 0)) {
  const world = createCombatWorld([floor, ...obstacles], { targets: [{ id: 'target', position: target }] })
  const arena = spawnPilot(world, start, { seed: 42 })
  arenas.push(arena)
  const step = (combat: Partial<ArenaInput['combat']> = {}, count = 1, aim = idle.aim) => {
    for (let index = 0; index < count; index++) stepPilot(arena, { ...idle, aim, combat: { ...idle.combat, ...combat } })
  }
  return { arena, events: () => world.events.map(({ event }) => event), step }
}

it('fires from the drone anchor and checks obstruction between pilot and muzzle', () => {
  const good = pilot()
  good.step({ fire: true })
  const { movement } = good.arena
  expect(good.arena.vitals.max).toBe(100)
  expect(good.events()).toContainEqual(expect.objectContaining({ type: 'shot', weapon: 'pistol',
    from: droneMuzzle(movement.position, movement.height, idle.movement.facing) }))
  expect(good.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBeLessThan(100)

  const blocked = pilot(vec(0.65, 0, -8), [{ center: vec(0.51, 1.5, -0.13), size: vec(0.2, 3, 0.65), tone: 'wall' }])
  blocked.step({ fire: true })
  expect(blocked.events()).toContainEqual(expect.objectContaining({ type: 'shot', surface: true }))
  expect(blocked.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
})

it('deals 7 pistol damage to a prop within falloff range', () => {
  const { arena, events, step } = pilot(vec(40, 0, -8))
  const { world } = arena
  const id = world.entities.create('test-prop')
  const vitals = createVitals()
  addBody(world, id, { position: vec(0.65, 1.2, -8) }, { velocity: vec() }, { mass: 2 })
  addPropHurtbox(world, id, [{ center: vec(), shape: sphereShape(0.65) }], vitals)

  step({ fire: true })

  expect(vitals.value).toBe(93)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'hit', target: id, amount: 7, headshot: false }))
})

it('fires twelve pistol rounds fifteen ticks apart and reloads in eighty-four ticks', () => {
  const { arena, step } = pilot(vec(40, 0, -8))
  const { world } = arena
  const fire = { fire: true }
  const shots = () => world.events.filter(({ event }) => event.type === 'shot')
  expect(arena.weaponControl.arsenal.primary).toMatchObject({ weapon: 'pistol', ammo: 12 })

  step(fire, 166)
  expect(shots().map(({ tick }) => tick)).toEqual(Array.from({ length: 12 }, (_, index) => 1 + index * 15))
  expect(ammoRemaining(arena)).toBe(0)
  expect(arena.weaponControl.arsenal.primary.reloadAt).toBe(250)
  step(fire, 83)
  expect(shots()).toHaveLength(12)
  expect(ammoRemaining(arena)).toBe(0)

  step(fire)
  expect(shots().at(-1)?.tick).toBe(250)
  expect(ammoRemaining(arena)).toBe(11)
})

it('preserves a shared fire deadline and transfers only remaining reserve after a switch', () => {
  const { arena, events, step } = pilot()
  const { arsenal } = arena.weaponControl
  setPracticeCards(arena, ['smg', 'shotgun'])
  arsenal.selected = 0
  const [first, next] = arsenal.cards
  first.ammo = 10
  first.reserve = 2
  step({ fire: true })
  step({ reload: true })
  step({ selectCard: first.id, fire: true })
  step({ fire: true, cardId: first.id }, 12)
  expect(events().filter(event => event.type === 'shot')).toHaveLength(1)
  step({ fire: true, cardId: first.id })
  expect(first.ammo).toBe(9)
  step({ reload: true, cardId: first.id })
  step({ selectCard: next.id })
  step({ reload: true, cardId: first.id }, ticks(pilotWeapons.smg.reload))
  expect(first.ammo).toBe(11)
  expect(first.reserve).toBe(0)
  expect(next.reloadAt).toBe(0)
  expect(arsenal.primary.ammo).toBe(12)
})

it('selects any of twelve independent cards and preserves their order and identity through replay', () => {
  const { arena, step } = pilot()
  setPracticeCards(arena, Array.from({ length: 12 }, () => 'shotgun'))
  const { arsenal } = arena.weaponControl
  const original = arsenal.cards.map(({ id }) => id)
  const last = arsenal.cards[11]
  step({ selectCard: last.id })
  expect(arsenal.selected).toBe(last.id)
  const before = snapshotPilot(arena)
  step({ castCard: true, cardId: last.id })
  expect(arsenal.cards.map(({ id }) => id)).toEqual(original.slice(0, -1))
  expect(arsenal.selected).toBe(original[0])
  step({ selectCard: last.id })
  step({ castCard: true, reload: true, fire: true, cardId: last.id })
  expect(arsenal.cards.map(({ id }) => id)).toEqual(original.slice(0, -1))
  step({ selectCard: 0 })
  expect(arsenal.selected).toBe(0)
  const expected = snapshotPilot(arena)
  restorePilot(arena, JSON.parse(JSON.stringify(before)))
  step({ castCard: true, cardId: last.id })
  step({ selectCard: last.id })
  step({ castCard: true, reload: true, fire: true, cardId: last.id })
  step({ selectCard: 0 })
  expect(snapshotPilot(arena)).toEqual(expected)
})

it('uses the last loaded shot on the ground without carrying stale firing into the next card', () => {
  const { arena, events, step } = pilot()
  const { arsenal } = arena.weaponControl
  setPracticeCards(arena, ['precision', 'precision'])
  const [first, next] = arsenal.cards
  first.ammo = 1
  const cardId = first.id
  impulseMovement(arena.movement, vec(0, 0, -15))
  const shot = { ...idle.combat, fire: true, cardId }
  stepPilot(arena, { ...idle, movement: { ...idle.movement, crouch: true }, combat: shot })
  expect(arena.movement.sliding).toBe(true)
  expect(first.ammo).toBe(1)
  expect(arsenal.cards[0].id).toBe(cardId)
  step(shot, ticks(1 / pilotWeapons.precision.rate))
  expect(arsenal.cards[0].id).toBe(next.id)
  expect(arsenal.selected).toBe(next.id)
  step(shot, 60)
  expect(events().filter(event => event.type === 'shot')).toHaveLength(2)
  expect(arsenal.primary.ammo).toBe(12)
  expect(arsenal.cards[0]).toEqual(next)
})

it('preserves loaded ammunition and fire cadence during a slide', () => {
  const { arena, events, step } = pilot()
  const slide = { ...idle.movement, crouch: true }
  const slot = arena.weaponControl.arsenal.primary
  const shots = () => events().filter(event => event.type === 'shot')
  const fire = () => stepPilot(arena, { ...idle, movement: slide, combat: { ...idle.combat, fire: true } })
  slot.ammo = 1
  step({ reload: true })
  expect(reloadRemaining(arena)).toBeGreaterThan(0)
  impulseMovement(arena.movement, vec(0, 0, -12))

  fire()
  expect(arena.movement.sliding).toBe(true)
  expect(hasSlideAmmo(arena)).toBe(true)
  expect(reloadRemaining(arena)).toBe(0)
  expect(ammoRemaining(arena)).toBe(1)
  expect(shots()).toHaveLength(1)

  const interval = ticks(1 / pilotWeapons.pistol.rate)
  for (let tick = 1; tick < interval; tick++) fire()
  expect(shots()).toHaveLength(1)
  fire()
  expect(shots()).toHaveLength(2)
  expect(ammoRemaining(arena)).toBe(1)
  step({ fire: true }, interval)
  expect(hasSlideAmmo(arena)).toBe(false)
  expect(ammoRemaining(arena)).toBe(0)
})

it.each([false, true])('requires an empty magazine to finish reloading during a slide (already reloading: %s)', alreadyReloading => {
  const { arena, events, step } = pilot()
  const slot = arena.weaponControl.arsenal.primary
  const fire = () => stepPilot(arena, { ...idle, movement: { ...idle.movement, crouch: true }, combat: { ...idle.combat, fire: true } })
  slot.ammo = 0
  if (alreadyReloading) step({ reload: true })
  const previousReload = slot.reloadAt
  impulseMovement(arena.movement, vec(0, 0, -22))

  fire()
  expect(arena.movement.sliding).toBe(true)
  expect(hasSlideAmmo(arena)).toBe(false)
  expect(slot.reloadAt).toBe(alreadyReloading ? previousReload : arena.world.tick + ticks(pilotWeapons.pistol.reload))
  const finish = slot.reloadAt
  while (arena.world.tick < finish - 1) fire()
  expect(ammoRemaining(arena)).toBe(0)
  expect(events().filter(event => event.type === 'shot')).toHaveLength(0)
  expect(events().filter(event => event.type === 'reload')).toHaveLength(1)

  fire()
  expect(arena.movement.sliding).toBe(true)
  expect(hasSlideAmmo(arena)).toBe(true)
  expect(reloadRemaining(arena)).toBe(0)
  expect(ammoRemaining(arena)).toBe(pilotWeapons.pistol.magazine)
  expect(events().filter(event => event.type === 'shot')).toHaveLength(1)
  expect(events().filter(event => event.type === 'reload')).toHaveLength(2)
})

it('uses the active magazine and respects weapon switching during a slide', () => {
  const { arena, events } = pilot()
  setPracticeCards(arena, ['smg'])
  const { arsenal } = arena.weaponControl
  arsenal.primary.ammo = 1
  const card = arsenal.cards[0]
  card.ammo = 1
  arsenal.selected = 0
  const fire = (selectCard?: number) => stepPilot(arena, {
    ...idle, movement: { ...idle.movement, crouch: true }, combat: { ...idle.combat, fire: true, selectCard, cardId: card.id },
  })
  impulseMovement(arena.movement, vec(0, 0, -15))

  fire(card.id)
  expect(arena.movement.sliding).toBe(true)
  expect(arsenal.selected).toBe(card.id)
  expect(events().filter(event => event.type === 'shot')).toHaveLength(0)
  card.ammo = 0
  expect(hasSlideAmmo(arena)).toBe(false)
  while (arena.world.tick < arsenal.switchUntil) fire()
  expect(events().filter(event => event.type === 'shot')).toHaveLength(0)
  expect(reloadRemaining(arena)).toBeGreaterThan(0)
  expect(arsenal.primary.ammo).toBe(1)
})

it('sweeps the sword and hits each victim once with a tap or a charged strike', () => {
  const slash = pilot(vec(-0.42, 0, -1.65))
  slash.step({ meleePressed: true })
  slash.step({}, ticks(swordTuning.lightWindup) - 1)
  expect(slash.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  expect(slash.events()).toEqual([])
  slash.step()
  expect(slash.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(70)
  slash.step({ meleePressed: true })
  expect(slash.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(70)

  const heavy = pilot(vec(0.8, 7, -4.2), [], vec(0, 8, 0))
  heavy.step({ meleePressed: true, melee: true })
  heavy.step({ melee: true }, ticks(swordTuning.heavyWindup) - 1)
  expect(chargingMelee(heavy.arena)).toBe(true)
  expect(heavy.events()).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'heavy' }))
  expect(heavy.events()).not.toContainEqual(expect.objectContaining({ type: 'melee' }))
  expect(heavy.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  heavy.step({ melee: true })
  expect(heavy.arena.movement.position.z).toBeLessThan(-0.35)
  heavy.step({ melee: true }, 68)
  expect(heavy.events().filter(event => event.type === 'melee' && event.heavy)).toHaveLength(1)
  expect(heavy.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(52)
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
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(52)
})

it('sweeps a finite-speed rocket and caps direct damage at 55 including splash', () => {
  const { arena, events, step } = pilot()
  setPracticeCards(arena, ['launcher'])
  const cardId = arena.weaponControl.arsenal.cards[0].id
  step({ fire: true, cardId })
  expect(flightViews(arena.world, arena.id).filter(projectile => projectile.kind === 'launcher')).toHaveLength(1)
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(100)
  step({}, 35)
  expect(flightViews(arena.world, arena.id).filter(projectile => projectile.kind === 'launcher')).toHaveLength(0)
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(45)
  expect(events().filter(event => event.type === 'area')).toHaveLength(1)
})

it('detonates a pipe on direct contact once and cancels its fuse', () => {
  const { arena, events, step } = pilot(vec(0.65, 0, -5))
  setPracticeCards(arena, ['pipe'])
  step({ fire: true, cardId: arena.weaponControl.arsenal.selected })
  const launched = flightViews(arena.world)
  expect(launched).toMatchObject([{ kind: 'launcher', model: 'shell' }])
  const entityStream = snapshotCombatEntities(arena.world)
  expect(pilotView(arena).rockets).toMatchObject([{ id: launched[0].id, model: 'shell' }])
  expect(spatialView(arena.id, entityStream).rockets).toMatchObject([{ id: launched[0].id, model: 'shell' }])
  step({}, 28)
  expect(arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(54)
  expect(flightViews(arena.world)).toHaveLength(0)
  step({}, ticks(pilotWeapons.pipe.flight.duration))
  expect(events().filter(event => event.type === 'area')).toHaveLength(1)
})

it('preserves a bouncing pipe and its deadline through snapshots, and detonates only on the authority', () => {
  const wall: StageBox = { center: vec(5, 3, 0), size: vec(0.5, 6, 8), tone: 'wall' }
  const server = pilot(vec(40, 0, -8), [wall])
  const replay = pilot(vec(40, 0, -8), [wall])
  const { world, id } = server.arena
  const definition = pilotWeapons.pipe.flight
  spawnFlight(world, 'short-fused-flight', vec(1, 1.3), vec(1), definition, { kind: 'launcher' },
    { origin: id, credit: id, lifecycle: id })
  server.step({}, 19)
  const entities = snapshotCombatEntities(world)
  expect(entities).toContainEqual(expect.objectContaining({ id: 'short-fused-flight',
    flight: expect.objectContaining({ detonateOnExpiry: true, discontinuity: expect.anything() }),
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
  attack.step({}, 6)
  expect(attack.events().filter(event => event.type === 'melee')).toHaveLength(1)
  expect(attack.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(70)

  const state = snapshotPilot(attack.arena)
  expect(state.swordControl.swordSwing?.struck).toEqual(['target'])
  restorePilot(attack.arena, state)
  attack.step({}, 4)
  expect(attack.arena.world.entities.get('target', practiceMotor)!.vitals.value).toBe(70)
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
  step({ melee: true }, ticks(swordTuning.repeat + swordTuning.heavyWindup))
  expect(events().filter(event => event.type === 'melee' && event.heavy)).toHaveLength(1)
  expect(events().filter(event => event.type === 'telegraph' && event.attack === 'heavy')).toHaveLength(1)
})

it('sacrifices a weapon only on a valid commitment and replays Reclaimer and Overclock', () => {
  const { arena, events, step } = pilot(vec(20, 0, -20))
  const { arsenal } = arena.weaponControl
  setPracticeCards(arena, ['shotgun', 'precision'])
  installModification(arena, { kind: 'firmware', modification: 'reclaimer' })
  installModification(arena, { kind: 'firmware', modification: 'overclock' })
  const cardId = arsenal.cards[0].id
  const railId = arsenal.cards[1].id
  const rounds = ammoRemaining(arena)
  arena.defense.attackLockUntil = arena.world.tick + 3
  step({ fire: true, castCard: true, cardId })
  expect(ammoRemaining(arena)).toBe(rounds)
  expect(arsenal.cards[0].id).toBe(cardId)
  expect(arena.abilities.rejection?.reason).toBe('Attack recovery')
  step({}, 3)
  arena.movement.rocket.fuel = 40
  arena.movement.rocket.refuelIn = 0.5
  const before = snapshotPilot(arena)
  step({ castCard: true, cardId })
  expect(arena.movement.rocket.fuel).toBe(65)
  expect(arena.build.overclockArmed).toBe(true)
  expect(arsenal.cards[0].id).toBe(railId)
  step({ castCard: true, cardId: railId })
  expect(chargeOf(arena)?.at).toBe(arena.world.tick + ticks(pilotAbilities.rail.windup))
  expect(arena.build.overclockArmed).toBe(true)
  expect(arena.weaponControl.arsenal.cards).toHaveLength(0)
  const expected = snapshotPilot(arena)
  restorePilot(arena, before)
  step({ castCard: true, cardId })
  step({ castCard: true, cardId: railId })
  expect(snapshotPilot(arena)).toEqual(expected)
  expect(events().filter(event => event.type === 'shot')).toHaveLength(0)
  step({}, ticks(pilotAbilities.rail.windup))
  arena.weaponControl.arsenal.primary.ammo--
  step({ reload: true })
  expect(arena.build.overclockArmed).toBe(true)
  setPracticeCards(arena, ['smg'])
  const smg = arena.weaponControl.arsenal.cards[0]
  step({ reload: true, cardId: smg.id })
  expect(smg.reloadAt).toBe(0)
  expect(arena.build.overclockArmed).toBe(true)
  const armed = snapshotPilot(arena)
  smg.ammo--
  step({ reload: true, cardId: smg.id })
  expect(smg.reloadAt).toBe(arena.world.tick + ticks(pilotWeapons.smg.reload * firmware.overclock.reloadScale))
  expect(arena.build.overclockArmed).toBeUndefined()
  restorePilot(arena, armed)
  const lastRound = arena.weaponControl.arsenal.cards[0]
  lastRound.ammo = 1
  step({ fire: true, cardId: lastRound.id })
  expect(lastRound.reloadAt).toBe(arena.world.tick + ticks(pilotWeapons.smg.reload * firmware.overclock.reloadScale))
  expect(arena.build.overclockArmed).toBeUndefined()
})

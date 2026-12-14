import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { applyRoleProfile } from './combatant'
import { addPatches, patchedRig, setPatchCounts, weaponFormOf } from './patches'
import { dashTuning, equipRig, rigTuning } from './rig'
import { ticks } from './rules'
import { createCombatWorld, disposeCombatWorld, practicePolicy, spawnPilot, stepCombat } from './world'
import { swordTuning } from '../../content/weapons/pilot'
import { headline, movementPatches, patchCap, patchCosts, patchEffects, patchHeadlines, patchPower, type PatchCounts } from '../../content/patches/pilot'
import { allRigIds, pilotRigs, rigDash, rigMovement } from '../../content/rigs/pilot'
import { length } from '../movement/math'

const worlds: ReturnType<typeof createCombatWorld>[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(200, 1, 200), tone: 'floor' }
const idle = (): ArenaInput => ({
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
})

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

/**
 * A heavy swung at a pilot standing `distance` ahead, with the given patches on each side. Returns the damage the
 * target took, the speed it left with and the hooks the match would hear.
 */
function heavyAt(distance: number, attackerPatches: Partial<PatchCounts> = {}, targetPatches: Partial<PatchCounts> = {}) {
  const knocked: string[] = []
  const world = createCombatWorld([floor], { authoritative: true,
    policy: { ...practicePolicy, knocked: (source, target, kind) => knocked.push(`${source}>${target}:${kind}`) } })
  worlds.push(world)
  const attacker = spawnPilot(world, vec(0, 0.02, 0), { id: 'attacker' })
  const target = spawnPilot(world, vec(0, 0.02, -distance), { id: 'target' })
  setPatchCounts(attacker, attackerPatches)
  applyRoleProfile(attacker)
  setPatchCounts(target, targetPatches)
  applyRoleProfile(target)
  target.life.spawnProtectedUntil = attacker.life.spawnProtectedUntil = 0
  const hold: ArenaInput = { ...idle(), combat: { ...idle().combat, melee: true, meleePressed: true } }
  stepCombat(world, [{ pilot: attacker, input: hold }, { pilot: target, input: idle() }], true, false)
  const held: ArenaInput = { ...idle(), combat: { ...idle().combat, melee: true } }
  let speed = 0
  for (let tick = 0; tick < ticks(swordTuning.heavyWindup) + 6; tick++) {
    const input = tick < ticks(swordTuning.heavyWindup) - 1 ? held : idle()
    stepCombat(world, [{ pilot: attacker, input }, { pilot: target, input: idle() }], true, false)
    speed = Math.max(speed, length(target.movement.velocity))
  }
  return { damage: target.vitals.max - target.vitals.value, speed, knocked }
}

it('reaches further with Edge patches', () => {
  // The heavy carries the pilot forward, so a base heavy stops connecting at about 8.5.
  const distance = 8.75
  expect(heavyAt(distance).damage).toBe(0)
  expect(heavyAt(distance, { edge: patchCap }).damage).toBeGreaterThan(0)
})

it('tells the match about a launch, and Weight hits harder and is thrown less far', () => {
  const plain = heavyAt(2)
  expect(plain.damage).toBeGreaterThan(0)
  expect(plain.knocked).toEqual(['attacker>target:launch'])
  const heavyHitter = heavyAt(2, { weight: 4 })
  const heavyTarget = heavyAt(2, {}, { weight: 4 })
  const lightTarget = heavyAt(2, {}, { weight: -2 })
  expect(heavyHitter.speed).toBeGreaterThan(plain.speed * 1.2)
  expect(heavyTarget.speed).toBeLessThan(plain.speed * 0.85)
  expect(lightTarget.speed).toBeGreaterThan(plain.speed * 1.1)
})

it('reads Lift, Thrust and Turn through the rig, or the standard jets without one', () => {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 0.02, 0), { id: 'pilot' })
  setPatchCounts(pilot, { lift: 2, thrust: 2, turn: 2 })
  applyRoleProfile(pilot)
  const m = movementPatches
  const standard = rigMovement(undefined).rocket
  const { rocket: plain } = pilot.movement.tuning
  const acceleration = patchHeadlines.thrust.accelerationFloor + 2 * patchHeadlines.thrust.acceleration
  const carve = (thrust: number) => Math.max(patchCosts.thrust.minimum, 1 - thrust * patchCosts.thrust.fastTurn)
  expect(plain.capacity).toBeCloseTo(standard.capacity * headline('lift', 2), 9)
  expect(plain.acceleration).toBeCloseTo(standard.acceleration * acceleration, 9)
  expect(plain.softSpeed).toBeCloseTo(standard.softSpeed * headline('thrust', 2), 9)
  expect(plain.maxSpeed).toBeCloseTo(standard.maxSpeed * headline('momentum', 2), 9)
  expect(plain.airTurnRate).toBeCloseTo(standard.airTurnRate * headline('turn', 2), 9)

  // Every rig gets the headline stats, and its mechanic reads each kind its own way on top.
  equipRig(pilot, 'kite')
  const kite = rigMovement('kite').rocket
  const glide = rigTuning(pilot)!.glide!
  const base = pilotRigs.kite.glide!
  expect(glide.gravity).toBeCloseTo(base.gravity * (1 - 2 * m.glide.lift.gravity), 9)
  expect(glide.diveGain).toBeCloseTo(base.diveGain + 2 * m.glide.thrust.diveGain, 9)
  expect(glide.turnRate).toBeCloseTo(base.turnRate + 2 * m.glide.turn.turnRate, 9)
  expect(glide.drag).toBeCloseTo(base.drag * (1 - 2 * m.glide.turn.drag), 9)
  expect(pilot.movement.tuning.rocket.maxSpeed).toBeCloseTo(kite.maxSpeed * headline('momentum', 2), 9)
  expect(pilot.movement.tuning.rocket.capacity).toBeCloseTo(kite.capacity * headline('lift', 2), 9)
  expect(pilot.movement.tuning.rocket.acceleration).toBeCloseTo(kite.acceleration * acceleration, 9)
  expect(pilot.movement.tuning.rocket.airTurnRate).toBeCloseTo(kite.airTurnRate * headline('turn', 2), 9)

  equipRig(pilot, 'anchor')
  const hold = rigTuning(pilot)!.hoverHold!
  const dart = rigDash('anchor')
  expect(hold.seconds).toBeCloseTo(pilotRigs.anchor.hoverHold!.seconds + 2 * m.hoverHold.lift.seconds, 9)
  expect(hold.store).toBeCloseTo(pilotRigs.anchor.hoverHold!.store + 2 * m.hoverHold.thrust.store, 9)
  expect(dashTuning(pilot).fuelFraction).toBeCloseTo(dart.fuelFraction * (1 - 2 * m.hoverHold.lift.dashFuel), 9)
  expect(dashTuning(pilot).burstSpeed).toBe(dart.burstSpeed + 2 * m.hoverHold.thrust.burstSpeed)
  expect(dashTuning(pilot).rearmTicks).toBe(dart.rearmTicks - Math.round(2 * m.hoverHold.turn.rearmTicks))
  const anchor = rigMovement('anchor').rocket
  expect(pilot.movement.tuning.rocket.airTurnRate).toBeCloseTo(anchor.airTurnRate * headline('turn', 2), 9)
  expect(pilot.movement.tuning.rocket.fastTurnRate).toBeCloseTo(anchor.fastTurnRate * headline('turn', 2) * carve(2), 9)
  // Held speed stops at all of it, and the rearm at its floor.
  setPatchCounts(pilot, { thrust: 99, turn: 99 })
  expect(rigTuning(pilot)!.hoverHold!.store).toBeLessThanOrEqual(m.hoverHold.thrust.maximumStore)
  expect(dashTuning(pilot).rearmTicks).toBeGreaterThanOrEqual(m.hoverHold.turn.minimumRearmTicks)
  setPatchCounts(pilot, { lift: 2, thrust: 2, turn: 2 })

  equipRig(pilot, 'tether')
  const line = rigTuning(pilot)!.tether!
  const rope = pilotRigs.tether.tether!
  expect(line.range).toBe(rope.range + 2 * m.tether.lift.range)
  expect(line.duration).toBeCloseTo(rope.duration + 2 * m.tether.lift.duration, 9)
  expect(line.reel).toBe(rope.reel + 2 * m.tether.thrust.reel)
  expect(line.slingshot).toBeCloseTo(rope.slingshot + 2 * m.tether.thrust.slingshot, 9)
  expect(line.terrainCone).toBeCloseTo(rope.terrainCone! + 2 * m.tether.turn.terrainCone, 9)
  expect(pilot.movement.tuning.rocket.maxSpeed).toBeCloseTo(rigMovement('tether').rocket.maxSpeed * headline('momentum', 2), 9)

  equipRig(pilot, 'comet')
  const burst = rigTuning(pilot)!.burst!
  expect(burst.charge).toBeCloseTo(pilotRigs.comet.burst!.charge * (1 - 2 * m.burst.lift.charge), 9)
  expect(burst.maximumSpeed).toBe(pilotRigs.comet.burst!.maximumSpeed + 2 * m.burst.thrust.maximumSpeed)
  expect(pilot.movement.tuning.rocket.fastTurnRate).toBeCloseTo(rigMovement('comet').rocket.fastTurnRate * headline('turn', 2) * carve(2)
    + 2 * m.burst.turn.fastTurnRate, 9)
  expect(pilot.movement.tuning.rocket.maxSpeed).toBeCloseTo(rigMovement('comet').rocket.maxSpeed * headline('momentum', 2), 9)

  // Over the shared cap a kind counts as the cap, and the same counts give the same object.
  setPatchCounts(pilot, { lift: 100, thrust: 100, turn: 100 })
  expect(rigTuning(pilot)).toBe(patchedRig('comet', { lift: patchCap, thrust: patchCap,
    turn: patchCap }).tuning)
})

it('builds the patched profile over the rig and keeps it through a snapshot restore', () => {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0, 0.02, 0), { id: 'pilot' })
  equipRig(pilot, 'comet')
  setPatchCounts(pilot, { thrust: 3, turn: 2, weight: -1 })
  applyRoleProfile(pilot)
  const comet = rigMovement('comet')
  const { rocket } = pilot.movement.tuning
  const carve = Math.max(patchCosts.thrust.minimum, 1 - 3 * patchCosts.thrust.fastTurn)
  expect(rocket.maxSpeed).toBeCloseTo(comet.rocket.maxSpeed * headline('momentum', 3), 9)
  expect(rocket.acceleration).toBeCloseTo(comet.rocket.acceleration * (patchHeadlines.thrust.accelerationFloor + 3 * patchHeadlines.thrust.acceleration) * (1 + patchEffects.weight.drag), 9)
  expect(rocket.fastTurnRate).toBeCloseTo((comet.rocket.fastTurnRate * headline('turn', 2) * carve
    + 2 * movementPatches.burst.turn.fastTurnRate) * (1 + patchEffects.weight.stiffness), 9)
  expect(pilot.movement.tuning.mass).toBeCloseTo(comet.mass * (1 - patchEffects.weight.mass), 9)
  expect(rocket.capacity).toBeCloseTo(comet.rocket.capacity * headline('lift', 0), 9)
  // Negative Weight burns less fuel.
  expect(rocket.consumption).toBeCloseTo(comet.rocket.consumption * (1 - patchCosts.weight.fuel), 9)
  const profile = pilot.movement.tuning
  const saved = snapshotPilot(pilot)

  setPatchCounts(pilot, {})
  equipRig(pilot, undefined)
  expect(pilot.movement.tuning.rocket.maxSpeed).toBeCloseTo(rigMovement(undefined).rocket.maxSpeed * headline('momentum', 0), 9)
  restorePilot(pilot, saved)
  expect(pilot.patches).toMatchObject({ thrust: 3, turn: 2, weight: -1 })
  // The same counts give the same profile object, so the motor sees no change.
  expect(pilot.movement.tuning).toBe(profile)
})

it('lets Comet earn the third weapon form and carry it through every swap', () => {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec())
  equipRig(pilot, 'comet')
  expect(addPatches(pilot, 'drone', 6)).toBe(6)
  for (const rig of [undefined, ...allRigIds]) {
    equipRig(pilot, rig)
    expect(weaponFormOf(pilot, undefined)).toBe(3)
  }
})

it('keeps early pickups at full strength and gives diminishing gains through 19', () => {
  expect(patchCap).toBe(19)
  expect(patchPower(-2)).toBe(-2)
  expect(patchPower(3)).toBe(3)
  let lastGain = 1
  for (let count = 4; count <= patchCap; count++) {
    const gain = patchPower(count) - patchPower(count - 1)
    expect(gain).toBeGreaterThan(0)
    expect(gain).toBeLessThan(lastGain)
    lastGain = gain
  }
  expect(patchPower(patchCap + 1)).toBe(patchPower(patchCap))
})

it('trades steering growth for speed on Comet and tank growth for running on Keel', () => {
  const gains = (rig: typeof allRigIds[number]) => {
    const build = (n: number) => patchedRig(rig, { lift: n, thrust: n, turn: n, stride: n })
    const early = build(3), late = build(12)
    return {
      speed: late.rocket.softSpeed / early.rocket.softSpeed,
      steering: late.rocket.airTurnRate / early.rocket.airTurnRate,
      tank: late.rocket.capacity / early.rocket.capacity,
      run: late.ground.runSpeed / early.ground.runSpeed,
    }
  }
  expect(gains('comet').speed).toBeGreaterThan(gains('anchor').speed)
  expect(gains('comet').steering).toBeLessThan(gains('anchor').steering)
  expect(gains('keel').tank).toBeLessThan(gains('kite').tank)
  expect(gains('keel').run).toBeGreaterThan(gains('kite').run)
})

import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { createMatch, disposeMatch, getOperator, pickups, joinMatch, stepMatch, type Match } from '../../packages/shared/match/world'
import { beginRound } from '../../packages/shared/match/round'
import { spawnPickup } from '../../packages/shared/match/loot'
import { radialForce } from '../../packages/shared/combat/spatial'
import { lifetime } from '../../packages/shared/combat/components'
import { prismState } from '../../packages/shared/match/prism'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { encodeInput } from '../../packages/shared/match/protocol'
import { barrage, groundUnder, prize, strikeTarget } from '../../packages/shared/combat/orbital'
import { applyDamage } from '../../packages/shared/combat/damage'
import { resetMovement } from '../../packages/shared/movement/motor'
import { isDead, ticks } from '../../packages/shared/combat/rules'
import { prismRules, orbitalBarrage, powers } from '../../packages/content/match/prism'
import { vec } from '../../packages/shared/movement/math'
import { carveSolid } from '../../packages/shared/physics/holes'
import { createCombatWorld, disposeCombatWorld, practicePolicy, spawnPilot, stepCombat } from '../../packages/shared/combat/world'
import { claimPracticePrize, keepPracticePrism, resetRange } from '../../packages/shared/combat/practice'
import { arenaMaps } from '../../packages/content/maps'
import { ffaRules } from '../../packages/content/match/ffa'
import type { StageBox } from '../../packages/shared/physics/stage'

beforeAll(async () => { await RAPIER.init() })

let match: Match | undefined
afterEach(() => { if (match) disposeMatch(match); match = undefined })

function dunesMatch() {
  match = createMatch(undefined, undefined, 1, 7, 'dunes')
  joinMatch(match, 'a', 0)
  joinMatch(match, 'b', 4)
  beginRound(match)
  return match
}

function press(session: Match, id: string, combat: Record<string, boolean>, pitch = -1.2) {
  const pilot = getOperator(session, id)!
  queueInput(session, id, encodeInput(session.tick + 1, 0, {
    aim: { yaw: 0, pitch, ads: false, shoulder: 1 },
    movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: false, melee: false, meleePressed: false, ...combat },
  }, true, pilot.life.revision))
}

it('sends a Prism after the opening delay and hands its barrage to the last hit', () => {
  const session = dunesMatch()
  for (let tick = 0; tick < ticks(ffaRules.fieldEvents.prism.first!) + 2; tick++) stepMatch(session)
  const prism = prismState(session)
  expect(prism).toBeTruthy()
  expect(matchSnapshots(session).get('a')!.ffa.prism?.id).toBe(prism!.id)
  // It sinks from its entry height toward its band and stays inside the arena.
  for (let tick = 0; tick < 240; tick++) stepMatch(session)
  const drifted = prismState(session)!
  expect(drifted.position.y).toBeLessThan(prism!.position.y)
  expect(Math.abs(drifted.position.x)).toBeLessThan(session.map.bounds.x)
  applyDamage(session, { source: 'b', target: prism!.id, amount: 10, delivery: 'weapon' })
  applyDamage(session, { source: 'a', target: prism!.id, amount: prismRules.health, delivery: 'weapon' })
  expect(session.entities.query(prize).length).toBe(0)
  expect(session.entities.get('a', barrage)?.charges).toBe(orbitalBarrage.charges)
  expect(session.entities.get('b', barrage)).toBeUndefined()
  expect(session.notices.some(notice => notice.event.type === 'prismBreak')).toBe(true)
}, 15_000)

it('keeps a Prism hovering off the practice start and arms the pilot who breaks it', () => {
  const map = arenaMaps.dunes
  const world = createCombatWorld(map, { targets: map.practice.targets, breakable: 'owned', policy: {
    ...practicePolicy, killed: (target, damage) => { claimPracticePrize(world, target.id, damage.source) },
  } })
  try {
    const pilot = spawnPilot(world, map.practice.spawn)
    const first = keepPracticePrism(world, pilot.spawn.position)!
    expect(first).toBeTruthy()
    expect(first.y).toBeGreaterThan(map.practice.spawn.y + prismRules.altitude.min - 2)
    expect(keepPracticePrism(world, pilot.spawn.position)).toBeUndefined()
    const prism = prismState(world)!
    applyDamage(world, { source: pilot.id, target: prism.id, amount: prismRules.health, delivery: 'weapon' })
    expect(world.entities.get(pilot.id, barrage)).toMatchObject({ power: prism.power, charges: powers[prism.power].charges })
    stepCombat(world, [])
    expect(keepPracticePrism(world, pilot.spawn.position)).toBeTruthy()
    expect(prismState(world)!.id).not.toBe(prism.id)
    expect(prismState(world)!.power).toBe('blackHole')
    resetRange(pilot)
    expect(world.entities.get(pilot.id, barrage)).toBeUndefined()
    expect(prismState(world)).toBeUndefined()
  } finally { disposeCombatWorld(world) }
})

it('burns a shaft through the island where a strike lands and kills the pilot under it', () => {
  const session = dunesMatch()
  const caller = getOperator(session, 'a')!
  const victim = getOperator(session, 'b')!
  session.entities.set('a', barrage, { power: 'orbital', charges: 3, readyAt: 0 })
  resetMovement(caller.movement, vec(60, (groundUnder(session, 60, -10) ?? 0) + 0.05, -10))
  stepMatch(session)
  press(session, 'a', { strikePressed: true })
  stepMatch(session)
  const strikes = matchSnapshots(session).get('a')!.ffa.strikes
  expect(strikes.length).toBe(1)
  expect(session.entities.get('a', barrage)?.charges).toBe(2)
  const point = strikes[0].position
  resetMovement(victim.movement, vec(point.x + 1, (groundUnder(session, point.x + 1, point.z) ?? 0) + 0.05, point.z))
  victim.life.spawnProtectedUntil = 0
  for (let tick = 0; tick < ticks(orbitalBarrage.delay) + 2; tick++) stepMatch(session)
  expect(session.holes.length).toBe(1)
  expect(groundUnder(session, point.x, point.z)).toBeUndefined()
  expect(isDead(victim.vitals)).toBe(true)
  expect(matchSnapshots(session).get('a')!.holes.length).toBe(1)
  // A new round restores the island.
  beginRound(session)
  expect(session.holes.length).toBe(0)
  expect(groundUnder(session, point.x, point.z)).toBeDefined()
})

it('aims strikes at the terrain under the crosshair', () => {
  const session = dunesMatch()
  const caller = getOperator(session, 'a')!
  caller.look.aim = { yaw: 0, pitch: -0.6, ads: false, shoulder: 1 }
  const target = strikeTarget(caller)
  expect(target).toBeTruthy()
  expect(target!.z).toBeLessThan(caller.movement.position.z)
})

it('cuts a round footprint out of a box and keeps the rest', () => {
  const box: StageBox = { center: vec(0, 0, 0), size: vec(20, 1, 20), tone: 'deck' }
  const pieces = carveSolid(box, [{ x: 0, z: 0, radius: 4 }]) as StageBox[]
  const covers = (x: number, z: number) => pieces.some(piece =>
    Math.abs(x - piece.center.x) <= piece.size.x / 2 && Math.abs(z - piece.center.z) <= piece.size.z / 2)
  expect(covers(0, 0)).toBe(false)
  expect(covers(2, 2)).toBe(false)
  expect(covers(8, 8)).toBe(true)
  expect(covers(0, 6)).toBe(true)
  expect(covers(-9, 0)).toBe(true)
})

it('casts a single Black Hole that sweeps pilots and loose loot into orbit and ejects both', () => {
  const session = dunesMatch()
  const caster = getOperator(session, 'a')!
  const victim = getOperator(session, 'b')!
  session.entities.set('a', barrage, { power: 'blackHole', charges: 1, readyAt: 0 })
  resetMovement(caster.movement, vec(0, 35, 30))
  stepMatch(session)
  press(session, 'a', { strikePressed: true }, 0)
  stepMatch(session)
  expect(session.entities.get('a', barrage)).toBeUndefined()
  const [[, field, life]] = session.entities.query(radialForce, lifetime)
  const { end, arrives } = field.orbit!
  while (session.tick < arrives + ticks(2)) stepMatch(session)
  resetMovement(victim.movement, vec(end.x + 10, end.y, end.z))
  victim.life.spawnProtectedUntil = 0
  const id = spawnPickup(session, vec(end.x - 10, end.y, end.z), { kind: 'ability', ability: 'magnet', charges: 1 })
  const item = pickups(session).find(p => p.id === id)!
  stepMatch(session)
  expect(victim.movement.velocity.x).toBeLessThan(0)
  expect(item.velocity!.x).toBeGreaterThan(0)
  while (session.tick < life.until - 1) stepMatch(session)
  expect(victim.movement.velocity.y).toBeGreaterThan(25)
  expect(item.velocity!.y).toBeGreaterThan(25)
})

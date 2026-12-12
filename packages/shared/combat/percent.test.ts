import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { length, vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { respawn } from './combatant'
import { applyDamage } from './damage'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { damagePercent, installPercent } from './percent'
import { createVitals, isDead } from './rules'
import { addBody, impulseBody } from './spatial'
import { createCombatWorld, disposeCombatWorld, spawnPilot, type CombatWorld } from './world'

const floor: StageBox = { center: vec(0, -0.5, 0), size: vec(120, 1, 120), tone: 'floor' }
const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function arena() {
  const world = createCombatWorld([floor])
  worlds.push(world)
  return world
}

it('turns damage into percent on a pilot and on an unfamiliar prop, and only lethal damage ends a life', () => {
  const world = arena()
  const pilot = spawnPilot(world, vec(0, 3), { id: 'pilot' })
  installPercent(world, pilot.id, { growth: 0.01 })
  applyDamage(world, { source: 'rival', target: pilot.id, amount: pilot.vitals.max * 3, delivery: 'weapon' })
  expect(isDead(pilot.vitals)).toBe(false)
  expect(world.entities.get(pilot.id, damagePercent)?.value).toBe(pilot.vitals.max * 3)

  // A practice-style prop with health and a hurtbox takes the same model with no pilot code.
  world.entities.create('bell')
  addBody(world, 'bell', { position: vec(4, 2, 0) }, { velocity: vec() }, { mass: 1 })
  const vitals = createVitals(20)
  addPropHurtbox(world, 'bell', [{ shape: sphereShape(0.6), center: vec() }], vitals)
  installPercent(world, 'bell', { growth: 0.01, scale: 0.5 })
  applyDamage(world, { source: 'rival', target: 'bell', amount: 50, delivery: 'weapon' })
  expect(isDead(vitals)).toBe(false)
  expect(world.entities.get('bell', damagePercent)?.value).toBe(25)

  applyDamage(world, { source: 'ring-out', target: pilot.id, amount: pilot.vitals.max, delivery: 'environment', lethal: true })
  expect(isDead(pilot.vitals)).toBe(true)
  respawn(pilot)
  expect(world.entities.get(pilot.id, damagePercent)?.value).toBe(0)
})

it('scales hostile impulses and the launch cap with percent, and survives a snapshot restore', () => {
  const world = arena()
  const fresh = spawnPilot(world, vec(-10, 3), { id: 'fresh' })
  const battered = spawnPilot(world, vec(10, 3), { id: 'battered' })
  for (const pilot of [fresh, battered]) {
    pilot.life.spawnProtectedUntil = 0
    pilot.movement.velocity = vec()
  }
  installPercent(world, fresh.id, { growth: 0.01 })
  installPercent(world, battered.id, { growth: 0.01 }).value = 100
  const shove = { vector: vec(6), strong: false, cause: { kind: 'actor' as const, source: 'rival' } }
  impulseBody(world, fresh.id, shove)
  impulseBody(world, battered.id, shove)
  expect(length(battered.movement.velocity)).toBeCloseTo(length(fresh.movement.velocity) * 2, 3)

  // A launch big enough to hit the per-tick cap at 0% flies farther at 100%: the cap grows with percent.
  const launch = { vector: vec(0, 0, 200), strong: true, cause: { kind: 'actor' as const, source: 'rival' } }
  fresh.movement.velocity = vec()
  battered.movement.velocity = vec()
  world.tick++
  impulseBody(world, fresh.id, launch)
  impulseBody(world, battered.id, launch)
  expect(length(battered.movement.velocity)).toBeGreaterThan(length(fresh.movement.velocity) * 1.9)

  const saved = snapshotPilot(battered)
  expect(saved.percent).toEqual({ value: 100, growth: 0.01, scale: 1 })
  world.entities.remove(battered.id, damagePercent)
  restorePilot(battered, saved)
  expect(world.entities.get(battered.id, damagePercent)).toEqual({ value: 100, growth: 0.01, scale: 1 })
  restorePilot(fresh, { ...snapshotPilot(fresh), percent: undefined })
  expect(world.entities.get(fresh.id, damagePercent)).toBeUndefined()
})

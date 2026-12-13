import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { ffaRules } from '../../content/match/ffa'
import { swordTuning } from '../../content/weapons/pilot'
import { activeShift, gravityShift } from '../combat/gravity'
import { restoreCombatEntities, snapshotCombatEntities } from '../combat/entity-snapshot'
import { ticks } from '../combat/rules'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepPilot } from '../combat/world'
import { plus, vec } from '../movement/math'
import { advanceBell, spawnBell } from './bell'
import { beginRound } from './round'
import { createMatch, disposeMatch, joinMatch, operators, pickups, stepMatch, supply } from './world'

beforeAll(async () => { await RAPIER.init() })

it.each([false, true])('rings only on a heavy and releases the island after 20 seconds (heavy %s)', heavy => {
  const match = createMatch(ffaRules, undefined, 1, 24, 'paradiso')
  try {
    joinMatch(match, 'a')
    joinMatch(match, 'b')
    beginRound(match)
    const [pilot, other] = operators(match)
    pilot.movement.position = vec(0, 150)
    const idle = {
      movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
      aim: { yaw: 0, pitch: 0, shoulder: 1 as const, ads: false },
      combat: { fire: false, melee: false, meleePressed: false },
    }
    const windup = { ...idle, combat: { ...idle.combat, melee: heavy } }
    stepPilot(pilot, { ...windup, combat: { ...windup.combat, meleePressed: true } })
    for (let i = 1; i < ticks(heavy ? swordTuning.heavyWindup : swordTuning.lightWindup); i++) stepPilot(pilot, windup)
    spawnBell(match, plus(pilot.movement.position, vec(0, -3, -4)))
    stepPilot(pilot, idle)
    advanceBell(match)
    expect(Boolean(activeShift(match))).toBe(heavy)
    if (!heavy) return
    expect(other.movement.velocity.y).toBeGreaterThan(10)
    const end = match.tick + ticks(20)
    expect(snapshotCombatEntities(match).find(row => row.gravityShift)?.gravityShift?.end).toBe(end)
    const replay = createCombatWorld(match.map)
    try {
      replay.tick = match.tick
      const local = spawnPilot(replay, vec(0, 150), { id: 'replay' })
      restoreCombatEntities(replay, snapshotCombatEntities(match), local.id)
      local.movement.grounded = false
      local.movement.velocity = vec()
      local.movement.rocket.fuel = 0
      stepPilot(local, idle)
      expect(local.movement.velocity.y).toBeCloseTo(-local.movement.tuning.gravity * 0.1 / ticks(1))
      expect(local.movement.rocket.fuel).toBeGreaterThan(0.4)
      const takeoff = local.movement.position.y
      local.movement.velocity = vec(0, other.movement.velocity.y)
      for (let i = 0; i < ticks(12.8); i++) stepPilot(local, idle)
      const climb = local.movement.position.y - takeoff
      expect(climb).toBeGreaterThan(195)
      replay.tick = end - 1
      stepPilot(local, idle)
      expect(local.movement.velocity.y).toBeLessThan(-10)
    } finally {
      disposeCombatWorld(replay)
    }
    const crate = match.entities.values(supply)[0]
    const prize = pickups(match).find(item => item.kind === 'allPatch')!
    stepMatch(match)
    expect(crate.position.y).toBeGreaterThan(crate.ground.y)
    match.tick = end - 1
    stepMatch(match)
    expect(activeShift(match)).toBeUndefined()
    expect(prize.velocity!.y).toBeLessThan(0)
    expect(pilot.movement.velocity.y).toBeLessThan(0)
    beginRound(match)
    expect(match.entities.values(gravityShift)).toHaveLength(0)
  } finally {
    disposeMatch(match)
  }
})

import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { patchCap } from '../../content/patches/pilot'
import { vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { applyRoleProfile } from './combatant'
import { setPatchCounts } from './patches'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat, type CombatWorld } from './world'

const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

const floor: StageBox = { center: vec(0, -0.5), size: vec(200, 1, 200), tone: 'floor' }
const input = (wish: Vec3): ArenaInput => ({
  movement: { wish, facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
})

/** A pilot capped in `kind` rushing down -z past an unpatched one standing at `bystander`. */
function rush(kind: 'weight' | 'thrust' | undefined, bystander: Vec3, speed: number) {
  const world = createCombatWorld([floor], { authoritative: true, allowsDamage: () => true })
  worlds.push(world)
  const runner = spawnPilot(world, vec(0, 0.016, 0), { id: 'runner' })
  const other = spawnPilot(world, bystander, { id: 'other' })
  if (kind) {
    setPatchCounts(runner, { [kind]: patchCap(undefined, kind) })
    applyRoleProfile(runner)
  }
  const health = other.vitals.value
  let pushed = vec()
  for (let tick = 0; tick < 40; tick++) {
    runner.movement.velocity = vec(0, runner.movement.velocity.y, -speed)
    stepCombat(world, [{ pilot: runner, input: input(vec(0, 0, -1)) }, { pilot: other, input: input(vec()) }])
    const v = other.movement.velocity
    if (Math.hypot(v.x, v.z) > Math.hypot(pushed.x, pushed.z)) pushed = v
  }
  return { pushed, hurt: health - other.vitals.value }
}

describe('cap moments', () => {
  it('a capped Weight body-checks a pilot it runs into along its line, without damage', () => {
    const { pushed, hurt } = rush('weight', vec(0, 0.016, -6), 12)
    expect(pushed.z).toBeLessThan(-6)
    expect(hurt).toBe(0)
    expect(rush(undefined, vec(0, 0.016, -6), 12).pushed.z).toBeGreaterThan(-6)
  })

  it('a capped Thrust at speed buffets a pilot it passes sideways off its line', () => {
    const { pushed } = rush('thrust', vec(2.2, 0.016, -14), 70)
    expect(pushed.x).toBeGreaterThan(4)
    expect(rush(undefined, vec(2.2, 0.016, -14), 70).pushed.x).toBeLessThan(1)
  })
})

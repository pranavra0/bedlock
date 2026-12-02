import { setSecondary } from '../../packages/shared/combat/weapons'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { createMatch, disposeMatch, startSolo, stepMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { resetRange, setPracticeAbility } from '../../packages/shared/combat/practice'
import { snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import { createHash } from 'node:crypto'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { pilotRangeSpawn, pilotRangeTargets, yardBoxes } from '../../packages/content/maps/yard'
import { ffaRules } from '../../packages/shared/match/ffa'
import { encodeInput } from '../../packages/shared/match/protocol'
import { vec } from '../../packages/shared/movement/math'

beforeAll(async () => { await RAPIER.init() })

// Commit the Sluice Grand Failure balance and topology as deterministic traces.
// Hash every tick's observable state, including ordered events. Checkpoints localize
// divergence while keeping the trace independent of fixture size and snapshot sorting.
function trace() {
  let hash = createHash('sha256')
  const checkpoints: string[] = []
  return {
    record(tick: number, state: unknown) {
      hash.update(JSON.stringify(state))
      if (tick % 120 === 0) {
        checkpoints.push(hash.digest('hex'))
        hash = createHash('sha256')
      }
    },
    checkpoints,
  }
}

function command(tick: number): ArenaInput {
  const cycle = tick % 180
  // These traces capture gameplay before crouch input was enabled.
  return {
    aim: { yaw: Math.sin(tick / 85) * 0.6, pitch: -0.1, ads: cycle < 90, shoulder: cycle < 100 ? 1 : -1 },
    movement: { wish: vec(0, 0, cycle < 140 ? -1 : 1), facing: vec(0, 0, -1),
      jump: cycle === 22, jumpHeld: cycle >= 22 && cycle < 32, boost: cycle >= 32 && cycle < 64, crouch: false },
    combat: { fire: cycle < 105, reload: cycle === 121, melee: cycle >= 104 && cycle < 133,
      meleePressed: cycle === 104, parryPressed: cycle === 146, switchWeapon: cycle === 72,
      abilitySlot: cycle === 35 ? 0 : cycle === 92 ? 1 : cycle === 156 ? 2 : undefined },
  }
}

it('matches the practice range trace', () => {
  const world = createCombatWorld(yardBoxes, { targets: pilotRangeTargets })
  const arena = spawnPilot(world, pilotRangeSpawn)
  const run = trace()
  try {
    setSecondary(arena, 'launcher')
    setPracticeAbility(arena, 2, 'bouncePad')
    for (let tick = 1; tick <= 480; tick++) {
      if (tick === 301) resetRange(arena)
      stepPilot(arena, command(tick))
      run.record(tick, [snapshotPilot(arena), [...arena.world.dummies.values()].map(target => [target.position, target.velocity, target.vitals]), world.events.splice(0).map(({ event }) => event)])
    }
  } finally { disposeCombatWorld(arena.world) }
  expect(run.checkpoints).toEqual([
    '88923916e9ac602c962ffaccc880015816d0bb47361a3c9edcfa2d5f9fd7b3a2',
    'b01f568f704e41ef61458e0b8da2666e8260bbacace313835f5124383e8b036a',
    '6387c64dbb2f0a3ec0c754d603c08f9367e30220f6cce1ec20c5ce5614ec1b53',
    '0c61583fab0a9f32556406d1c25f6d6f2cb0c26c4f935ad4771b6bc4d51f9725',
  ])
})

it('matches the seeded match trace through the mech round', () => {
  const match = createMatch({ ...ffaRules, duration: 7, transition: 0.5, bossDuration: 3.5, supplyInterval: 1.3, respawn: 0.5 },
    { seed: 123, bots: 4, difficulty: 'Hard', botMelee: 'mixed', experimentalAbilities: true })
  const run = trace()
  try {
    match.debugBots = true
    startSolo(match, 'local')
    let frame = matchSnapshots(match).get('local')!
    for (let tick = 1; tick <= 720; tick++) {
      queueInput(match, 'local', encodeInput(tick, Math.max(0, frame.tick - 3.5), command(tick), tick % 119 !== 0, frame.self.revision))
      stepMatch(match)
      frame = matchSnapshots(match).get('local')!
      run.record(tick, frame)
    }
    expect(frame.ffa.status).toBe('finished')
  } finally { disposeMatch(match) }
  expect(run.checkpoints).toEqual([
    '24acb9f91e5c7f551490c7c932c63b0ef3385a2585b4a0f2a70a49be8859dd7a',
    '021eefb88d520557df11304e9daaa03d56445d18c7b478f0921079d2cb258857',
    '2f452e2588e96cf5c5c9382e83d61747191047c9aa9d0f20aabcc52157e4fbbf',
    '43b73de9570acd1bf6c28542ce59a4ef1153708a80d10e3aa74f692f7ee5879d',
    'b2989d0b04c6c5da913eb502a92a996e8dd85d181aad77285a14ea1cbee0ba1b',
    '2c8d817a765e89935e2aa26815b0f10a499fd114e55c726e62a087c0a9422d92',
  ])
})

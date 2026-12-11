import { appendFileSync } from 'node:fs'
import { practiceMotor } from '../../packages/shared/combat/components'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { createMatch, disposeMatch, getOperator, startSolo, stepMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { resetRange, setPracticeLoadout } from '../../packages/shared/combat/practice'
import { snapshotCombatEntities } from '../../packages/shared/combat/entity-snapshot'
import { snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import { createHash } from 'node:crypto'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { pilotRangeSpawn, pilotRangeTargets, yardBoxes } from '../../packages/content/maps/yard'
import { ffaRules } from '../../packages/content/match/ffa'
import { encodeInput } from '../../packages/shared/match/protocol'
import { vec } from '../../packages/shared/movement/math'

beforeAll(async () => { await RAPIER.init() })

// Commit the Sluice Grand Failure balance and topology as deterministic traces.
// Hash every tick's observable state, including ordered events. Checkpoints localize
// divergence without storing every snapshot. See docs/gameplay-simulation.md for the migration comparison.
function trace() {
  let hash = createHash('sha256')
  const checkpoints: string[] = []
  return {
    record(tick: number, state: unknown) {
      const tracePath = process.env.BEDLOCK_PARITY_TRACE
      if (tracePath) appendFileSync(tracePath + (Array.isArray(state) ? '-practice' : '-match'), JSON.stringify(state) + '\n')
      hash.update(JSON.stringify(state))
      if (tick % 120 === 0) {
        checkpoints.push(hash.digest('hex'))
        hash = createHash('sha256')
      }
    },
    checkpoints,
  }
}

function command(tick: number, _arena: Pilot): ArenaInput {
  const cycle = tick % 180
  // These traces capture gameplay before crouch input was enabled.
  // The gunbot goes out at cycle 35 and is recalled at 156, so the docked gun, a deployed ability and a recall all appear.
  return {
    aim: { yaw: Math.sin(tick / 85) * 0.6, pitch: -0.1, ads: cycle < 90, shoulder: cycle < 100 ? 1 : -1 },
    movement: { wish: vec(0, 0, cycle < 140 ? -1 : 1), facing: vec(0, 0, -1),
      jump: cycle === 22, jumpHeld: cycle >= 22 && cycle < 32, boost: cycle >= 32 && cycle < 64, boostPressed: cycle === 32, crouch: false },
    combat: { fire: cycle < 105, melee: cycle >= 104 && cycle < 133,
      meleePressed: cycle === 104, parryPressed: cycle === 146, deployPressed: cycle === 35 || cycle === 156 },
  }
}

it('matches the practice range trace', () => {
  const world = createCombatWorld(yardBoxes, { targets: pilotRangeTargets })
  const arena = spawnPilot(world, pilotRangeSpawn)
  const run = trace()
  try {
    setPracticeLoadout(arena, { weapon: 'smg', ability: 'twister' })
    for (let tick = 1; tick <= 480; tick++) {
      if (tick === 301) resetRange(arena, { weapon: 'launcher', ability: 'wheel' })
      stepPilot(arena, command(tick, arena))
      run.record(tick, [snapshotPilot(arena), [...arena.world.entities.values(practiceMotor)].map(target => [target.position, target.velocity, target.vitals]), world.events.splice(0).map(({ event }) => event), snapshotCombatEntities(world)])
    }
  } finally { disposeCombatWorld(arena.world) }
  expect(run.checkpoints).toEqual([
    '7b181aeb39341dddffea7f724f53cde3c1ba15fc288819fb7612197f6f5c2592',
    'f87cb6f1f42d73f5894e91c4ffdc2fd6414fd0010f8994dddeab3d46c8c3c33f',
    '0195a04b46f809c2b6f905243f007b0e512271b138b65c79394bd1b01c48a08b',
    '456f8b899dd0ea5b9410eedb084523b201ce6a69c93ad8a3e80f0e66d8fedd9a',
  ])
}, 15_000)

it('matches the seeded match trace through the scramble, Rumble and results', () => {
  const match = createMatch({ ...ffaRules, duration: 10, finalReveal: 2, finalDuration: 4, supplyInterval: 1.3, respawn: 0.5 },
    { seed: 123, bots: 4, difficulty: 'Hard', botMelee: 'mixed' }, 1, undefined, 'sluice')
  const run = trace()
  try {
    match.debugBots = true
    startSolo(match, 'local')
    const local = getOperator(match, 'local')!
    let frame = matchSnapshots(match).get('local')!
    for (let tick = 1; tick <= 840; tick++) {
      queueInput(match, 'local', encodeInput(tick, Math.max(0, frame.tick - 3.5), command(tick, local), tick % 119 !== 0, frame.self.life.revision))
      stepMatch(match)
      frame = matchSnapshots(match).get('local')!
      run.record(tick, frame)
    }
    expect(frame.ffa.status).toBe('finished')
    expect(frame.ffa.result?.placement).toHaveLength(5)
  } finally { disposeMatch(match) }
  expect(run.checkpoints).toEqual([
    '26cc9b24dec8a013a696568794b2248fc4943ad9627dd26eee1c4172740e8749',
    '5d628af29a15c72b302a1da5608ee96ead0028f622492eb07f70b8f4fe70b552',
    '2d227cd15a9a74f8f0df861870a339f9fdb7f0a052bc060bafd9118caea1ce36',
    'd201dbe655b1ec753d09925b5821d3236000dfb2201f70a7ea25789733275fd7',
    'ddedcd1040d452dc643b8fa6bdc54696e1cfae3f519f9cb38a264652c5f69624',
    '9e2c299e5f91ac171e0cf6d90bd404f4bf8d1de7c93f7ac3a168d67b4cf8afb3',
    '645e23e02c4e9c80f97db0ba60ee1bc9293bf4025b0ca6ca643e1ecc3a22bd82',
  ])
}, 15_000)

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
import { tuneEvents } from '../../packages/content/match/events'
import { encodeInput } from '../../packages/shared/match/protocol'
import { vec } from '../../packages/shared/movement/math'

beforeAll(async () => { await RAPIER.init() })

// Commit the Sluice Grand Failure balance and topology as deterministic traces.
// Hash every tick's observable state, including ordered events. Checkpoints localize
// divergence without storing every snapshot. See docs/gameplay-simulation.md for the parity workflow.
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
    '0de9f195780689ebba404ead149e5d3a00022a48b25023024b83230c1aab92e3',
    '35356ecc8e682bbf3f58cd7ad968f1ec2e4139985d6eac80cd0b2510db6a585b',
    '87b7aebc988500546b961b95f7b735f461e1d26c5fc7da9c7310762e545db447',
    '79f388ab72b604aaeeca9cb5ea0f38d996fc108fb7cc18417babca416f3e33c2',
  ])
}, 15_000)

it('matches the seeded match trace through the scramble, Sumo and results', () => {
  const match = createMatch({ ...ffaRules, duration: 10, finalReveal: 2, finalDuration: 4, fieldEvents: tuneEvents({ supplyDrop: { every: 1.3 } }), respawn: 0.5,
    finalWeights: { sumo: 1, drop: 0, gates: 0, gallery: 0 } },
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
      // The gunbot’s pickup animation cues travel alongside the deterministic gameplay state.
      const { pickupCues: _pickupCues, ...gameplay } = frame
      run.record(tick, gameplay)
    }
    expect(frame.ffa.status).toBe('finished')
    expect(frame.ffa.result?.placement).toHaveLength(5)
  } finally { disposeMatch(match) }
  expect(run.checkpoints).toEqual([
    '82ac578ff9d74ca040282dd633b25af3f88e2028be940cafb8b8f14196fc54c7',
    '4622f68327029965bfaf1c0774b7ad192e739a635880dd756f5d85fff36c72a9',
    '55cafe3bb6af9a7ee875774c4465712579c31daff8ef8f21ab0738e31328a3bc',
    'bf9cf27435266319788df2a4ea361a9efca1d8b6f8b889e7e684debcf8f48b71',
    '08b0a12aa7322f3cb8c60344b25bfc15af4b6529cabca80dc73956dd4365319f',
    '00797887e04da2347255aa6caa1ddab53cea8bb352c5056d37a087720c4230eb',
    'b8d060c135e47f0270a8f834463582eec9d897df3eda30e547f9badab87cce87',
  ])
}, 15_000)

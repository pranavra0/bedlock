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
    '68c1958158a76898128c41ffecb08d775b1cf054e9aa1647fae7873ad137be9d',
    'eaeecfd6e2167a21a1eea15d1529dcc6023e9381acfdfa496fc5383d45abb9f2',
    'c27ecc1b22c6e3fdeceff5b4d8a7826ca2ec5bd9437bbba64fa19600d425e251',
    '156c438fc1d3457faf947224f3946e708f92ffcf60f261993ae1dcb3a72f7aab',
  ])
}, 15_000)

it('matches the seeded match trace from the FFA into Titan selection', () => {
  const match = createMatch({ ...ffaRules, duration: 10, supplyInterval: 1.3, respawn: 0.5 },
    { seed: 123, bots: 4, difficulty: 'Hard', botMelee: 'mixed' }, 1, undefined, 'sluice')
  const run = trace()
  try {
    match.debugBots = true
    startSolo(match, 'local')
    const local = getOperator(match, 'local')!
    let frame = matchSnapshots(match).get('local')!
    for (let tick = 1; tick <= 720; tick++) {
      queueInput(match, 'local', encodeInput(tick, Math.max(0, frame.tick - 3.5), command(tick, local), tick % 119 !== 0, frame.self.life.revision))
      stepMatch(match)
      frame = matchSnapshots(match).get('local')!
      run.record(tick, frame)
    }
    expect(frame.ffa.status).toBe('transition')
    expect(frame.ffa.candidate).toBeTruthy()
  } finally { disposeMatch(match) }
  expect(run.checkpoints).toEqual([
    'd9c3e02d1f9cc7c1789385a7688875452546b051091e03d6d251b5add3404e7d',
    '2fc5e488687706e07b709dce047401936db62ef406333ff984fbae4a6d880b44',
    '02d7ce7e0812af8395247fdb84e903a25442767f3f053b292b27574c0dbff30b',
    '2898bb9ba7a2c3f32003e58fa2bc869c0f170744b6d8619def5ba911fd9b820e',
    '34a56ff61fa46422164b5f7929a181861607c4fb8f970137ad1390bafa907cf1',
    '803ea5a5be64c2e79d994125e57c21dd389305e729a6ab17cc1235931c2ed0fc',
  ])
}, 15_000)

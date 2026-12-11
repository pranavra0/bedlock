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
    'c5b1f86f8f3523423b35734ca5810c1eff5db038701c21890ad4d56c09195a19',
    'a7e809572fcb0dfc70603785e0c140d8ebbf94d0dfdef9acabf974b4e076858a',
    '85c116afddb0c093afc5376a366f3b1499d8a766a873514a13005d2b73bec568',
    'fad0cf4a5a98acc23ec25a03fd38af87010dbdbd691766332f21530c4dd4b9e7',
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
    '6ae96af81af4c8d530c4ccaba6301cedc51dc1cd94eeab3263848a9a8b914b5a',
    '77b5d998bb428705bfb01343f83458a5b7b8015db463b2f5cba858431d69a71d',
    '4044e971fe41cd92e7c2675e0a3bf7cf88b8c8799a1f03673e46296c7f3301c4',
    'f2828445ff49f75887a6c729577a3c5542d58ac5e0b4e4d5e2ddd92ef570279e',
    'ba7b2f3eb51ec368b3382c3424aa02418c9f233362617df3008ef569e2ff12c9',
    '65934c0123a4a92d2e97ceeeecd16a5ef794564d9ab9291a857e77650c787786',
  ])
}, 15_000)

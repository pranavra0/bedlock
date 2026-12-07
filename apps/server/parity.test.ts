import { practiceMotor } from '../../packages/shared/combat/components'
import { setSecondary } from '../../packages/shared/combat/weapons'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { createMatch, disposeMatch, startSolo, stepMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { resetRange, setPracticeAbility } from '../../packages/shared/combat/practice'
import { snapshotCombatEntities } from '../../packages/shared/combat/entity-snapshot'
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

function command(tick: number): ArenaInput {
  const cycle = tick % 180
  // These traces capture gameplay before crouch input was enabled.
  return {
    aim: { yaw: Math.sin(tick / 85) * 0.6, pitch: -0.1, ads: cycle < 90, shoulder: cycle < 100 ? 1 : -1 },
    movement: { wish: vec(0, 0, cycle < 140 ? -1 : 1), facing: vec(0, 0, -1),
      jump: cycle === 22, jumpHeld: cycle >= 22 && cycle < 32, boost: cycle >= 32 && cycle < 64, boostPressed: cycle === 32, crouch: false },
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
      run.record(tick, [snapshotPilot(arena), [...arena.world.entities.values(practiceMotor)].map(target => [target.position, target.velocity, target.vitals]), world.events.splice(0).map(({ event }) => event), snapshotCombatEntities(world)])
    }
  } finally { disposeCombatWorld(arena.world) }
  expect(run.checkpoints).toEqual([
    '21e6842b33aec7baaa7e3330be9531be8d28140c85476601b7d43e44df56f26a',
    'aa158f50814c5b927cc251e42d399666f1ab06caed79035f90383d3e015393d1',
    '044d118e40e8bb29bed49edd186ab1144de4928dba8ecbdf89b96747e9dfe881',
    '1fc1166a9aef3e06f68c7d192d1ed8e7a5ff4e590dc83a6d791e7ca94e19f312',
  ])
}, 15_000)

it('matches the seeded match trace through the Titan round', () => {
  const match = createMatch({ ...ffaRules, duration: 7, transition: 0.5, bossDuration: 3.5, supplyInterval: 1.3, respawn: 0.5 },
    { seed: 123, bots: 4, difficulty: 'Hard', botMelee: 'mixed', experimentalAbilities: true })
  const run = trace()
  try {
    match.debugBots = true
    startSolo(match, 'local')
    let frame = matchSnapshots(match).get('local')!
    for (let tick = 1; tick <= 720; tick++) {
      queueInput(match, 'local', encodeInput(tick, Math.max(0, frame.tick - 3.5), command(tick), tick % 119 !== 0, frame.self.life.revision))
      stepMatch(match)
      frame = matchSnapshots(match).get('local')!
      run.record(tick, frame)
    }
    expect(frame.ffa.status).toBe('finished')
  } finally { disposeMatch(match) }
  expect(run.checkpoints).toEqual([
    'd957adca84145709bc00820ca3896482a285f33a19cf3eea695ba23ae70c08f3',
    '8e387d23aceeb46bf892c8128c7ed883d2ae2d5a7d3c3a8f1a8225ac7826a353',
    'b6d22543ad58faba8a7aa7fe9c89381d0234a0d84fe3cd9fc18b4fdeb8701fa3',
    'ba603c36367c0d2474a43283bfe440419213c068d9bf536c8eb73674a06dfe2b',
    'ee28c8ac99a89cc5186b324fbcef030db601d8e0a596c58e1b93bf02039ba9ad',
    '1ec5d25ab996755a1c84cfb9ec20e9c92330c9fb8e257fbc1482203dcc0ef781',
  ])
}, 15_000)

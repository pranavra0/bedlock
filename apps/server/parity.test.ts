import { setSecondary } from '../../packages/shared/combat/weapons'
import { stepPilot, disposeCombatWorld } from '../../packages/shared/combat/world'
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
import { createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'

beforeAll(async () => { await RAPIER.init() })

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
  return {
    aim: { yaw: Math.sin(tick / 85) * 0.6, pitch: -0.1, ads: cycle < 90, shoulder: cycle < 100 ? 1 : -1 },
    movement: { wish: vec(0, 0, cycle < 140 ? -1 : 1), facing: vec(0, 0, -1),
      jump: cycle === 22, jumpHeld: cycle >= 22 && cycle < 32, boost: cycle >= 32 && cycle < 64, crouch: cycle > 140 },
    combat: { fire: cycle < 105, reload: cycle === 121, melee: cycle >= 104 && cycle < 133,
      meleePressed: cycle === 104, parryPressed: cycle === 146, switchWeapon: cycle === 72,
      abilitySlot: cycle === 35 ? 0 : cycle === 92 ? 1 : cycle === 156 ? 2 : undefined },
  }
}

it('matches the pre-refactor practice range trace', () => {
  const world = createCombatWorld(yardBoxes, { targets: pilotRangeTargets })
  const arena = spawnPilot(world, pilotRangeSpawn)
  const run = trace()
  try {
    setSecondary(arena, 'launcher')
    setPracticeAbility(arena, 2, 'bouncePad')
    for (let tick = 1; tick <= 480; tick++) {
      if (tick === 301) resetRange(arena)
      stepPilot(arena, command(tick))
      run.record(tick, [snapshotPilot(arena), [...arena.world.dummies.values()].map(target => [target.position, target.velocity, target.health]), world.events.splice(0).map(({ event }) => event)])
    }
  } finally { disposeCombatWorld(arena.world) }
  expect(run.checkpoints).toEqual([
    'e63b87b783fe70a1dce8ab08b1c04bd4847a71f632b0a30720ee7e9b6e95ec55',
    '6eb5d0521b0e8bc8b0c5d6312de430cf2e2987cc9052555778c077d03fd67336',
    'b9c38701896d8540bf1ebefa1fc0ba79ba7ebcbf37abe98594e5570e82cd8331',
    'cd510230fa54aa4445ec0f3c373fb759f4b053ad39ec730969e1adcca2885ae6',
  ])
})

it('matches the pre-refactor seeded match trace through the mech round', () => {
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
    '67d072bad541d8cece7c697b0ac7999b204e720e1ef4febf703b2ed30f53caa2',
    '07657d476ceac7a5873bccdc5a073220bf8143685f6481b283574d4cc798d9f0',
    '4a27b435a9ea8d69c8875d21298c3a7b7cb8bc8e587ff9d65bb49850b3f24f5a',
    '79bb3bf983573299b7593ba6ffc670f0d85c35ad5cf692dd591a623b7d17ef94',
    '140ba18c796c04fbe9687278f2929198c317159fe7a738365185bd3cf6270443',
    '0e74c6fc3701c5e8fb52cefc3526ed46bbb1f508bc7aca56f4c3727cdd01a60c',
  ])
})

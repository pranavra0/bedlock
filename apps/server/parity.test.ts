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
    'e63b87b783fe70a1dce8ab08b1c04bd4847a71f632b0a30720ee7e9b6e95ec55',
    'be4fe6328c00b44dbf42d0d42af8fc9c504b13830780471c9790929745efa7b9',
    '74dee82265e3b801126db7aedf195f08ca6aca9d0d95f26f6313f60acacf5e1f',
    '3cdf076bf669fea95fbe8455c03d5c46b8aedbd86dca8b50996a1dbee3c1bb5d',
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
    '1606759b01acab254aa85662ad858960dfb5c4a06730b82330d6f8c80716604a',
    '3dfdc1a008977bf0b3041c6151cdf7811710b32af6e1b4af65cc5f7e3effdb6e',
    '6ec62f1f94f9cce0f536aaeaf4cfb8e981b1c22d7e94afee56868dc559d50f28',
    'a2b4fc22165c5df89adf319fe52c585411094d13f7a3e1d11f7a1ac39c292727',
    'd92a53dae0e30f8741a12ef10e2108f154a03b7a92f22b7dd741862aeafe058a',
    '7354ed8dba8ee13e99af9ed9a08650b77976a48375d529ba43961186aff7f949',
  ])
})

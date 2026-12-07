import { practiceMotor } from '../../packages/shared/combat/components'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { createMatch, disposeMatch, getOperator, startSolo, stepMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { resetRange, setPracticeCards } from '../../packages/shared/combat/practice'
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

function command(tick: number, arena: Pilot): ArenaInput {
  const cycle = tick % 180
  const arsenal = arena.weaponControl.arsenal
  const next = arsenal.cards.find(card => card.id !== arsenal.selected)
  // These traces capture gameplay before crouch input was enabled.
  return {
    aim: { yaw: Math.sin(tick / 85) * 0.6, pitch: -0.1, ads: cycle < 90, shoulder: cycle < 100 ? 1 : -1 },
    movement: { wish: vec(0, 0, cycle < 140 ? -1 : 1), facing: vec(0, 0, -1),
      jump: cycle === 22, jumpHeld: cycle >= 22 && cycle < 32, boost: cycle >= 32 && cycle < 64, boostPressed: cycle === 32, crouch: false },
    combat: { fire: cycle < 105, reload: cycle === 121, melee: cycle >= 104 && cycle < 133,
      meleePressed: cycle === 104, parryPressed: cycle === 146, selectCard: cycle === 72 ? next?.id ?? 0 : undefined,
      cardId: arsenal.selected || undefined, castCard: cycle === 35 || cycle === 156 },
  }
}

it('matches the practice range trace', () => {
  const world = createCombatWorld(yardBoxes, { targets: pilotRangeTargets })
  const arena = spawnPilot(world, pilotRangeSpawn)
  const run = trace()
  try {
    setPracticeCards(arena, ['shotgun', 'launcher'])
    for (let tick = 1; tick <= 480; tick++) {
      if (tick === 301) {
        resetRange(arena)
        setPracticeCards(arena, ['meteor', 'launcher'])
      }
      stepPilot(arena, command(tick, arena))
      run.record(tick, [snapshotPilot(arena), [...arena.world.entities.values(practiceMotor)].map(target => [target.position, target.velocity, target.vitals]), world.events.splice(0).map(({ event }) => event), snapshotCombatEntities(world)])
    }
  } finally { disposeCombatWorld(arena.world) }
  expect(run.checkpoints).toEqual([
    '5b2a8005e88361756f5dbefd3bb72f8fe41d506547397bd42165d55e7c6e9ac7',
    'c62ef724818e7a76ef9e0649668752a2d19294a2af31e8dddcce791927dd02a7',
    '1969da2e376dbabf289e35dc8646a20b4e4e1fa516c842c66382ce30fd4d2caa',
    '95c7f4c99f9ceeadbc1f7a77cc071b6f3892f056866494948a5c31098e558100',
  ])
}, 15_000)

it('matches the seeded match trace through the Titan round', () => {
  const match = createMatch({ ...ffaRules, duration: 7, transition: 0.5, bossDuration: 3.5, supplyInterval: 1.3, respawn: 0.5 },
    { seed: 123, bots: 4, difficulty: 'Hard', botMelee: 'mixed' })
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
    expect(frame.ffa.status).toBe('finished')
  } finally { disposeMatch(match) }
  expect(run.checkpoints).toEqual([
    'd28c3a714c5ebd8000c7d3c89027916a44953374b5fdb640ae2c462f53386e73',
    'c424baf26951b308e7872c1adce4bfd3936f83446f55a71c0a5562c9ef7ebf97',
    '51588c9670462ef24ef52b5c45cdf25262e72b8f566ba1521cc1235db0ca9f7b',
    'e26a3f18282f611c89783fb2684ac2c5e19aa0ef328ac4b32f1cdd8eecc32808',
    '974cab39263a39c726e3e5e06c4735a78bc84c0eaad50e2c8d11685ff4bf9bdd',
    'bc9e3cd400c83051f158a7fe16deb7e6ee663163becc1b821d85d37d94d01aa9',
  ])
}, 15_000)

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
    '605c70640f853bf736d582bce2d5b08903e34b4c1f2533f38cfa7a453ba629f5',
    'a9e0687cf7cec91ee66a5a836827635aebbc0bf1ed8f37cfb68b11e37e38e6fc',
    '80b4b5c84809cf4d672db395820612add23fe2a8b4a3d1edc64f870ce0270e9b',
    '1e8591331eae8a56279ac98be89e3bb823cbd19a98bbd1f4293044ba234377fb',
  ])
}, 15_000)

it('matches the seeded match trace through the scramble, Sumo and results', () => {
  const match = createMatch({ ...ffaRules, duration: 10, finalIntro: 0, finalReveal: 2, finalDuration: 4, fieldEvents: tuneEvents({ supplyDrop: { every: 1.3 } }), respawn: 0.5,
    finalWeights: { sumo: 1, drop: 0, gates: 0, salvage: 0, lastStand: 0 } },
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
    '4938642e1f0d0706f3961f7476252b4b535434b80633714133cd80aa64438fdb',
    'd57a19d5e1414cb3b5f690004a54cedabd4805b2f2d0e5ade54395169220f118',
    '201dc5d29f5a89c985a583c41a642207d33dd9fe7e03957011bcbae6ee84dd05',
    '5544402a3d48fc9285f766c8f4a1afdd392b5c3555a2b3f036df18793540898f',
    '490e199428196e68d49ad7290063f52dc276457d967aab7605484eabdefd3c56',
    '32bb48527e1d26ba8a8861973f8ef995642825914852d25ae3a3c94565178170',
    '28c858a4189fa7b1316a63a84bc50aaf89e63b8fb8c18fe9525d5be6cc057829',
  ])
}, 15_000)

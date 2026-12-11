import { practiceMotor } from './components'
import { setPracticeLoadout } from './practice'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from './world'
import type { Pilot } from './combatant'
import { snapshotPilot } from './combat-snapshot'
import type { ArenaInput } from './combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { pilotRangeSpawn, pilotRangeTargets, yardBoxes } from '../../content/maps/yard'
import { FixedClock } from '../movement/clock'
import { vec } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { TargetDefinition } from './practice-targets'
import { pilotWeapons, swordTuning } from '../../content/weapons/pilot'
import { ticks } from './rules'

const arenas: Pilot[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })

const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const wall: StageBox = { center: vec(0, 2, -4), size: vec(10, 4, 0.5), tone: 'wall' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: -0.1, shoulder: 1, ads: true },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

function yard(definitions: TargetDefinition[], stage = [floor], at = vec(0, 0.016)) {
  const world = createCombatWorld(stage, { targets: definitions })
  const arena = spawnPilot(world, at)
  arenas.push(arena)
  const step = (input: Controls = {}, count = 1) => {
    for (let i = 0; i < count; i++) stepPilot(arena, {
      movement: { ...idle.movement, ...input.movement },
      combat: { ...idle.combat, ...input.combat },
      aim: { ...idle.aim, ...input.aim },
    })
  }
  return { arena, events: () => world.events.map(({ event }) => event), step }
}

describe('fixed-tick combat', () => {
  it('applies a headshot multiplier, range falloff, and sword obstruction', () => {
    const target = (z: number) => ({ id: 'post', position: vec(0.67, 0, z) })
    const close = yard([target(-8)])
    close.step({ combat: { fire: true }, aim: { pitch: -0.005 } })
    close.step({ aim: { pitch: -0.005 } }, 6)
    const { damage, headshot } = pilotWeapons.pistol.flight.pierce!
    expect(close.events()).toContainEqual(expect.objectContaining({ type: 'hit', headshot: true, amount: expect.closeTo(damage * headshot!) }))
    const far = yard([target(-58)])
    far.step({ combat: { fire: true }, aim: { pitch: -0.005 } })
    far.step({ aim: { pitch: -0.005 } }, 40)
    expect(far.arena.world.entities.get('post', practiceMotor)!.vitals.value).toBeGreaterThan(close.arena.world.entities.get('post', practiceMotor)!.vitals.value)
    expect(far.arena.world.entities.get('post', practiceMotor)!.vitals.value).toBeLessThan(100)

    const melee = yard([target(-1.8)], [floor, { ...wall, center: vec(0, 2, -0.9) }])
    melee.step({ combat: { meleePressed: true } })
    melee.step({}, ticks(swordTuning.lightWindup + swordTuning.active))
    expect(melee.arena.world.entities.get('post', practiceMotor)!.vitals.value).toBe(100)
  })

  it('telegraphs a patrolling training shot and checks arena cover', () => {
    const drone = { id: 'drone', behavior: 'drone' as const, position: vec(0, 0, -8),
      patrol: { offset: vec(2, 0, 0), period: 4 } }
    const open = yard([drone])
    open.step({}, 46)
    expect(open.arena.world.entities.get('drone', practiceMotor)!.position.x).toBeGreaterThan(1)
    expect(open.events()).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'rifle' }))
    open.step({}, 45)
    expect(open.events()).toContainEqual(expect.objectContaining({ type: 'shot', source: 'drone', weapon: 'pistol' }))
    expect(open.arena.vitals.value).toBe(open.arena.vitals.max - 13)
    const hidden = yard([drone], [floor, wall])
    hidden.step({}, 230)
    expect(hidden.arena.vitals.value).toBe(hidden.arena.vitals.max)
    expect(hidden.events().some(event => event.type === 'telegraph')).toBe(false)
  })

  it('replays practice combat identically at different render rates', () => {
    const replay = (fps: number) => {
      const { arena, events, step } = yard(pilotRangeTargets, yardBoxes, pilotRangeSpawn)
      setPracticeLoadout(arena, { weapon: 'launcher' })
      const clock = new FixedClock()
      for (let frame = 0; frame < fps * 5; frame++) clock.advance(1 / fps, () => {
        const now = arena.world.tick
        step({
          movement: { wish: vec(0, 0, -1), boost: now > 24 && now < 60, jump: now === 12 },
          combat: { fire: now < 100, deployPressed: now === 110 || now === 190, meleePressed: now === 72 },
          aim: { pitch: -0.07, ads: true },
        })
      })
      return { state: snapshotPilot(arena), events: events(), enemies: [...arena.world.entities.values(practiceMotor)].map(target => [target.position, target.vitals.value]) }
    }
    expect(replay(30)).toEqual(replay(144))
  })
})

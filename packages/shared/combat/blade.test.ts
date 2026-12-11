import { actionPolicy } from './action-policy'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { disposeCombatWorld, createCombatWorld, spawnPilot, stepCombat } from './world'
import { operatorMotor } from './components'
import type { ArenaInput } from './combat-input'
import type { Pilot } from './combatant'
import { recovering } from './reaction'
import { resetMovement } from '../movement/motor'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { impulseBody } from './spatial'
import { ticks } from './rules'
import { dashState } from './recovery'
import { length, minus, vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { swordLungeTuning, swordTuning } from '../../content/weapons/pilot'
import { parryTuning } from '../../content/combat/pilot'

const arenas: Pilot[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const arena of arenas.splice(0)) disposeCombatWorld(arena.world) })

function stage(solids: StageBox[] = [floor]) {
  const world = createCombatWorld(solids, { authoritative: true })
  const make = (id: string, position: Vec3, yaw = 0) => {
    const arena = spawnPilot(world, { ...position, y: position.y + 0.018 }, { id, spawnYaw: yaw, seed: 1, baseHealth: 100 })
    if (world.entities.query(operatorMotor).length === 1) arenas.push(arena)
    return arena
  }
  const step = (controls: Record<string, Controls> = {}, count = 1) => {
    for (let index = 0; index < count; index++) {
      const turns = [...world.entities.values(operatorMotor)].map(pilot => {
        const input = controls[pilot.id]
        return { pilot, input: {
          aim: { ...idle.aim, yaw: pilot.spawn.yaw, ...input?.aim },
          movement: { ...idle.movement, ...input?.movement },
          combat: { ...idle.combat, ...input?.combat },
        } }
      })
      stepCombat(world, turns, true, false)
    }
  }
  return { world, make, step, events: () => world.events.map(({ event }) => event) }
}

const tap = { combat: { meleePressed: true } }
/** Ticks until a pending lunge's blade goes live. */
const untilStrike = (attacker: Pilot) => attacker.swordControl.swordSwing!.start - attacker.world.tick

it('lunges a target in the cone along a locked direction and strikes it', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  const target = make('target', vec(0.4, 0, -6), Math.PI)
  step({ attacker: tap })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'lunge', source: 'attacker', target: 'target' }))
  const swing = attacker.swordControl.swordSwing!
  expect(swing.lunge?.target).toBe('target')
  step({}, untilStrike(attacker))
  expect(attacker.movement.position.z).toBeLessThan(-3)
  expect(target.vitals.value).toBe(100 - swordTuning.damage)
})

it('ignores targets outside the cone and keeps an ordinary light', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  make('target', vec(6, 0, -4.5), Math.PI)
  step({ attacker: tap })
  expect(events()).not.toContainEqual(expect.objectContaining({ type: 'lunge' }))
  expect(attacker.swordControl.swordSwing?.lunge).toBeUndefined()
})

it('clips the lunge against low cover between the pilots', () => {
  const low: StageBox = { center: vec(0, 0.35, -2.6), size: vec(6, 0.7, 0.3), tone: 'wall' }
  const { make, step, events } = stage([floor, low])
  const attacker = make('attacker', vec())
  const target = make('target', vec(0, 0, -7.6), Math.PI)
  step({ attacker: tap })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'lunge' }))
  step({}, untilStrike(attacker) + ticks(swordTuning.active))
  expect(attacker.movement.position.z).toBeGreaterThan(-2.6)
  expect(target.vitals.value).toBe(100)
})

it('plants the attacker on a confirmed heavy hit and holds that line through the slash', () => {
  const { make, step } = stage()
  const attacker = make('attacker', vec(0, 30, 0))
  const target = make('target', vec(0, 30, -3.8), Math.PI)
  const hold = { combat: { melee: true } }
  step({ attacker: { combat: { melee: true, meleePressed: true } } })
  step({ attacker: hold }, ticks(swordTuning.heavyWindup) - 1)
  attacker.movement.velocity = vec(0, 0, -10)
  step()

  expect(target.vitals.value).toBe(100 - swordTuning.heavyDamage)
  expect(attacker.movement.velocity.z).toBe(0)
  expect(attacker.swordControl.swordSwing?.stopped).toBe(true)
  const planted = attacker.movement.position.z
  step({}, 5)
  expect(attacker.movement.position.z).toBeCloseTo(planted)
})

it('buffers a parry for a press made just before its cooldown clears', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec())
  pilot.defense.guard.readyAt = pilot.world.tick + ticks(0.04)

  step({ pilot: { combat: { parryPressed: true } } })
  expect(events().some(event => event.type === 'telegraph' && event.attack === 'guard')).toBe(false)
  step({}, ticks(0.04))

  expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', source: 'pilot', attack: 'guard' }))
  expect(pilot.defense.guard.until).toBeGreaterThan(pilot.world.tick)
})

it('locks blade and dash after a whiffed lunge and lets a dash cancel the lunge without the lock', () => {
  for (const cancel of [false, true]) {
    const { make, step } = stage()
    const attacker = make('attacker', vec())
    const target = make('target', vec(0, 0, -6), Math.PI)
    step({ attacker: tap })
    expect(attacker.swordControl.swordSwing?.lunge).toBeDefined()
    resetMovement(target.movement, vec(0, 0.018, -40))
    if (cancel) {
      step({ attacker: { combat: { dashPressed: true }, movement: { wish: vec(1) } } })
      expect(attacker.swordControl.swordSwing).toBeUndefined()
      continue
    }
    step({}, untilStrike(attacker) + ticks(swordTuning.active))
    expect(attacker.swordControl.swordSwing).toBeUndefined()
    const lock = attacker.world.tick + ticks(swordLungeTuning.whiffLock)
    expect(attacker.swordControl.meleeAt).toBe(lock)
    expect(dashState(attacker)!.readyAt).toBe(lock)
    expect(attacker.defense.attackLockUntil).toBe(0)
  }
})

it('parries a lunge on its strike tick and gives the defender a long punish window', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  const defender = make('defender', vec(0, 0, -6), Math.PI)
  step({ attacker: tap })
  step({}, untilStrike(attacker) - 1)
  step({ defender: { combat: { parryPressed: true } } })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'parry', source: 'defender', attacker: 'attacker' }))
  expect(defender.vitals.value).toBe(100)
  const now = attacker.world.tick
  expect(attacker.defense.staggerUntil).toBe(now + ticks(parryTuning.stagger))
  expect(defender.defense.punish).toEqual({ target: 'attacker', until: now + ticks(parryTuning.stagger) })
  // The staggered attacker can't swing, shoot or parry.
  step({ attacker: { combat: { meleePressed: true, parryPressed: true } } })
  expect(attacker.swordControl.swordSwing).toBeUndefined()
  expect(attacker.defense.guard.until).toBeLessThanOrEqual(attacker.world.tick)
  step({}, ticks(parryTuning.stagger) - 2)
  expect(actionPolicy(attacker)).toMatchObject({ fire: false, dash: false, jetsCut: true })
  step()
  expect(actionPolicy(attacker)).toMatchObject({ fire: true, dash: true, jetsCut: false })
})

const wall: StageBox = { center: vec(0, 3, -4), size: vec(12, 6, 0.5), tone: 'wall' }

it('slides a launched pilot along a wall without pinning it, and recovers it in the air', () => {
  const { world, make, step } = stage([floor, wall])
  const victim = make('victim', vec(0, 0, 0))
  make('striker', vec(0, 0, 6), Math.PI)
  impulseBody(world, victim.id, { vector: vec(6, 3, -40), strong: true, cause: { kind: 'actor', source: 'striker' } })
  let contact: Vec3 | undefined
  for (let index = 0; index < 30 && !contact; index++) {
    step()
    if (victim.movement.position.z < -3) contact = { ...victim.movement.position }
  }
  expect(contact).toBeDefined()
  step({}, 4)
  // Walls remove the velocity into them and nothing else: the pilot keeps sliding and falling.
  expect(victim.movement.position.z).toBeGreaterThan(-4)
  expect(victim.movement.position.x).toBeGreaterThan(contact!.x)
  expect(length(minus(victim.movement.position, contact!))).toBeGreaterThan(0.1)
  step({}, 90)
  expect(recovering(victim)).toBe(false)
})

it('replays a lunge from snapshots', () => {
  const lunge = stage()
  const attacker = lunge.make('attacker', vec())
  lunge.make('target', vec(0.4, 0, -6), Math.PI)
  // Let both pilots settle so the target holds still while the attacker replays.
  lunge.step({}, 30)
  lunge.step({ attacker: tap })
  lunge.step({}, 3)
  const saved = snapshotPilot(attacker)
  lunge.step({}, 4)
  const expected = { ...attacker.movement.position }
  restorePilot(attacker, saved)
  lunge.step({}, 4)
  expect(attacker.movement.position).toEqual(expected)
})

it('aims the heavy launch with the camera inside the launch cone', () => {
  const lift = (pitch: number) => {
    const { make, step } = stage()
    make('attacker', vec())
    const target = make('target', vec(0, 0, -2.6), Math.PI)
    const hold = { combat: { melee: true }, aim: { pitch } }
    step({ attacker: { combat: { melee: true, meleePressed: true }, aim: { pitch } } })
    step({ attacker: hold }, ticks(swordTuning.heavyWindup) - 1)
    step({ attacker: { aim: { pitch } } })
    expect(target.vitals.value).toBe(100 - swordTuning.heavyDamage)
    return target.movement.velocity
  }
  const level = lift(0)
  const high = lift(0.9)
  expect(high.y).toBeGreaterThan(level.y + 4)
  expect(level.z).toBeLessThan(high.z)
})

it('keeps airborne light and heavy attacks aimed steeply down from casting Meteor', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec(0, 2.2, 0))
  const target = make('target', vec(0, 0, -2), Math.PI)
  const down = { pitch: -1.2 }
  step({ attacker: { combat: { melee: true, meleePressed: true }, aim: down } })
  step({ attacker: { combat: { melee: true }, aim: down } }, ticks(swordTuning.heavyWindup) - 1)
  step({ attacker: { aim: down } })
  expect(attacker.movement.rocket.plunge).toBe(0)
  expect(events()).not.toContainEqual(expect.objectContaining({ type: 'ability', ability: 'meteor' }))
  expect(events()).toContainEqual(expect.objectContaining({ type: 'melee', source: 'attacker', heavy: true }))

  const air = stage()
  const slasher = air.make('slasher', vec(0, 2.2, 0))
  air.make('dummy', vec(0, 0, -2), Math.PI)
  air.step({ slasher: { combat: { meleePressed: true }, aim: down } })
  air.step({}, ticks(swordTuning.lightWindup) + 1)
  expect(slasher.movement.rocket.plunge).toBe(0)
  expect(air.events()).toContainEqual(expect.objectContaining({ type: 'melee', source: 'slasher' }))
  expect(target.vitals.value).toBeLessThanOrEqual(100)
})

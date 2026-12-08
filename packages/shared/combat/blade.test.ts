import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { disposeCombatWorld, createCombatWorld, spawnPilot, stepCombat } from './world'
import { operatorMotor } from './components'
import type { ArenaInput } from './combat-input'
import type { Pilot } from './combatant'
import { pinnedOf } from './effects'
import { recovering } from './reaction'
import { resetMovement } from '../movement/motor'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { impulseBody } from './spatial'
import { ticks } from './rules'
import { dashState } from './recovery'
import { length, minus, vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { swordLungeTuning, swordTuning } from '../../content/weapons/pilot'
import { launchTuning, parryTuning, pilotWallPin, pilotWallRebound } from '../../content/combat/pilot'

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
    const arena = spawnPilot(world, { ...position, y: position.y + 0.018 }, { id, spawnYaw: yaw, seed: 1 })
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

it('lunges a target in the cone along a locked direction and strikes it', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  const target = make('target', vec(0.4, 0, -6), Math.PI)
  step({ attacker: tap })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'lunge', source: 'attacker', target: 'target' }))
  const swing = attacker.swordControl.swordSwing!
  expect(swing.lunge?.target).toBe('target')
  step({}, ticks(swordLungeTuning.travel))
  expect(attacker.movement.position.z).toBeLessThan(-3)
  expect(target.vitals.value).toBe(100 - swordTuning.damage)
})

it('ignores targets outside the cone and keeps an ordinary light', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  make('target', vec(3.5, 0, -5), Math.PI)
  step({ attacker: tap })
  expect(events()).not.toContainEqual(expect.objectContaining({ type: 'lunge' }))
  expect(attacker.swordControl.swordSwing?.lunge).toBeUndefined()
})

it('clips the lunge against low cover between the pilots', () => {
  const low: StageBox = { center: vec(0, 0.35, -2.6), size: vec(6, 0.7, 0.3), tone: 'wall' }
  const { make, step, events } = stage([floor, low])
  const attacker = make('attacker', vec())
  const target = make('target', vec(0, 0, -6.5), Math.PI)
  step({ attacker: tap })
  expect(events()).toContainEqual(expect.objectContaining({ type: 'lunge' }))
  step({}, ticks(swordLungeTuning.travel) + ticks(swordTuning.active))
  expect(attacker.movement.position.z).toBeGreaterThan(-2.6)
  expect(target.vitals.value).toBe(100)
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
    step({}, ticks(swordLungeTuning.travel) + ticks(swordTuning.active))
    expect(attacker.swordControl.swordSwing).toBeUndefined()
    const lock = attacker.world.tick + ticks(swordLungeTuning.whiffLock)
    expect(attacker.swordControl.meleeAt).toBe(lock)
    expect(dashState(attacker)!.readyAt).toBe(lock)
    expect(attacker.defense.attackLockUntil).toBe(0)
  }
})

it('parries a lunge on its strike tick, staggers the attacker and guarantees the punish', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec())
  const defender = make('defender', vec(0, 0, -6), Math.PI)
  step({ attacker: tap })
  step({}, ticks(swordLungeTuning.travel) - 1)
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
  // The defender's punish turns toward the attacker even with its aim off target.
  step({}, ticks(parryTuning.successRecovery))
  step({ defender: { combat: { meleePressed: true }, aim: { yaw: Math.PI + 0.7 } } })
  step({}, ticks(swordTuning.lightWindup) + 1)
  expect(attacker.vitals.value).toBe(100 - swordTuning.damage)
  expect(defender.defense.punish).toBeUndefined()
})

const pinWall: StageBox = { center: vec(0, 3, -4), size: vec(12, 6, 0.5), tone: 'wall' }

/** Launches `victim` into the wall and presses Space on `techAt` ticks after the launch. */
function launchIntoWall(techAt?: number) {
  const { world, make, step, events } = stage([floor, pinWall])
  const victim = make('victim', vec(0, 0, 0))
  make('striker', vec(0, 0, 6), Math.PI)
  impulseBody(world, victim.id, { vector: vec(0, 3, -40), strong: true, cause: { kind: 'actor', source: 'striker' } })
  for (let tick = 0; tick < 20; tick++) {
    step(tick === techAt ? { victim: { movement: { jump: true, jumpHeld: true } } } : {})
    if (events().some(event => event.type === 'pin' || event.type === 'rebound')) break
  }
  return { world, victim, step, events, contact: tick(world) }
}
const tick = (world: { tick: number }) => world.tick

it('pins a tumbling pilot that hits a wall without teching', () => {
  const { victim, events } = launchIntoWall()
  expect(events()).toContainEqual(expect.objectContaining({ type: 'pin', target: 'victim' }))
  const pin = pinnedOf(victim)!
  expect(pin.until).toBe(victim.world.tick + ticks(pilotWallPin.duration))
  expect(Math.abs(pin.normal.z)).toBeGreaterThan(0.9)
  expect(victim.movement.velocity).toEqual(vec())
})

it('rebounds a tech inside the buffer and pins one tick outside it', () => {
  const baseline = launchIntoWall()
  const contactAfter = baseline.contact - 1
  const inside = launchIntoWall(contactAfter - (pilotWallRebound.bufferTicks - 1))
  expect(inside.events()).toContainEqual(expect.objectContaining({ type: 'rebound' }))
  expect(pinnedOf(inside.victim)).toBeUndefined()
  const outside = launchIntoWall(contactAfter - pilotWallRebound.bufferTicks)
  expect(outside.events()).toContainEqual(expect.objectContaining({ type: 'pin' }))
})

it('holds the pin, keeps the juggle resistance and knocks the pilot off with a strong hit', () => {
  const { world, victim, step } = launchIntoWall()
  const at = { ...victim.movement.position }
  step({ victim: { movement: { wish: vec(1), boost: true, jump: true } } }, 5)
  expect(length(minus(victim.movement.position, at))).toBeLessThan(1e-6)
  expect(pinnedOf(victim)).toBeDefined()
  expect(world.tick).toBeLessThan(victim.defense.recovery.resistUntil)
  impulseBody(world, victim.id, { vector: vec(0, 0, 20), strong: true, cause: { kind: 'actor', source: 'striker' } })
  expect(pinnedOf(victim)).toBeUndefined()
  expect(victim.movement.velocity.z).toBeCloseTo(20 * launchTuning.repeatedScale / victim.movement.tuning.mass, 4)
})

it('replays a lunge and a pin from snapshots', () => {
  const lunge = stage()
  const attacker = lunge.make('attacker', vec())
  lunge.make('target', vec(0.4, 0, -6), Math.PI)
  lunge.step({ attacker: tap })
  lunge.step({}, 3)
  const saved = snapshotPilot(attacker)
  lunge.step({}, 4)
  const expected = { ...attacker.movement.position }
  restorePilot(attacker, saved)
  lunge.step({}, 4)
  expect(attacker.movement.position).toEqual(expected)

  const pin = launchIntoWall()
  const state = snapshotPilot(pin.victim)
  expect(state.effects.pinned).toBeDefined()
  pin.step({}, 3)
  restorePilot(pin.victim, state)
  expect(pinnedOf(pin.victim)).toEqual(state.effects.pinned)
  expect(recovering(pin.victim) || pin.victim.world.tick < (pin.victim.defense.recovery.resistUntil)).toBe(true)
})

it('aims the heavy launch with the camera inside the launch cone', () => {
  const lift = (pitch: number) => {
    const { make, step } = stage()
    make('attacker', vec())
    const target = make('target', vec(0, 0, -2.6), Math.PI)
    const hold = { combat: { melee: true }, aim: { pitch } }
    step({ attacker: { combat: { melee: true, meleePressed: true }, aim: { pitch } } })
    step({ attacker: hold }, ticks(swordTuning.heavyWindup))
    expect(target.vitals.value).toBe(100 - swordTuning.heavyDamage)
    return target.movement.velocity
  }
  const level = lift(0)
  const high = lift(0.9)
  const steep = lift(1.15)
  expect(high.y).toBeGreaterThan(level.y + 4)
  // Aim past the cone edge clamps to the edge.
  expect(steep.y).toBeCloseTo(high.y, 0)
  expect(level.z).toBeLessThan(high.z)
})

it('turns an airborne heavy aimed steeply down into a Meteor dive', () => {
  const { make, step, events } = stage()
  const attacker = make('attacker', vec(0, 7, 0))
  const target = make('target', vec(0, 0, -2), Math.PI)
  const hold = { combat: { melee: true }, aim: { pitch: -1.2 } }
  step({ attacker: { combat: { melee: true, meleePressed: true }, aim: { pitch: -1.2 } } })
  step({ attacker: hold }, ticks(swordTuning.heavyWindup))
  expect(attacker.movement.rocket.plunge).toBe(1)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'meteor', cue: 'cast' }))
  expect(events()).not.toContainEqual(expect.objectContaining({ type: 'melee', source: 'attacker' }))
  step({ attacker: { aim: { pitch: -1.2 } } }, 60)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'ability', ability: 'meteor', cue: 'impact' }))
  expect(target.vitals.value).toBeLessThan(100)
})

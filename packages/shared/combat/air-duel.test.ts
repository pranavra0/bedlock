import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { heavyCharge, parryTuning, pilotHealth, whiffCarry } from '../../content/combat/pilot'
import { swordTuning } from '../../content/weapons/pilot'
import { syncCollider } from '../movement/motor'
import { length, vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { actionPolicy } from './action-policy'
import { airChargeSpeed, storedSpeed, whiffCarrying } from './air-duel'
import { pilotRigs } from '../../content/rigs/pilot'
import { equipRig } from './rig'
import type { ArenaInput } from './combat-input'
import type { Pilot } from './combatant'
import { operatorMotor } from './components'
import { ticks } from './rules'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat } from './world'

const worlds: ReturnType<typeof createCombatWorld>[] = []
const floor: StageBox = { center: vec(0, -0.5), size: vec(200, 1, 200), tone: 'floor' }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

function stage() {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const make = (id: string, position: Vec3, yaw = 0) => spawnPilot(world, { ...position, y: position.y + 0.018 }, { id, spawnYaw: yaw, seed: 1 })
  const step = (controls: Record<string, Controls> = {}, count = 1) => {
    for (let index = 0; index < count; index++) {
      const turns = [...world.entities.values(operatorMotor)].map(pilot => {
        const input = controls[pilot.id]
        return { pilot, input: { aim: { ...idle.aim, yaw: pilot.spawn.yaw, ...input?.aim },
          movement: { ...idle.movement, ...input?.movement }, combat: { ...idle.combat, ...input?.combat } } }
      })
      stepCombat(world, turns, true, false)
    }
  }
  const events = () => world.events.map(({ event }) => event)
  return { world, make, step, events }
}

/** Puts a pilot high in the air, moving at `velocity`, with its spawn protection spent. */
function flying(pilot: Pilot, velocity: Vec3) {
  pilot.movement.position = vec(pilot.movement.position.x, 20, pilot.movement.position.z)
  pilot.movement.grounded = false
  syncCollider(pilot.movement)
  pilot.movement.velocity = velocity
  pilot.life.spawnProtectedUntil = 0
}

/** Holds the blade from this tick for `count` ticks. */
const holdHeavy = (step: ReturnType<typeof stage>['step'], id: string, count: number, extra: Controls = {}) => {
  step({ [id]: { ...extra, combat: { melee: true, meleePressed: true, ...extra.combat } } })
  step({ [id]: { ...extra, combat: { melee: true, ...extra.combat } } }, count - 1)
}

it('lets a pilot release early and carry the original flight arc through the heavy', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step()
  flying(pilot, vec(12, 0, -30))
  holdHeavy(step, 'pilot', ticks(swordTuning.heavyCue))
  const speed = Math.hypot(pilot.movement.velocity.x, pilot.movement.velocity.z)
  step({ pilot: { combat: { melee: true } } })
  const entry = pilot.movement.velocity
  expect(Math.hypot(entry.x, entry.z) / speed).toBeCloseTo(heavyCharge.keep, 1)
  expect(storedSpeed(pilot)).toBe(0)
  expect(actionPolicy(pilot).thrust).toBeLessThan(1)
  const height = pilot.movement.position.y
  step({}, ticks(swordTuning.heavyWindup) - ticks(swordTuning.heavyCue) - 1)
  expect(pilot.movement.position.y).toBeLessThan(height - 0.3)
  const prepared = pilot.movement.velocity
  step()
  expect(pilot.movement.velocity.x).toBeCloseTo(prepared.x, 0)
  expect(pilot.movement.velocity.z).toBeCloseTo(prepared.z, 0)
  expect(pilot.swordControl.swordSwing?.momentum).toBeGreaterThan(0.4)
})

it('banks a held brake into a steered heavy release from the air', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec())
  step()
  flying(pilot, vec(0, -2, -26))
  holdHeavy(step, 'pilot', ticks(swordTuning.heavyWindup))
  const charge = pilot.swordControl.airCharge
  expect(charge?.focus).toBeCloseTo(1)
  const speed = airChargeSpeed(charge)
  expect(speed).toBeGreaterThan(15)
  expect(Math.abs(pilot.movement.velocity.z)).toBeLessThan(6)
  step({ pilot: { aim: { yaw: -Math.PI / 2 } } })
  expect(pilot.movement.velocity.x).toBeGreaterThan(speed - 1)
  expect(pilot.swordControl.airCharge).toBeUndefined()
  expect(events()).toContainEqual(expect.objectContaining({ type: 'melee', heavy: true, charge: expect.any(Number) }))
})

it('can dash off the entry line before the heavy commits', () => {
  const { make, step, events } = stage()
  const pilot = make('pilot', vec())
  step()
  flying(pilot, vec(0, 0, -45))
  holdHeavy(step, 'pilot', ticks(swordTuning.heavyCue) + 1)
  step({ pilot: { combat: { melee: true, dashPressed: true }, movement: { wish: vec(1) } } })
  expect(pilot.swordControl.meleeSince).toBe(0)
  expect(storedSpeed(pilot)).toBe(0)
  expect(pilot.movement.velocity.x).toBeGreaterThan(12)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'feint' }))
})

it('leaves a grounded heavy alone', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step({}, 5)
  holdHeavy(step, 'pilot', ticks(swordTuning.heavyCue) + 1, { movement: { wish: vec(0, 0, -1) } })
  expect(storedSpeed(pilot)).toBe(0)
})

it('reverses an incoming light and stores a share of the approach', () => {
  const { make, step, events } = stage()
  const defender = make('defender', vec(0, 0, -2.2))
  const attacker = make('attacker', vec())
  step()
  for (const pilot of [defender, attacker]) pilot.life.spawnProtectedUntil = 0
  step({ attacker: { combat: { meleePressed: true } }, defender: { combat: { parryPressed: true } } })
  attacker.movement.velocity = vec(0, 0, -12)
  step({}, ticks(swordTuning.lightWindup) + 1)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'parry', source: 'defender', attacker: 'attacker' }))
  expect(defender.vitals.value).toBe(pilotHealth)
  expect(attacker.defense.staggerUntil).toBeGreaterThan(attacker.world.tick)
  expect(storedSpeed(defender)).toBeGreaterThan(2)
  expect(attacker.movement.velocity.z).toBeGreaterThan(0)
})

it('leaves a parry that caught nothing open, with the blade locked', () => {
  const { make, step } = stage()
  const defender = make('guard', vec())
  step({ guard: { combat: { parryPressed: true } } })
  step({}, ticks(parryTuning.active))
  expect(defender.swordControl.meleeAt).toBeGreaterThan(defender.world.tick + ticks(parryTuning.open) - 2)
  step({ guard: { combat: { meleePressed: true } } })
  expect(defender.swordControl.swordSwing).toBeUndefined()
})

it('returns a bolt caught in the parry window to its shooter', () => {
  const { make, step, events } = stage()
  const shooter = make('shooter', vec())
  const defender = make('defender', vec(0.65, 0, -12))
  step({}, 5)
  for (const pilot of [defender, shooter]) pilot.life.spawnProtectedUntil = 0
  step({ shooter: { combat: { fire: true } }, defender: { combat: { parryPressed: true } } })
  step({}, 30)
  expect(defender.vitals.value).toBe(pilotHealth)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'impact', deflection: expect.anything() }))
  expect(shooter.vitals.value).toBeLessThan(pilotHealth)
  // Catching a shot means the parry did not whiff.
  expect(events()).not.toContainEqual(expect.objectContaining({ type: 'telegraph', source: 'defender', attack: 'open' }))
})

it('keeps speed and sharpens turns after a whiffed heavy', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step({}, 3)
  step({ pilot: { combat: { melee: true, meleePressed: true } } })
  step({ pilot: { combat: { melee: true } } }, ticks(swordTuning.heavyWindup) - 1)
  step({}, ticks(swordTuning.heavyActive) + 2)
  expect(whiffCarrying(pilot)).toBe(true)
  expect(actionPolicy(pilot).thrust).toBe(1)
  expect(actionPolicy(pilot).dash).toBe(false)
  step({}, ticks(whiffCarry.duration))
  expect(whiffCarrying(pilot)).toBe(false)
})

it('holds altitude in an Anchor hover at an ordinary downward camera tilt, and keeps the speed the hover stopped', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step()
  equipRig(pilot, 'anchor')
  flying(pilot, vec(0, 0, -30))
  const height = pilot.movement.position.y
  const hover: Controls = { movement: { boost: true }, aim: { pitch: -0.25 } }
  step({ pilot: hover }, ticks(0.8))
  expect(Math.abs(pilot.movement.position.y - height)).toBeLessThan(0.3)
  expect(length(pilot.movement.velocity)).toBeLessThan(1)
  const held = storedSpeed(pilot)
  expect(held).toBeGreaterThan(30 * pilotRigs.anchor.hoverHold!.store * 0.8)
  // The dart out leaves at the held speed, not the Anchor's short dash.
  step({ pilot: { ...hover, combat: { dashPressed: true } } })
  expect(storedSpeed(pilot)).toBe(0)
  expect(length(pilot.movement.velocity)).toBeGreaterThan(held - 1)
})

it('throws an Anchor out of its hover along a heavy, even when the hold would lapse during the charge', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step()
  equipRig(pilot, 'anchor')
  flying(pilot, vec(0, 0, -30))
  const hover: Controls = { movement: { boost: true } }
  // Hover until the charge would outlast the hold, then swing.
  const lead = ticks(0.65 + pilotRigs.anchor.hoverHold!.seconds) - ticks(swordTuning.heavyCue) - 2
  step({ pilot: hover }, lead)
  holdHeavy(step, 'pilot', ticks(swordTuning.heavyWindup), hover)
  step({ pilot: hover })
  expect(-pilot.movement.velocity.z).toBeGreaterThan(30 * pilotRigs.anchor.hoverHold!.store * 0.8)
})

it('holds nothing in an ordinary hover', () => {
  const { make, step } = stage()
  const pilot = make('pilot', vec())
  step()
  flying(pilot, vec(0, 0, -30))
  step({ pilot: { movement: { boost: true } } }, 20)
  expect(storedSpeed(pilot)).toBe(0)
})

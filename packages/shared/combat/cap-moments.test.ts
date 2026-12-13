import { snapshotPilot, restorePilot } from './combat-snapshot'
import { flightViews } from './projectiles'
import { addBody } from './spatial'
import { motion } from './components'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { patchCap } from '../../content/patches/pilot'
import { vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import type { ArenaInput } from './combat-input'
import { applyRoleProfile } from './combatant'
import { setPatchCounts } from './patches'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat, type CombatWorld } from './world'

const worlds: CombatWorld[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const world of worlds.splice(0)) disposeCombatWorld(world) })

const floor: StageBox = { center: vec(0, -0.5), size: vec(200, 1, 200), tone: 'floor' }
const input = (wish: Vec3): ArenaInput => ({
  movement: { wish, facing: vec(0, 0, -1), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
  aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
})

/** A pilot capped in `kind` rushing down -z past an unpatched one standing at `bystander`. */
function rush(kind: 'weight' | 'thrust' | undefined, bystander: Vec3, speed: number) {
  const world = createCombatWorld([floor], { authoritative: true, allowsDamage: () => true })
  worlds.push(world)
  const runner = spawnPilot(world, vec(0, 0.016, 0), { id: 'runner' })
  const other = spawnPilot(world, bystander, { id: 'other' })
  if (kind) {
    setPatchCounts(runner, { [kind]: patchCap(undefined, kind) })
    applyRoleProfile(runner)
  }
  const health = other.vitals.value
  let pushed = vec()
  for (let tick = 0; tick < 40; tick++) {
    runner.movement.velocity = vec(0, runner.movement.velocity.y, -speed)
    stepCombat(world, [{ pilot: runner, input: input(vec(0, 0, -1)) }, { pilot: other, input: input(vec()) }])
    const v = other.movement.velocity
    if (Math.hypot(v.x, v.z) > Math.hypot(pushed.x, pushed.z)) pushed = v
  }
  return { pushed, hurt: health - other.vitals.value }
}

describe('cap moments', () => {
  it('a capped Weight body-checks a pilot it runs into along its line, without damage', () => {
    const { pushed, hurt } = rush('weight', vec(0, 0.016, -6), 12)
    expect(pushed.z).toBeLessThan(-6)
    expect(hurt).toBe(0)
    expect(rush(undefined, vec(0, 0.016, -6), 12).pushed.z).toBeGreaterThan(-6)
  })

  it('a capped Thrust at speed buffets a pilot it passes sideways off its line', () => {
    const { pushed } = rush('thrust', vec(2.2, 0.016, -14), 70)
    expect(pushed.x).toBeGreaterThan(4)
    expect(rush(undefined, vec(2.2, 0.016, -14), 70).pushed.x).toBeLessThan(1)
  })
})

function specialist(height = .016) {
  const world = createCombatWorld([floor], { authoritative: true })
  worlds.push(world)
  const pilot = spawnPilot(world, vec(0,height), { id: 'specialist' })
  setPatchCounts(pilot, { lift: 3, turn: 3, stride: 3, weight: 3, thrust: 3, edge: 3 })
  applyRoleProfile(pilot)
  const command = input(vec())
  const step = () => stepCombat(world, [{ pilot, input: command }])
  const cues = (kind: string) => world.events.filter(({event}) => event.type === 'milestone' && event.kind === kind)
  return { world, pilot, m: pilot.movement, step, command, cues }
}

it('spends one aerial jump and restores the spent state on replay', () => {
  const { pilot, m, command, step, cues } = specialist(12)
  step()
  command.movement.jump = true
  step()
  expect(m.velocity.y).toBeGreaterThan(10)
  const saved = snapshotPilot(pilot)
  step()
  const after = snapshotPilot(pilot)
  restorePilot(pilot, saved)
  step()
  expect(snapshotPilot(pilot)).toEqual(after)
  expect(cues('lift')).toHaveLength(1)
})

it('sprints after sustained running and loses the sprint on stop', () => {
  const { m, command, step, cues } = specialist()
  command.movement.wish = vec(0,0,-1)
  for (let i=0;i<80;i++) step()
  expect(-m.velocity.z).toBeGreaterThan(m.tuning.runSpeed*1.4)
  expect(cues('stride').length).toBeGreaterThan(0)
  command.movement.wish = vec()
  for (let i=0;i<40;i++) step()
  expect(Math.abs(m.velocity.z)).toBeLessThan(1)
})

it('carries speed through a straight reverse dash', () => {
  const { m, command, step, cues } = specialist(10)
  step()
  m.velocity = vec(0,0,29)
  command.movement.wish = vec(0,0,-1)
  command.combat.dashPressed = true
  step()
  expect(cues('turn')).toHaveLength(1)
  expect(m.velocity.z).toBeLessThan(-28)
})

it.each(['thrust','weight'])('sends a %s wave through an unfamiliar free body once', kind => {
  const sonic = kind === 'thrust'
  const { m, world, step, cues } = specialist(sonic ? 8 : 1)
  const id = world.entities.create('wind-chime')
  addBody(world,id,{position:vec(3,sonic ? 9 : 1)},{velocity:vec()},{mass:1})
  step()
  m.velocity = sonic ? vec(0,0,-38) : vec(0,-25)
  for (let i=0;i<6;i++) step()
  expect(cues(kind)).toHaveLength(1)
  expect(world.entities.get(id,motion)!.velocity.x).toBeGreaterThan(1)
})

it('launches exactly one piercing crescent from a full heavy', () => {
  const { m, world, command, step } = specialist()
  m.rocket.fuel = m.tuning.rocket.capacity
  command.combat.melee = command.combat.meleePressed = true
  step()
  command.combat.meleePressed = false
  for (let i=0;i<150 && !flightViews(world).length;i++) step()
  expect(flightViews(world)).toMatchObject([{ model: 'moonCutter', owner: 'specialist' }])
})

it('keeps partial heavy charges and builds below the Edge milestone melee-only', () => {
  for (const edge of [2, 3]) {
    const { pilot, m, world, command, step } = specialist()
    pilot.patches.edge = edge
    m.rocket.fuel = m.tuning.rocket.capacity * (edge === 3 ? .5 : 1)
    m.rocket.refuelIn = 2
    command.combat.melee = command.combat.meleePressed = true
    step()
    command.combat.meleePressed = false
    for (let i = 0; i < 150 && !pilot.swordControl.swordSwing; i++) step()
    expect(pilot.swordControl.swordSwing?.heavy).toBe(true)
    expect(flightViews(world)).toHaveLength(0)
  }
})

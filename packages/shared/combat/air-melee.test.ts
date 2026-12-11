import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { disposeCombatWorld, createCombatWorld, spawnPilot, stepCombat } from './world'
import { contactSphere, motionController, operatorMotor, transform } from './components'
import { addBody, swordResponse } from './spatial'
import { hover } from './orbital'
import { prismRules } from '../../content/match/prism'
import type { ArenaInput } from './combat-input'
import type { Pilot } from './combatant'
import { recovering } from './reaction'
import { restorePilot, snapshotPilot } from './combat-snapshot'
import { ticks } from './rules'
import { vec, type Vec3 } from '../movement/math'
import type { StageBox } from '../physics/stage'
import { swordTuning } from '../../content/weapons/pilot'
import { parryTuning, pilotHang } from '../../content/combat/pilot'
import { bladeHold, bladeReactions, enterHang, exposed, hanging, knockedDown, spiked, techOpensAt, type BladeReactions } from './air-melee'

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

function stage() {
  const world = createCombatWorld([floor], { authoritative: true })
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
const down = { pitch: -1.1 }

/** An airborne heavy aimed down from just above the victim. Returns once the spike has landed its impulse. */
function spikeFrom(height: number) {
  const scene = stage()
  const attacker = scene.make('attacker', vec(0, height, 0))
  const victim = scene.make('victim', vec(0, height, -2.2), Math.PI)
  scene.step({ attacker: { combat: { melee: true, meleePressed: true }, aim: down } })
  scene.step({ attacker: { combat: { melee: true }, aim: down } }, ticks(swordTuning.heavyWindup) - 1)
  scene.step({ attacker: { aim: down } })
  expect(spiked(victim)).toBe(true)
  return { ...scene, attacker, victim }
}

it('pops and brakes both pilots on an air-light contact and refreshes the combo hang', () => {
  const { make, step } = stage()
  const attacker = make('attacker', vec(0, 30, 0))
  const target = make('target', vec(0, 30, -2), Math.PI)
  const bystander = make('bystander', vec(12, 30, 0))
  for (const pilot of [attacker, target, bystander]) {
    pilot.movement.rocket.fuel = 50
    pilot.movement.rocket.refuelIn = 1
    pilot.movement.velocity = vec(16, -2, 0)
  }
  step({ attacker: tap })
  step({}, ticks(swordTuning.lightWindup))
  expect(target.vitals.value).toBe(target.vitals.max - swordTuning.damage)
  expect(hanging(target)).toBe(true)
  expect(hanging(attacker)).toBe(true)
  expect(hanging(bystander)).toBe(false)
  expect(attacker.movement.rocket.fuel).toBe(50 + attacker.movement.tuning.rocket.capacity * pilotHang.fuel)
  expect(target.movement.rocket.fuel).toBe(50 + target.movement.tuning.rocket.capacity * pilotHang.fuel)
  const saved = snapshotPilot(attacker)
  expect(saved.defense.hang?.refreshes).toBe(0)
  delete attacker.defense.hang
  restorePilot(attacker, saved)
  expect(snapshotPilot(attacker).defense.hang?.refreshes).toBe(saved.defense.hang?.refreshes)
  const before = Math.hypot(target.movement.velocity.x, target.movement.velocity.z)
  const height = target.movement.position.y
  step({}, ticks(pilotHang.duration) - 1)
  expect(hanging(target)).toBe(true)
  expect(Math.hypot(target.movement.velocity.x, target.movement.velocity.z)).toBeLessThan(before * 0.5)
  expect(target.movement.velocity.y).toBeGreaterThan(0)
  expect(target.movement.velocity.y).toBeLessThan(0.1)
  expect(target.movement.position.y).toBeGreaterThan(height)
  expect(target.movement.position.y).toBeGreaterThan(bystander.movement.position.y)
  step()
  expect(hanging(target)).toBe(false)
  expect(target.movement.velocity.y).toBeLessThan(0)
})

it('refreshes air hangs up to the exchange cap, then starts a fresh exchange after rest', () => {
  const { make, step } = stage()
  const target = make('target', vec(0, 40, -2), Math.PI)
  enterHang(target)
  const first = target.defense.hang!
  step({}, 2)
  enterHang(target)
  const refreshed = target.defense.hang!
  expect(refreshed.refreshes).toBe(1)
  expect(refreshed.start).toBe(first.start)
  expect(refreshed.until).toBeGreaterThan(first.until)
  expect(refreshed.until).toBeLessThanOrEqual(first.start + ticks(pilotHang.cap))
  step({}, refreshed.until - target.world.tick)
  expect(hanging(target)).toBe(false)
  enterHang(target)
  expect(target.defense.hang?.refreshes).toBe(2)
  expect(target.defense.hang?.until).toBe(target.world.tick + ticks(pilotHang.duration))
  step({}, ticks(pilotHang.cap + pilotHang.rest) - target.world.tick)
  enterHang(target)
  expect(target.defense.hang?.refreshes).toBe(0)
  expect(target.defense.hang?.start).toBe(target.world.tick)
  expect(target.defense.hang?.until).toBe(target.world.tick + ticks(pilotHang.duration))
})

it('knocks a spiked pilot down on landing, and an early dash stands it up', () => {
  const { victim, step, events } = spikeFrom(6)
  for (let index = 0; index < 60 && !knockedDown(victim); index++) step()
  expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', source: 'victim', attack: 'knockdown' }))
  expect(knockedDown(victim)).toBe(true)
  // Too early to get up: the dash is refused.
  const at = { ...victim.movement.position }
  const wish = { movement: { wish: vec(1, 0, 0) }, combat: { dashPressed: true } }
  if (victim.world.tick < victim.defense.knockdown!.getUpAt) {
    step({ victim: wish })
    expect(knockedDown(victim)).toBe(true)
  }
  step({}, Math.max(0, victim.defense.knockdown!.getUpAt - victim.world.tick))
  step({ victim: wish })
  expect(knockedDown(victim)).toBe(false)
  step({}, 6)
  expect(victim.movement.position.x).toBeGreaterThan(at.x + 1)
})

it('lets a tech before landing avoid the knockdown', () => {
  const { victim, step, events } = spikeFrom(14)
  const opens = techOpensAt(victim)
  step({}, opens - victim.world.tick - 1)
  expect(victim.movement.grounded).toBe(false)
  step({ victim: { movement: { wish: vec(1, 0, 0) }, combat: { dashPressed: true } } })
  const eventsAtOpen = events().filter(event => event.type === 'dash' || event.type === 'telegraph' && event.attack === 'tech')
  expect(victim.world.tick).toBe(opens)
  expect(eventsAtOpen.map(event => event.type)).toEqual(['telegraph', 'dash'])
  expect(spiked(victim)).toBe(false)
  step({}, 120)
  expect(victim.movement.grounded).toBe(true)
  expect(knockedDown(victim)).toBe(false)
})

it('cuts a parried attacker\'s jets and launches it with a light punish', () => {
  const { make, step } = stage()
  const attacker = make('attacker', vec())
  make('defender', vec(0, 0, -6), Math.PI)
  step({ attacker: tap })
  step({}, attacker.swordControl.swordSwing!.start - attacker.world.tick - 1)
  step({ defender: { combat: { parryPressed: true } } })
  expect(attacker.defense.staggerUntil).toBeGreaterThan(attacker.world.tick)
  step({ attacker: { movement: { boost: true, boostPressed: true } } }, 3)
  expect(attacker.movement.rocket.boosting).toBe(false)
  step({}, ticks(parryTuning.successRecovery))
  step({ defender: tap })
  step({}, ticks(swordTuning.lightWindup) + 1)
  expect(attacker.vitals.value).toBe(attacker.vitals.max - swordTuning.damage)
  expect(recovering(attacker)).toBe(true)
})

it('leaves a missed parry open, and a light on an open pilot launches', () => {
  const { make, step, events } = stage()
  make('attacker', vec())
  const defender = make('defender', vec(0, 0, -2.4), Math.PI)
  step({ defender: { combat: { parryPressed: true } } })
  step({}, ticks(parryTuning.active))
  expect(exposed(defender)).toBe(true)
  expect(events()).toContainEqual(expect.objectContaining({ type: 'telegraph', source: 'defender', attack: 'open' }))
  step({ attacker: tap })
  step({}, ticks(swordTuning.lightWindup) + 1)
  expect(defender.vitals.value).toBe(defender.vitals.max - swordTuning.damage)
  expect(recovering(defender)).toBe(true)
})

it('replays hang, spike and knockdown from snapshots', () => {
  const replay = (pilot: Pilot, step: (controls?: Record<string, Controls>, count?: number) => void, count: number) => {
    const saved = snapshotPilot(pilot)
    step({}, count)
    const expected = { position: { ...pilot.movement.position }, defense: structuredClone(pilot.defense) }
    restorePilot(pilot, saved)
    step({}, count)
    expect(pilot.movement.position).toEqual(expected.position)
    expect(pilot.defense).toEqual(expected.defense)
  }
  const hang = stage()
  const attacker = hang.make('attacker', vec(0, 30, 0))
  const target = hang.make('target', vec(0, 30, -2), Math.PI)
  hang.step({ attacker: tap })
  hang.step({}, ticks(swordTuning.lightWindup) + 1)
  expect(hanging(target)).toBe(true)
  replay(target, hang.step, 12)
  expect(attacker.defense.hang).toBeDefined()

  const { victim, step } = spikeFrom(6)
  replay(victim, step, 30)
  expect(knockedDown(victim) || victim.defense.knockdown === undefined).toBe(true)
  expect(victim.movement.grounded).toBe(true)
})

/** A hovering body that is not a Prism: the blade reactions come from its components alone. */
function drifter(world: ReturnType<typeof stage>['world'], position: Vec3) {
  const id = 'drifter'
  world.entities.create(id)
  addBody(world, id, { position }, { velocity: vec() }, { mass: 2 })
  world.entities.set(id, motionController, 'hover')
  world.entities.set(id, contactSphere, { radius: 0.8 })
  world.entities.set(id, swordResponse, {})
  world.entities.set(id, hover, { radius: 0.8, speed: 0.4, accel: 3, altitude: { min: 2, max: 4 }, ceiling: 80, wander: 30,
    shy: { radius: 1, strength: 0 }, seed: 3, goal: position, retargetAt: world.tick + 10_000 })
  const reactions = { tuning: { ...prismRules.blade, down: { duration: 3, popup: 20 } } } as BladeReactions
  world.entities.set(id, bladeReactions, reactions)
  return { id, reactions, pose: world.entities.get(id, transform)! }
}

it('holds, spikes, pins and pops a hovering body the way it does an airborne pilot', () => {
  const scene = stage()
  const attacker = scene.make('attacker', vec(0, 30, 0))
  const body = drifter(scene.world, vec(0, 30.9, -2))
  scene.step({ attacker: tap }, 1)
  scene.step({}, ticks(swordTuning.lightWindup) + 1)
  expect(bladeHold(body.reactions, scene.world.tick)).toBe('hang')
  expect(hanging(attacker)).toBe(true)
  // A heavy aimed down drives it into the floor, where it lies pinned.
  scene.step({}, ticks(pilotHang.duration + pilotHang.rest) + 4)
  attacker.movement.position = vec(body.pose.position.x, body.pose.position.y - 0.4, body.pose.position.z + 1.9)
  attacker.movement.velocity = vec()
  scene.step({ attacker: { combat: { melee: true, meleePressed: true }, aim: down } })
  scene.step({ attacker: { combat: { melee: true }, aim: down } }, ticks(swordTuning.heavyWindup) - 1)
  scene.step({ attacker: { aim: down } })
  expect(bladeHold(body.reactions, scene.world.tick)).toBe('spiked')
  scene.step({}, 120)
  expect(bladeHold(body.reactions, scene.world.tick)).toBe('down')
  expect(body.pose.position.y).toBeLessThan(2)
  const pinned = { ...body.pose.position }
  scene.step({}, 10)
  expect(body.pose.position).toEqual(pinned)
  // A heavy on the pinned body pops it back up.
  scene.make('hitter', vec(pinned.x, 0, pinned.z + 2.2))
  scene.step({ hitter: { combat: { melee: true, meleePressed: true } } })
  scene.step({ hitter: { combat: { melee: true } } }, ticks(swordTuning.heavyWindup) - 1)
  scene.step({}, 3)
  scene.step({}, 12)
  expect(bladeHold(body.reactions, scene.world.tick)).not.toBe('down')
  expect(body.pose.position.y).toBeGreaterThan(pinned.y + 0.5)
})

import { addWeapon, freshSlot } from '../combat/pilot'
import { routeGraph, type NavigationNode } from '../../content/maps/navigation'
import { findRoute } from './navigation'
import { sluiceMap } from '../../content/maps/sluice'
import { createStage, type StageBox } from '../physics/stage'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { createCombatWorld, disposeCombatWorld, spawnPilot } from '../combat/world'
import { vec } from '../movement/math'
import { botCommand, createBot } from './bot'
import type { BotDifficulty } from './ffa'

beforeAll(async () => { await RAPIER.init() })

function testWorld(width = 150, routes: readonly NavigationNode[] = []) {
  const solids: StageBox[] = [{ center: vec(0, -0.5), size: vec(width, 1, 150), tone: 'floor' }]
  return createCombatWorld({ ...sluiceMap, solids, createStage: () => createStage(solids),
    patrol: [vec(10, 0, 0)], routes: () => routes, contains: () => true })
}

it.each([0, 5])('breaks equal route costs in graph order from height %s', height => {
  // The X search encounters the left node first. The right node wins the tie
  // both on foot and when airborne with no walkable source anchor.
  const { nodes, link } = routeGraph({ goal: vec(0, -3, 30), right: vec(1), left: vec(-1) })
  link('right', 'goal')
  link('left', 'goal')
  const world = testWorld(150, nodes)
  try {
    const from = vec(0, height)
    const pilot = spawnPilot(world, from, { id: 'route-bot', seed: 1 })
    const route = findRoute(pilot, from, vec(0, 5, 30))
    expect(route.map(step => step.position)).toEqual([nodes[1].position, nodes[0].position])
  } finally { disposeCombatWorld(world) }
})

it.each<BotDifficulty>(['Easy', 'Normal', 'Hard'])('%s bots leave attack gaps even against a vulnerable opponent', difficulty => {
  const world = testWorld()
  try {
    const pilot = spawnPilot(world, vec(), { id: 'learner-bot', seed: 1 })
    const rival = Object.assign(spawnPilot(world, vec(0, 0, -3), { id: 'unfamiliar-rival', seed: 2 }), { seat: 1 })
    rival.defense.staggerUntil = 1000
    const bot = createBot(0, 10, difficulty, 'light')
    let shots = 0
    let gaps = 0
    let attacks = 0
    for (let tick = 1; tick <= 240; tick++) {
      const input = botCommand(bot, pilot, tick, [rival], [], [])
      if (tick <= bot.skill.reaction) expect(input.combat.fire).toBe(false)
      if (input.combat.fire) shots++
      if (input.combat.meleePressed || input.combat.melee) attacks++
      if (tick > 80 && tick % (bot.skill.burst + bot.skill.pause) >= bot.skill.burst) {
        expect(input.combat.fire).toBe(false)
        expect(input.combat.meleePressed).toBe(false)
        expect(input.combat.melee).toBe(false)
        gaps++
      }
    }
    expect(shots).toBeGreaterThan(0)
    expect(gaps).toBeGreaterThan(20)
    expect(attacks).toBeGreaterThan(0)
  } finally { disposeCombatWorld(world) }
})

it('does not strafe off a narrow ledge while fighting a visible opponent', () => {
  const world = testWorld(1)
  try {
    const pilot = spawnPilot(world, vec(), { id: 'ledge-bot', seed: 1 })
    pilot.movement.grounded = true
    const rival = Object.assign(spawnPilot(world, vec(0, 0, -3), { id: 'across-gap', seed: 2 }), { seat: 1 })
    const bot = createBot(0, 10, 'Hard')
    const input = botCommand(bot, pilot, 1, [rival], [], [])
    expect(bot.intent).toBe('Pursue')
    expect(input.movement.wish).toEqual(vec())
  } finally { disposeCombatWorld(world) }
})

it('moves on from a loot goal when repeated recoveries make no progress', () => {
  const world = testWorld()
  try {
    const pilot = spawnPilot(world, vec(), { id: 'stalled-bot', seed: 1 })
    pilot.movement.grounded = true
    const bot = createBot(0, 10, 'Normal')
    const loot = { id: 1, kind: 'patch', patch: 'lift', position: vec(0, 0.1, -7) } as const
    expect(botCommand(bot, pilot, 1, [], [loot], []).movement.wish.z).toBeLessThan(0)
    expect(bot.intent).toBe('Collect patch')
    for (let tick = 2; tick <= 100; tick++) botCommand(bot, pilot, tick, [], [loot], [])
    expect(bot.intent).toBe('Patrol')
    expect(botCommand(bot, pilot, 110, [], [loot], []).movement.wish.x).toBeGreaterThan(0)
  } finally { disposeCombatWorld(world) }
})

it('detours for a first gun but passes up a gun that cannot fit', () => {
  const world = testWorld()
  try {
    const pilot = spawnPilot(world, vec(), { id: 'scavenger', seed: 1 })
    pilot.movement.grounded = true
    const loot = [
      { id: 1, kind: 'patch', patch: 'lift', position: vec(0, 0.1, -12) },
      { id: 2, kind: 'weapon', weapon: 'shotgun', ammo: 4, reserve: 8, position: vec(30, 0.1, 0) },
    ] as const
    const bot = createBot(0, 10, 'Normal')
    botCommand(bot, pilot, 1, [], loot, [], { fieldLoot: true })
    expect(bot.intent).toBe('Collect weapon')
    addWeapon(pilot.weaponControl.arsenal, freshSlot('smg'))
    const loaded = createBot(0, 10, 'Normal')
    botCommand(loaded, pilot, 1, [], [{ ...loot[1], position: vec(3, 0.1, 0) }], [], { fieldLoot: true })
    expect(loaded.intent).toBe('Patrol')
  } finally { disposeCombatWorld(world) }
})

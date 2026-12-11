import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { arenaMaps, mapIds } from '../../content/maps'
import { pilotMovement } from '../../content/movement/pilot'
import { rigIds } from '../../content/rigs/pilot'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepPilot } from '../combat/world'
import { addPatches } from '../combat/patches'
import { equipRig } from '../combat/rig'
import { restorePilot, snapshotPilot } from '../combat/combat-snapshot'
import { createMatch, disposeMatch, getOperator, joinMatch } from '../match/world'
import type { ArenaInput } from '../combat/combat-input'
import { resetMovement, snapshotMovement } from './motor'
import { vec } from './math'

beforeAll(async () => { await RAPIER.init() })
const idle: ArenaInput = {
  aim: { yaw: 0, pitch: 0, ads: false, shoulder: 1 },
  movement: { facing: vec(0, 0, -1), wish: vec(), jump: false, crouch: false },
  combat: { fire: false, melee: false, meleePressed: false },
}
const climb: ArenaInput = { ...idle, aim: { ...idle.aim, pitch: 0.65 },
  movement: { ...idle.movement, wish: vec(0, 0, -1), boost: true } }

it.each(mapIds)('uses the shared flight model for practice, rigs, upgrades and replay on %s', mapId => {
  const map = arenaMaps[mapId]
  const practice = createCombatWorld(map)
  const prediction = createCombatWorld(map, { prediction: true })
  const match = createMatch(undefined, undefined, 1, 47, mapId)
  try {
    const pilot = spawnPilot(practice, map.practice.spawn, { id: 'local' })
    expect(pilot.baseline.movement).toBe(pilotMovement)
    for (let i = 0; i < 10; i++) stepPilot(pilot, idle)
    expect(pilot.movement.grounded).toBe(true)
    const ground = pilot.movement.position.y
    for (let i = 0; i < 60; i++) stepPilot(pilot, { ...climb, movement: { ...climb.movement, wish: vec() } })
    expect(pilot.movement.position.y).toBeGreaterThan(ground + 3)

    // An elevated pass catches world-height restrictions that low practice spawns miss.
    // Every rig uses the same motor while retaining its own propulsion and patch tuning.
    const sky = vec(map.practice.spawn.x, 120, map.practice.spawn.z)
    // Free fall must use current gravity on every map.
    resetMovement(pilot.movement, sky)
    for (let i = 0; i < 12; i++) stepPilot(pilot, idle)
    expect(pilot.movement.velocity.y).toBeCloseTo(-pilotMovement.gravity * 12 / 60, 9)
    expect(pilot.movement.position.y).toBeCloseTo(sky.y - pilotMovement.gravity * 78 / (60 * 60), 6)

    for (const rig of [undefined, ...rigIds]) {
      equipRig(pilot, rig)
      resetMovement(pilot.movement, sky)
      for (let i = 0; i < 60; i++) stepPilot(pilot, climb)
      expect(pilot.movement.tuning.gravity).toBe(25)
      expect(pilot.movement.position.y, rig ?? 'standard').toBeGreaterThan(122)
    }
    equipRig(pilot, undefined)
    for (const patch of ['lift', 'thrust', 'turn'] as const) addPatches(pilot, patch, 4)
    resetMovement(pilot.movement, sky)
    for (let i = 0; i < 30; i++) stepPilot(pilot, climb)
    expect(pilot.movement.tuning.rocket.acceleration).toBeGreaterThan(54)
    expect(pilot.movement.tuning.rocket.capacity).toBeGreaterThan(100)

    expect(joinMatch(match, 'local', 0)).toBe(true)
    const authoritative = getOperator(match, 'local')!
    expect(authoritative.baseline.movement).toBe(pilotMovement)
    const predicted = spawnPilot(prediction, sky, { id: 'local' })
    const state = JSON.parse(JSON.stringify(snapshotPilot(pilot)))
    restorePilot(authoritative, state)
    restorePilot(predicted, state)
    for (let i = 0; i < 30; i++) {
      stepPilot(pilot, climb)
      stepPilot(authoritative, climb)
      stepPilot(predicted, climb)
      expect(snapshotMovement(authoritative.movement)).toEqual(snapshotMovement(pilot.movement))
      expect(snapshotMovement(predicted.movement)).toEqual(snapshotMovement(pilot.movement))
    }
  } finally {
    disposeCombatWorld(practice)
    disposeCombatWorld(prediction)
    disposeMatch(match)
  }
}, 20_000)

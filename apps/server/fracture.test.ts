import { getOperator, operators } from '../../packages/shared/match/world'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { sluiceFailures } from '../../packages/content/maps/failures'
import { sluiceMap, sluiceRouteVariants } from '../../packages/content/maps/sluice'
import { stressTerrain, syncFractures } from '../../packages/shared/combat/fracture'
import { syncSalvage } from '../../packages/shared/combat/salvage'
import { createCombatWorld, disposeCombatWorld } from '../../packages/shared/combat/world'
import { groundPosition, terrainQueries, upright } from '../../packages/shared/physics/stage'
import { motorCenter, resetMovement, setMovementProfile } from '../../packages/shared/movement/motor'
import { mechMovement } from '../../packages/shared/movement/mech'
import { vec } from '../../packages/shared/movement/math'
import { createMatch, disposeMatch, joinMatch, stepMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { beginRound } from '../../packages/shared/match/round'
import { beginBoss } from '../../packages/shared/match/boss'
import { queueInput } from '../../packages/shared/match/commands'
import { encodeInput } from '../../packages/shared/match/protocol'
import { findRoute } from '../../packages/shared/match/navigation'

beforeAll(async () => { await RAPIER.init() })

const routeTopology = (arena: Pilot) => sluiceRouteVariants.indexOf(sluiceMap.routes(arena.world) as typeof sluiceRouteVariants[number])

it.each([[0, 1], [1, 0]])('replicates failures in order %i then %i, including a pilot who joins after the first fall', (first, second) => {
  const match = createMatch()
  const prediction = createCombatWorld(sluiceMap, { breakable: 'replicated' })
  const floor = (index: number, world = match.terrain) => {
    const { x, z } = sluiceFailures[index].bounds
    return groundPosition(world, vec(x, 10, z), 20)!.y
  }
  try {
    expect(joinMatch(match, 'a')).toBe(true)
    expect(joinMatch(match, 'b')).toBe(true)
    beginRound(match)
    stressTerrain(match, sluiceFailures[first].bounds, 250)
    const deadline = match.fractures![first].collapseAt
    while (match.tick < deadline - 1) stepMatch(match)
    expect(floor(first)).toBeCloseTo(8.62, 1)
    stepMatch(match)
    expect(floor(first)).toBeLessThan(1)
    expect(floor(second)).toBeCloseTo(8.62, 1)
    expect(joinMatch(match, 'reinforcement')).toBe(true)
    const late = matchSnapshots(match).get('reinforcement')!
    expect(late.fractures![first]).toEqual({ health: 0, collapseAt: deadline, fallen: true })
    syncFractures(prediction, late.fractures!)
    expect(floor(first, prediction.terrain)).toEqual(floor(first))
    expect(floor(second, prediction.terrain)).toEqual(floor(second))
    stressTerrain(prediction, sluiceFailures[second].bounds, 250)
    expect(prediction.fractures![second].health).toBe(sluiceFailures[second].health)

    stressTerrain(match, sluiceFailures[second].bounds, 250)
    while (!match.fractures![second].fallen) stepMatch(match)
    const frames = matchSnapshots(match)
    expect(frames.get('a')!.fractures).toEqual(frames.get('reinforcement')!.fractures)
    syncFractures(prediction, frames.get('a')!.fractures!)
    expect(floor(second, prediction.terrain)).toEqual(floor(second))
    beginRound(match)
    syncFractures(prediction, matchSnapshots(match).get('a')!.fractures!)
    expect(floor(first, prediction.terrain)).toBeCloseTo(8.62, 1)
    expect(floor(second, prediction.terrain)).toBeCloseTo(8.62, 1)
  } finally {
    disposeCombatWorld(prediction)
    disposeMatch(match)
  }
})

it('reopens air lanes, creates a bot ramp and frees a mech inside the wreck footprint', () => {
  const match = createMatch()
  try {
    joinMatch(match, 'a')
    joinMatch(match, 'b')
    beginRound(match)
    const pilot = getOperator(match, 'a')!
    const mech = getOperator(match, 'b')!
    const west = vec(-45, 8.62, -12)
    const east = vec(47, 8.62, -12)
    expect(findRoute(pilot, west, east).some(step => step.position.x === 0 && step.position.y === 8.5)).toBe(true)
    stressTerrain(match, sluiceFailures[0].bounds, 250)
    stressTerrain(match, sluiceFailures[1].bounds, 250)
    while (match.tick < match.fractures![0].collapseAt - 1) stepMatch(match)
    setMovementProfile(mech.movement, mechMovement)
    resetMovement(mech.movement, vec(20, -4.95, -11))
    stepMatch(match)
    const m = mech.movement
    expect(match.terrain.intersectionWithShape(motorCenter(m), upright, m.physics.standing, undefined, terrainQueries)).toBeNull()
    const route = findRoute(pilot, west, east)
    expect(route.length).toBeGreaterThan(3)
    expect(route.some(step => step.position.y < 8)).toBe(true)
    const wreckRoute = findRoute(pilot, vec(1, -5, -9), vec(21.5, -0.3, -11))
    expect(wreckRoute.some(step => step.move === 'ramp' && step.position.y === -0.3)).toBe(true)
  } finally {
    disposeMatch(match)
  }
})

it.each([0, 1])('carries a pilot and a mech on a first-failure load from leaf %i', first => {
  const match = createMatch()
  const prediction = createCombatWorld(sluiceMap, { breakable: 'replicated' })
  try {
    joinMatch(match, 'pilot')
    joinMatch(match, 'mech')
    beginRound(match)
    stressTerrain(match, sluiceFailures[first].bounds, 250)
    while (!match.salvage) stepMatch(match)
    const start = match.salvage.pose
    const actors = operators(match)
    const rider = actors[0]
    setMovementProfile(actors[1].movement, mechMovement)
    for (const [index, actor] of actors.entries()) {
      resetMovement(actor.movement, { ...start.position, y: start.position.y + 0.453, z: start.position.z + index * 0.85 })
      actor.movement.grounded = true
    }

    for (let tick = 0; tick < 112; tick++) stepMatch(match)
    const at = match.salvage.pose
    expect(at.phase).toBe('lifting')
    expect(at.position.y).toBeGreaterThan(6.5)
    for (const actor of actors) {
      expect(actor.movement.grounded).toBe(true)
      expect(actor.movement.position.y).toBeCloseTo(at.position.y + 0.445, 1)
    }
    expect(Math.abs(rider.movement.position.x - at.position.x)).toBeLessThan(0.18)
    const late = matchSnapshots(match).get('pilot')!
    syncFractures(prediction, late.fractures!)
    syncSalvage(prediction, late.tick, false)
    expect(prediction.salvage!.pose).toEqual(at)
    const lateFloor = groundPosition(prediction.terrain, vec(at.position.x, at.position.y + 1, at.position.z), 3)!
    expect(lateFloor.y).toBeCloseTo(at.position.y + 0.55, 2)

    while (match.salvage.pose.phase !== 'docked') stepMatch(match)
    expect(routeTopology(rider) & 4).toBe(4)
    expect(groundPosition(match.terrain, vec(0, 2, 12), 9)!.y).toBeCloseTo(0.12, 2)
    expect(findRoute(rider, vec(0, 0.02, 22), vec(0, 0.02, 6)).some(step => step.position.z === 12)).toBe(true)
    beginRound(match)
    expect(match.salvage).toBeUndefined()
    expect(routeTopology(rider) & 4).toBe(0)
    expect(groundPosition(match.terrain, vec(0, 2, 12), 9)!.y).toBeLessThan(-2)
  } finally {
    disposeCombatWorld(prediction)
    disposeMatch(match)
  }
})

it('leaves the bridge intact when a pouncing Titan lands on the leaf', () => {
  const match = createMatch()
  try {
    joinMatch(match, 'titan')
    joinMatch(match, 'pilot')
    match.candidate = 'titan'
    beginBoss(match)
    const titan = getOperator(match, 'titan')!
    const { x, z } = sluiceFailures[0].bounds
    resetMovement(titan.movement, vec(x, 31, z + 2))
    const press = (sequence: number, pounceHeld: boolean) => queueInput(match, titan.id, encodeInput(sequence, 0, {
      movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
      aim: { yaw: 0, pitch: -1.2, ads: false, shoulder: 1 },
      combat: { fire: false, melee: false, meleePressed: false, pounceHeld },
    }, true, titan.life.revision))
    press(1, true)
    stepMatch(match)
    press(2, false)
    let landed = false
    for (let step = 0; step < 240 && !landed; step++) {
      stepMatch(match)
      landed = match.events.some(({ event }) => event.type === 'area' && event.blast === 'cataclysm')
    }
    expect(landed).toBe(true)
    expect(match.fractures![0].collapseAt).toBeFalsy()
    expect(match.fractures![0].health).toBe(sluiceFailures[0].health)
  } finally {
    disposeMatch(match)
  }
})

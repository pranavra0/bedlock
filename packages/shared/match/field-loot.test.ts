import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { ffaRules, type FfaRules } from '../../content/match/ffa'
import { tuneEvents } from '../../content/match/events'
import { rigIds } from '../../content/rigs/pilot'
import { equipAbility } from '../combat/abilities'
import { environmentDamage } from '../combat/damage'
import { commandDrone } from '../combat/drone'
import { ticks } from '../combat/rules'
import { resetMovement } from '../movement/motor'
import { length, minus, plus, vec } from '../movement/math'
import { collectLoot, spawnPickup, supplyStates } from './loot'
import { matchSnapshots } from './snapshots'
import { beginRound } from './round'
import { createMatch, deliveries, disposeMatch, getOperator, joinMatch, leaveMatch, pickup as pickupComponent, pickups, stepMatch, type Match } from './world'

beforeAll(async () => { await RAPIER.init() })

const open: Match[] = []
afterEach(() => { for (const match of open.splice(0)) disposeMatch(match) })

/** A Paradiso round with no Prism and, unless `rules` say otherwise, no supply drops. */
function paradisoRound(seed = 24, rules: Partial<FfaRules> = {}) {
  const match = createMatch({ ...ffaRules, fieldEvents: tuneEvents({ supplyDrop: { every: 1000 }, prism: { weight: 0 } }), ...rules },
    undefined, 1, seed, 'paradiso')
  open.push(match)
  joinMatch(match, 'pilot-a')
  joinMatch(match, 'pilot-b')
  beginRound(match)
  return match
}

it('stocks trails, one of each rig at a stand that suits it, abilities and crates when the round begins', () => {
  const match = paradisoRound()
  const loot = pickups(match)
  const { rigStands } = match.map.loot!
  const guns = loot.filter(item => item.kind === 'weapon')
  expect(guns).toHaveLength(ffaRules.fieldLoot.startingWeapons)
  for (const id of ['pilot-a', 'pilot-b']) {
    const start = getOperator(match, id)!.movement.position
    expect(guns.some(gun => length(minus(gun.position, start)) < 38)).toBe(true)
  }
  const rigs = loot.filter(item => item.kind === 'rig')
  expect(rigs.map(item => item.kind === 'rig' && item.rig).sort()).toEqual([...rigIds].sort())
  for (const item of rigs) {
    expect(rigStands.some(stand => item.kind === 'rig' && stand.rigs.includes(item.rig)
      && Math.hypot(stand.position.x - item.position.x, stand.position.z - item.position.z) < 0.01)).toBe(true)
  }
  expect(loot.flatMap(item => item.kind === 'ability' ? [item.ability] : []).sort())
    .toEqual(['boombox', 'dodgeball', 'firebird', 'frostbite', 'magnet', 'meteor', 'twister', 'wheel'])
  expect(loot).toContainEqual(expect.objectContaining({ kind: 'ability', ability: 'wheel', charges: 2 }))
  const patches = loot.filter(item => item.kind === 'patch')
  expect(patches.length).toBeLessThan(145)
  expect(patches.some(item => item.kind === 'patch' && item.down)).toBe(false)
  const { crates } = ffaRules.fieldLoot
  expect(supplyStates(match).filter(supply => supply.crate)).toHaveLength(Math.round(crates.base + crates.perPilot * 2))
})

it('heals an injured pilot at a pack and restocks that same site after a detour', () => {
  const match = paradisoRound()
  const pilot = getOperator(match, 'pilot-a')!
  const healing = match.map.loot!.healing!
  const packs = pickups(match).filter(item => item.kind === 'health')
  expect(packs).toHaveLength(healing.sites.length)
  const pack = packs[0]
  pilot.vitals.value = 100
  resetMovement(pilot.movement, pack.position)
  stepMatch(match)
  expect(pilot.vitals.value).toBe(100 + healing.amount)
  expect(pilot.vitals.max).toBe(185)

  resetMovement(pilot.movement, match.map.seats[pilot.seat].spawn)
  for (let index = 0; index < 6; index++) stepMatch(match)
  match.tick = ticks(healing.restock) - 1
  stepMatch(match)
  expect(pickups(match).filter(item => item.kind === 'health')).toHaveLength(packs.length - 1)
  for (let index = 0; index < 12; index++) stepMatch(match)
  expect(pickups(match)).toContainEqual(expect.objectContaining({ kind: 'health', position: pack.position }))
})

it('draws eligible pickups through normal loot flight and catches them at the pilot', () => {
  const match = paradisoRound()
  const pilot = getOperator(match, 'pilot-a')!
  const opening = pickups(match).find(item => item.kind === 'ability' && item.ability === 'dodgeball')!
  match.entities.destroy('pickup-' + opening.id)
  resetMovement(pilot.movement, opening.position)
  equipAbility(pilot.abilities, 'magnet')
  const point = plus(opening.position, vec(4, 0, 0))
  const patch = spawnPickup(match, point, { kind: 'patch', patch: 'drone' })
  const armor = spawnPickup(match, plus(point, vec(0, 0, 2)), { kind: 'armor', amount: 10 })
  const down = spawnPickup(match, plus(point, vec(0, 0, 3)), { kind: 'patch', patch: 'drone', down: true })
  pilot.armor.value = 0
  commandDrone(pilot, true)
  stepMatch(match)
  const moving = pickups(match).find(item => item.id === patch)!
  expect(moving.velocity?.x).toBeLessThan(0)
  expect(moving.position.x).toBeGreaterThan(point.x - 0.5)
  expect(pickups(match).find(item => item.id === down)?.velocity).toBeUndefined()

  for (let i = 0; i < ticks(1); i++) stepMatch(match)
  expect(pickups(match).some(item => item.id === patch || item.id === armor)).toBe(false)
  expect(pilot.armor.value).toBeGreaterThanOrEqual(10)
  expect(match.events).toContainEqual(expect.objectContaining({
    owner: pilot.id, event: expect.objectContaining({ type: 'ability', ability: 'magnet', cue: 'collect' }),
  }))
})

it('keeps supply planes coming on a stocked map after abandoned pods fill the capsule limit', () => {
  const match = paradisoRound(24, { supplyLifetime: 2, supplyDescent: 0.1, supplyLimit: 1,
    fieldEvents: tuneEvents({ supplyDrop: { every: 1 }, prism: { weight: 0 } }) })
  const released = new Set<string>()
  for (let index = 0; index < ticks(8); index++) {
    stepMatch(match)
    for (const delivery of deliveries(match)) if (delivery.released) released.add(delivery.id)
    expect(supplyStates(match).filter(supply => !supply.crate).length).toBeLessThanOrEqual(1)
  }
  expect(released.size).toBeGreaterThanOrEqual(3)
  expect(supplyStates(match).some(supply => supply.id === [...released][0])).toBe(false)
  expect(supplyStates(match).some(supply => supply.crate)).toBe(true)
})

it('restocks a trail patch some time after it leaves its spot', () => {
  const match = paradisoRound()
  const spot = match.field!.trails.find(trail => trail[0].pickup !== undefined)![0]
  match.entities.destroy('pickup-' + spot.pickup)
  const taken = match.tick
  for (let index = 0; index < 8; index++) stepMatch(match)
  expect(spot.pickup).toBeUndefined()
  const [early, late] = ffaRules.fieldLoot.trailRestock
  expect(spot.restockAt - taken).toBeGreaterThanOrEqual(ticks(early))
  expect(spot.restockAt - taken).toBeLessThanOrEqual(ticks(late) + 8)
  match.tick = spot.restockAt + 1
  for (let index = 0; index < 8; index++) stepMatch(match)
  expect(spot.pickup).toBeDefined()
  expect(pickups(match).some(item => item.id === spot.pickup && length(minus(item.position, spot.at!)) < 0.01)).toBe(true)
})

it('bursts a crate a pilot flies through fast and sprays its loot on along the line, but not one it walks into', () => {
  const match = paradisoRound()
  const crate = supplyStates(match).find(supply => supply.crate === 'small')!
  const pilot = getOperator(match, 'pilot-a')!
  const through = () => {
    resetMovement(pilot.movement, vec(crate.position.x, crate.position.y + 0.1, crate.position.z))
    pilot.movement.velocity = speed
  }
  let speed = vec(5)
  through()
  stepMatch(match)
  expect(supplyStates(match).some(supply => supply.id === crate.id)).toBe(true)

  const before = new Set(pickups(match).map(item => item.id))
  speed = vec(24)
  through()
  stepMatch(match)
  expect(supplyStates(match).some(supply => supply.id === crate.id)).toBe(false)
  expect(pilot.progress.stats.destruction).toBe(1)
  // Nobody, the smasher included, sweeps the burst up before it has flown out along the line.
  const sprayed = match.entities.values(pickupComponent).filter(item => !before.has(item.id))
  expect(sprayed.length).toBeGreaterThanOrEqual(ffaRules.fieldLoot.crates.patches[0])
  expect(sprayed.reduce((sum, item) => sum + item.velocity!.x, 0)).toBeGreaterThan(0)
})

it('assembles one Seraph from three distant relics and announces the pilot to everyone', () => {
  expect(pickups(paradisoRound()).some(item => item.kind === 'relic')).toBe(false)
  const match = paradisoRound(1)
  const pilot = getOperator(match, 'pilot-a')!
  const pieces = pickups(match).filter(item => item.kind === 'relic')
  expect(pieces.map(item => item.relic).sort()).toEqual(['Crown', 'Heart', 'Wings'])
  for (const [i, piece] of pieces.entries()) {
    for (const prior of pieces.slice(0, i)) expect(length(minus(prior.position, piece.position))).toBeGreaterThanOrEqual(55)
    pilot.movement.position = piece.position
    collectLoot(match)
    if (i < 2) expect(pilot.rig.relics).toHaveLength(i + 1)
  }
  expect(pilot.rig.id).toBe('seraph')
  expect(pilot.rig.relics).toBeUndefined()
  const snapshots = matchSnapshots(match)
  expect(snapshots.size).toBe(2)
  for (const snapshot of snapshots.values()) {
    expect(snapshot.progression.filter(event => event.type === 'legendary')).toEqual([
      { type: 'legendary', owner: pilot.id, position: pieces[2].position },
    ])
  }
  spawnPickup(match, pilot.movement.position, { kind: 'rig', rig: 'kite' })
  collectLoot(match)
  expect(pilot.rig.id).toBe('seraph')
  environmentDamage(pilot, 'fall', 10000)
  expect(pilot.rig.id).toBeUndefined()
  expect(pickups(match).some(item => item.kind === 'relic' || item.kind === 'rig' && item.rig === 'seraph')).toBe(false)
})

it('returns a departing carrier’s relic to the scramble', () => {
  const match = paradisoRound(1)
  joinMatch(match, 'pilot-c')
  const pilot = getOperator(match, 'pilot-a')!
  pilot.movement.position = pickups(match).find(item => item.kind === 'relic')!.position
  collectLoot(match)
  expect(pilot.rig.relics).toHaveLength(1)
  leaveMatch(match, pilot.id)
  expect(pickups(match).filter(item => item.kind === 'relic')).toHaveLength(3)
})

it('names the stolen relic and both pilots only after the rival collects it', () => {
  const match = paradisoRound(1)
  const carrier = getOperator(match, 'pilot-a')!
  const rival = getOperator(match, 'pilot-b')!
  const crown = pickups(match).find(item => item.kind === 'relic' && item.relic === 'Crown')!
  carrier.movement.position = crown.position
  collectLoot(match)
  expect(carrier.rig.relics).toEqual(['Crown'])
  environmentDamage(carrier, 'fall', 10000)
  expect(match.feed).toHaveLength(1)
  rival.movement.position = pickups(match).find(item => item.kind === 'relic' && item.relic === 'Crown')!.position
  collectLoot(match)
  expect(rival.rig.relics).toEqual(['Crown'])
  for (const view of matchSnapshots(match).values()) {
    expect(view.feed?.at(-1)).toMatchObject({ kind: 'theft', actor: rival.id, target: carrier.id, relic: 'Crown' })
  }
})

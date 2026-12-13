import { groundPosition } from '../../packages/shared/physics/stage'
import { colosseum } from '../../packages/content/maps/courses/colosseum'
import { emoteCooldown, relayEmote, type EmoteSession } from '../../packages/shared/match/emote'
import { impulseBody } from '../../packages/shared/combat/spatial'
import { getOperator, pickups } from '../../packages/shared/match/world'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { impulseMovement, resetMovement } from '../../packages/shared/movement/motor'
import { aimPose } from '../../packages/shared/combat/aim'
import { isDead, ticks } from '../../packages/shared/combat/rules'
import { advanceFlights, deflectFlight, launchFlight } from '../../packages/shared/combat/projectiles'
import { pilotWeapons, swordTuning } from '../../packages/content/weapons/pilot'
import { disposeMatch, joinMatch, leaveMatch, startSolo, stepMatch, createMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { scatter, spawnPickup, supplyStates, type SpillVerb } from '../../packages/shared/match/loot'
import { setPracticeLoadout } from '../../packages/shared/combat/practice'
import { droneOf } from '../../packages/shared/combat/drone'
import { applyDamage, environmentDamage } from '../../packages/shared/combat/damage'
import { restorePilot, snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { ffaRules, type FfaRules } from '../../packages/content/match/ffa'
import { salvage, sumo } from '../../packages/content/match/finals'
import { tuneEvents } from '../../packages/content/match/events'
import { minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { decodeInput, encodeInput, MAX_REWIND_TICKS } from '../../packages/shared/match/protocol'
import { downFloor, headline, patchCap, patchCosts, patchHeadlines, patchEffects, patchSpill, patchTotal, type Patch } from '../../packages/content/patches/pilot'
import { equipRig } from '../../packages/shared/combat/rig'
import { addPatches, setPatchCounts } from '../../packages/shared/combat/patches'
import { applyRoleProfile } from '../../packages/shared/combat/combatant'
import { pilotMovement } from '../../packages/shared/movement/pilot'

function testMatch(...options: Parameters<typeof createMatch>) {
  const session = createMatch(...options)
  let sequence = 0
  return Object.assign(session, {
    arena(id: string) { return getOperator(session, id)! },
    advance(ticks: number) { for (let index = 0; index < ticks; index++) stepMatch(session) },
    self(id = 'a') { return matchSnapshots(session).get(id)! },

    act(id: string, combat: Partial<ArenaInput['combat']> = {}, direction?: Vec3, viewTick = 0) {
      const arena = this.arena(id)
      const aim = direction ? { yaw: Math.atan2(-direction.x, -direction.z), pitch: Math.asin(direction.y) - arena.look.recoil,
        ads: true, shoulder: 1 } : arena.look.aim
      return queueInput(session, id, encodeInput(++sequence, viewTick, {
        aim,
        movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
        combat: { fire: false, melee: false, meleePressed: false, ...combat },
      }, true, arena.life.revision))
    },

    execute(killer: string, victim: string) {
      const attacker = this.arena(killer)
      const target = this.arena(victim)
      resetMovement(attacker.movement, vec(1, 0.018, 13))
      resetMovement(target.movement, vec(1, 0.018, 11.5))
      target.vitals.value = 1
      target.life.spawnProtectedUntil = 0
      this.act(killer, { meleePressed: true }, vec(0, 0, -1))
      this.advance(1 + ticks(swordTuning.lightWindup))
      expect(isDead(target.vitals)).toBe(true)
    }
  })
}

type TestMatch = ReturnType<typeof testMatch>

const sessions: TestMatch[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const session of sessions.splice(0)) disposeMatch(session) })

function match(rules: Partial<FfaRules> = {}, ids = ['a', 'b'], onPatchSpill?: (verb: SpillVerb) => void) {
  const session = testMatch({ ...ffaRules, countdown: 0, finalIntro: 0, finalWeights: { sumo: 1, drop: 0, gates: 0, salvage: 0, lastStand: 0 }, ...rules }, undefined, 1, 47, 'sluice', onPatchSpill)
  sessions.push(session)
  for (const id of ids) joinMatch(session, id)
  for (const id of ids) setReady(session, id, true)
  stepMatch(session)
  return session
}

it('relays grounded emotes with the sender’s revision and rate limits starts and cancels', () => {
  const session = match()
  const pilot = session.arena('a')
  const states = new Map<string, EmoteSession>()
  pilot.movement.grounded = true
  const before = snapshotPilot(pilot)

  expect(relayEmote(session, states, 'missing', 'peace')).toBeUndefined()
  expect(relayEmote(session, states, 'a', { id: 'b', emote: 'peace' })).toBeUndefined()
  expect(relayEmote(session, states, 'a', 'peace')).toEqual({ id: 'a', revision: pilot.life.revision, emote: 'peace' })
  expect(relayEmote(session, states, 'a', 'salute')).toBeUndefined()
  expect(relayEmote(session, states, 'a', 'stop')).toMatchObject({ id: 'a', emote: 'stop' })
  expect(relayEmote(session, states, 'a', 'stop')).toBeUndefined()
  expect(snapshotPilot(pilot)).toEqual(before)

  session.advance(emoteCooldown)
  pilot.movement.grounded = false
  expect(relayEmote(session, states, 'a', 'beckon')).toBeUndefined()
  pilot.movement.grounded = true
  pilot.movement.velocity = vec(2, 0, 0)
  expect(relayEmote(session, states, 'a', 'beckon')).toBeUndefined()
  pilot.movement.velocity = vec()
  expect(relayEmote(session, states, 'a', 'beckon')).toMatchObject({ id: 'a', emote: 'beckon' })
})

function openSupply(session: TestMatch) {
  session.advance(16)
  const supply = session.self().ffa.supplies[0]
  expect(supply).toBeDefined()
  const attacker = session.arena('a')
  const ground = minus(supply.position, vec(0, supply.height))
  resetMovement(attacker.movement, plus(ground, vec(0, 0.018, 3)))
  const victim = session.arena('b')
  resetMovement(victim.movement, vec(40, 0.018, 40))
  for (let index = 0; index < 76 && supplyStates(session).some(item => item.id === supply.id); index++) {
    const { origin } = aimPose(attacker.look.aimRig, attacker.movement, attacker.movement.position, attacker.look.aim, attacker.look.recoil)
    session.act('a', { fire: true }, unit(minus(plus(ground, vec(0, 0.65)), origin)))
    stepMatch(session)
  }
  return session.self()
}

it('shows the inbound ship before registering its capsule and releases at the same position for every pilot', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1 } }), supplyLimit: 1 })
  session.advance(30)
  const inbound = session.self().ffa.deliveries[0]
  expect(inbound).toMatchObject({ time: -0.5, released: false })
  expect(session.self().ffa.supplies).toHaveLength(0)
  session.advance(30)
  const views = matchSnapshots(session)
  const release = views.get('a')!.ffa
  expect(release.deliveries).toEqual([{ ...inbound, time: 0, released: true }])
  expect(release.supplies).toMatchObject([{ id: inbound.id, position: inbound.release }])
  expect(release.supplies[0].height).toBeCloseTo(ffaRules.supplyHeight, 9)
  expect(views.get('b')!.ffa).toEqual(release)
  session.advance(289)
  expect(session.self().ffa.deliveries).toHaveLength(0)
  expect(session.self().ffa.supplies).toMatchObject([{ id: inbound.id, height: 0 }])
})

it('keeps the cargo aboard if a pilot enters the release point during approach', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1 } }), supplyLimit: 1 })
  session.advance(59)
  const inbound = session.self().ffa.deliveries[0]
  resetMovement(session.arena('a').movement, inbound.release)
  stepMatch(session)
  const state = session.self().ffa
  expect(state.supplies).toHaveLength(0)
  expect(state.deliveries).toEqual([{ ...inbound, time: 0 }])
})

it('breaks a descending capsule and spills its patches and rolled drops once', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 0.15 } }), supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
    supplyPatchesMin: 4, supplyPatchesMax: 4, supplyDownChance: 0 })
  const before = pickups(session).map(loot => loot.id)
  const opened = openSupply(session)
  expect(opened.progression.filter(event => event.type === 'supplyBreak')).toHaveLength(1)
  expect(opened.ffa.deliveries[0]).toMatchObject({ id: expect.stringMatching(/^capsule-/), released: true })
  const spilled = pickups(session).filter(loot => !before.includes(loot.id))
  const a = session.arena('a')
  // The attacker may already stand on part of the spill.
  expect(spilled.filter(loot => loot.kind === 'patch').length + patchTotal(a.patches)).toBe(4)
  const location = spilled.find(loot => loot.kind === 'patch')!.position
  resetMovement(a.movement, location)
  resetMovement(session.arena('b').movement, location)
  session.advance(2)
  const state = session.self()
  for (const entry of state.ffa.ranking) {
    expect(patchTotal(state.operators.find(row => row.id === entry.id)!.patches)).toBe(entry.patches)
  }
  expect(state.ffa.ranking.reduce((total, entry) => total + entry.patches, 0)).toBeGreaterThan(0)
})

it('applies each patch up to its rig cap, lets down-patches go below zero, and spills a share on death', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }), respawn: 0.1 })
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  stepMatch(session)
  const lay = (patch: Patch, count = 1, down = false) => {
    for (let index = 0; index < count; index++) {
      scatter(session, a, a.movement.position, down ? { kind: 'patch', patch, down } : { kind: 'patch', patch }, { reach: 0.7 })
    }
  }
  lay('thrust', 3)
  lay('turn', 2)
  lay('weight')
  stepMatch(session)
  expect(a.patches).toMatchObject({ lift: 0, thrust: 3, turn: 2, edge: 0, weight: 1 })
  const { weight } = patchEffects
  const base = pilotMovement.rocket
  expect(a.movement.tuning.mass).toBeCloseTo(1 + weight.mass, 9)
  expect(a.movement.tuning.rocket.acceleration).toBeCloseTo(base.acceleration * (1 + 3 * patchHeadlines.thrust.acceleration) * (1 - weight.drag), 9)
  expect(a.movement.tuning.rocket.maxSpeed).toBeCloseTo(base.maxSpeed * headline('thrust', 3), 9)
  expect(a.movement.tuning.rocket.airTurnRate).toBeCloseTo(base.airTurnRate * headline('turn', 2) * (1 - weight.stiffness), 9)
  // Weight's cost is fuel.
  expect(a.movement.tuning.rocket.consumption).toBeCloseTo(base.consumption * (1 + patchCosts.weight.fuel), 9)
  expect(a.vitals.max).toBe(ffaRules.baseHealth)
  expect(session.self().operators.find(row => row.id === 'a')?.patches).toEqual(a.patches)

  addPatches(a, 'thrust', 99)
  expect(a.patches.thrust).toBe(patchCap(undefined, 'thrust'))
  lay('thrust')
  const loose = pickups(session).filter(loot => loot.kind === 'patch').length
  stepMatch(session)
  expect(a.patches.thrust).toBe(patchCap(undefined, 'thrust'))
  expect(pickups(session).filter(loot => loot.kind === 'patch')).toHaveLength(loose)
  for (const loot of pickups(session)) session.entities.destroy('pickup-' + loot.id)

  // Down-patches stop at the floor and stay on the ground past it.
  lay('edge', downFloor + 1, true)
  stepMatch(session)
  expect(a.patches.edge).toBe(-downFloor)
  expect(pickups(session).filter(loot => loot.kind === 'patch' && loot.down)).toHaveLength(1)
  for (const loot of pickups(session)) session.entities.destroy('pickup-' + loot.id)

  setPatchCounts(a, { thrust: 4, turn: 2, weight: 1, edge: -1 })
  applyRoleProfile(a)
  const before = session.nextId
  resetMovement(a.movement, vec(10, 0.018, 28))
  environmentDamage(a, 'fall', 500)
  // `deathShare` of the seven carried spill, rounded up, and the death clears the down-patch.
  const spillCount = Math.ceil(7 * patchSpill.deathShare)
  expect(patchTotal(a.patches)).toBe(7 - spillCount)
  expect(a.patches.edge).toBe(0)
  const spilled = pickups(session).filter(loot => loot.id > before && loot.kind === 'patch')
  expect(spilled).toHaveLength(spillCount)
  expect(spilled.every(loot => loot.heldFrom === 'a' && loot.velocity)).toBe(true)
  expect(session.self().progression.filter(event => event.type === 'spill')).toHaveLength(spillCount)
  session.advance(ticks(0.1) + 2)
  expect(isDead(a.vitals)).toBe(false)
  expect(a.vitals).toMatchObject({ max: ffaRules.baseHealth, value: ffaRules.baseHealth })
  expect(a.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol'])
  expect(a.abilities.equipped).toBeUndefined()
  expect(droneOf(a)).toMatchObject({ phase: 'docked' })
})

it('spills a patch for every stretch of hostile damage, and none for self damage', () => {
  const spills: SpillVerb[] = []
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) }, undefined, verb => spills.push(verb))
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  setPatchCounts(a, { thrust: 3 })
  applyRoleProfile(a)
  a.life.spawnProtectedUntil = 0
  const hit = (source: string, amount: number) => applyDamage(session, { source, target: 'a', amount, delivery: 'weapon' })
  hit('b', patchSpill.damage - 5)
  expect(a.patches.thrust).toBe(3)
  hit('a', 40)
  expect(a.patches.thrust).toBe(3)
  hit('b', 5)
  expect(a.patches.thrust).toBe(2)
  // A heavy is left to its launch.
  applyDamage(session, { source: 'b', target: 'a', amount: patchSpill.damage - 5, delivery: 'melee', heavy: true })
  expect(a.patches.thrust).toBe(2)
  const spilled = pickups(session).filter(loot => loot.kind === 'patch')
  expect(spilled).toMatchObject([{ kind: 'patch', patch: 'thrust', heldFrom: 'a' }])
  expect(spills).toEqual(['damage'])
  // It pops out and lands. The victim can't pick its own spill straight back up; the attacker can.
  session.advance(ticks(2))
  const landed = pickups(session).find(loot => loot.id === spilled[0].id)!
  expect(landed.velocity).toBeUndefined()
  expect(a.patches.thrust).toBe(2)
  resetMovement(session.arena('b').movement, landed.position)
  session.advance(2)
  expect(session.arena('b').patches.thrust).toBe(1)
})

it('knocks patches out along a launch, where a chaser catches them in the air', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const a = session.arena('a')
  const b = session.arena('b')
  resetMovement(a.movement, vec(4, 6, 38))
  resetMovement(b.movement, vec(40, 0.018, 40))
  setPatchCounts(a, { edge: 3 })
  applyRoleProfile(a)
  const direction = unit(vec(1, 0.3, 0))
  session.policy.knocked!('b', 'a', 'launch', direction)
  expect(a.patches.edge).toBe(3 - patchSpill.launch.count)
  const knocked = pickups(session).filter(loot => loot.kind === 'patch')
  expect(knocked).toHaveLength(patchSpill.launch.count)
  for (const loot of knocked) expect(unit(loot.velocity!).x).toBeGreaterThan(0.6)
  session.advance(6)
  const flying = pickups(session).find(loot => loot.id === knocked[0].id)!
  expect(flying.velocity).toBeDefined()
  expect(flying.position.x).toBeGreaterThan(5)
  // The chaser flies through it and takes it out of the air.
  resetMovement(b.movement, minus(flying.position, vec(0, 0.85)))
  session.advance(1)
  expect(b.patches.edge).toBeGreaterThan(0)
})

it('drives patches down under a spiked pilot', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 8, 38))
  setPatchCounts(a, { weight: 5 })
  applyRoleProfile(a)
  session.policy.knocked!('b', 'a', 'spike', unit(vec(0.2, -1, 0)))
  expect(a.patches.weight).toBe(5 - patchSpill.spike.count)
  session.advance(ticks(1.5))
  const landed = pickups(session).filter(loot => loot.kind === 'patch')
  expect(landed).toHaveLength(patchSpill.spike.count)
  for (const loot of landed) {
    expect(loot.velocity).toBeUndefined()
    expect(Math.hypot(loot.position.x - 4, loot.position.z - 38)).toBeLessThan(4)
  }
})

it('steals a patch on a parry, and throws it at a parrier at its cap', () => {
  const spills: SpillVerb[] = []
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) }, undefined, verb => spills.push(verb))
  const a = session.arena('a')
  const b = session.arena('b')
  setPatchCounts(a, { turn: 2 })
  applyRoleProfile(a)
  session.policy.parried!('b', 'a')
  expect(a.patches.turn).toBe(1)
  expect(b.patches.turn).toBe(1)
  const views = matchSnapshots(session)
  for (const view of views.values()) expect(view.feed).toMatchObject([{ kind: 'theft', actor: 'b', target: 'a', item: 'turn' }])
  expect(views.get('b')!.progression).toContainEqual(expect.objectContaining({ type: 'steal', patch: 'turn' }))
  expect(views.get('a')!.progression).toContainEqual(expect.objectContaining({ type: 'spill', patch: 'turn' }))
  addPatches(b, 'turn', 99)
  session.policy.parried!('b', 'a')
  expect(a.patches.turn).toBe(0)
  const patchLoot = () => pickups(session).filter(loot => loot.kind === 'patch')
  expect(patchLoot()).toMatchObject([{ kind: 'patch', patch: 'turn', heldFrom: 'a' }])
  // Nothing left to steal.
  session.policy.parried!('b', 'a')
  expect(patchLoot()).toHaveLength(1)
  expect(session.self().feed).toHaveLength(1)
  expect(spills).toEqual(['parry', 'parry'])
})

it('leaks faster from a loaded pilot, and knocks more out of one', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  setPatchCounts(a, { thrust: 5, turn: 5, edge: 6 })
  applyRoleProfile(a)
  a.life.spawnProtectedUntil = 0
  // Sixteen carried: half the usual damage pops one.
  const threshold = patchSpill.damage * patchSpill.leak.carried / 16
  applyDamage(session, { source: 'b', target: 'a', amount: threshold - 1, delivery: 'weapon' })
  expect(patchTotal(a.patches)).toBe(16)
  applyDamage(session, { source: 'b', target: 'a', amount: 1, delivery: 'weapon' })
  expect(patchTotal(a.patches)).toBe(15)
  // Fifteen carried: one more than a plain launch.
  session.policy.knocked!('b', 'a', 'launch', unit(vec(1, 0.3, 0)))
  expect(patchTotal(a.patches)).toBe(15 - patchSpill.launch.count - 1)
})

it('bats a loose patch with the blade, and only the batter can take it at first', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const a = session.arena('a')
  const b = session.arena('b')
  resetMovement(a.movement, vec(4, 0.018, 38))
  resetMovement(b.movement, vec(40, 0.018, 40))
  scatter(session, a, a.movement.position, { kind: 'patch', patch: 'edge' }, { reach: 0.7 })
  const loose = pickups(session).find(loot => loot.kind === 'patch')!
  loose.position = vec(4, a.movement.position.y, 35.6)
  session.act('a', { meleePressed: true }, vec(0, 0, -1))
  session.advance(1 + ticks(swordTuning.lightWindup))
  expect(loose.velocity!.z).toBeLessThan(-10)
  expect(loose).toMatchObject({ battedBy: 'a', heldFrom: undefined })
  // Flying into a rival, it stays out of the rival's hands through the hold.
  resetMovement(b.movement, minus(loose.position, vec(0, 0.85)))
  session.advance(1)
  expect(b.patches.edge).toBe(0)
  session.advance(ticks(patchSpill.bat.hold))
  const caught = pickups(session).find(loot => loot.id === loose.id)
  if (caught) {
    resetMovement(b.movement, minus(caught.position, vec(0, caught.velocity ? 0.85 : 0)))
    session.advance(1)
  }
  expect(b.patches.edge).toBe(1)
})

it('redirects nearby loose patches on a parry and awards them on a catch', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const b = session.arena('b')
  resetMovement(b.movement, vec(4, 0.018, 38))
  resetMovement(session.arena('a').movement, vec(40, 0.018, 40))
  const at = vec(4, b.movement.position.y, 35)
  const patchId = spawnPickup(session, at, { kind: 'patch', patch: 'lift' })
  const downId = spawnPickup(session, at, { kind: 'patch', patch: 'lift', down: true })
  session.policy.parried!('b', 'a')
  expect(b.patches.lift).toBe(0)
  expect(pickups(session).find(loot => loot.id === patchId)?.velocity?.z).toBeGreaterThan(10)
  expect(pickups(session).find(loot => loot.id === downId)?.velocity).toBeUndefined()
  session.advance(ticks(0.22))
  expect(b.patches.lift).toBe(1)
  expect(pickups(session).some(loot => loot.id === patchId)).toBe(false)
})

it('collects an All patch as one of every kind, stopping at the rig caps', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const b = session.arena('b')
  resetMovement(b.movement, vec(4, 0.018, 38))
  resetMovement(session.arena('a').movement, vec(40, 0.018, 40))
  setPatchCounts(b, { weight: patchCap(b.rig.id, 'weight') })
  applyRoleProfile(b)
  const id = spawnPickup(session, b.movement.position, { kind: 'allPatch' })
  session.advance(1)
  expect(pickups(session).some(loot => loot.id === id)).toBe(false)
  expect(b.patches).toMatchObject({ lift: 1, thrust: 1, turn: 1, edge: 1, stride: 1, drone: 1,
    weight: patchCap(b.rig.id, 'weight') })
})

it('catches an airborne patch crossing the pilot between tick endpoints', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const b = session.arena('b')
  resetMovement(b.movement, vec(4, 6, 38))
  const id = spawnPickup(session, vec(4, 6.85, 36), { kind: 'patch', patch: 'turn' }, undefined, vec(0, 0, 245))
  stepMatch(session)
  expect(b.patches.turn).toBe(1)
  expect(pickups(session).some(loot => loot.id === id)).toBe(false)
})

it('pops out the patches over a new rig\'s caps', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  equipRig(a, 'comet')
  setPatchCounts(a, { thrust: patchCap('comet', 'thrust'), weight: 2 })
  applyRoleProfile(a)
  scatter(session, a, a.movement.position, { kind: 'rig', rig: 'kite' }, { reach: 0.7 })
  stepMatch(session)
  expect(a.rig.id).toBe('kite')
  expect(a.patches).toMatchObject({ thrust: patchCap('kite', 'thrust'), weight: 2 })
  const shed = pickups(session).filter(loot => loot.kind === 'patch')
  expect(shed).toHaveLength(patchCap('comet', 'thrust') - patchCap('kite', 'thrust'))
  expect(shed.every(loot => loot.kind === 'patch' && loot.patch === 'thrust' && loot.heldFrom === 'a')).toBe(true)
})

it('counts kill streaks, posts a bounty, and a bounty death spills more patches', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }), respawn: 0.05 })
  const a = session.arena('a')
  const b = session.arena('b')
  for (let kill = 1; kill <= 3; kill++) {
    session.execute('a', 'b')
    const announced = session.self('b').progression.some(event => event.type === 'bounty')
    expect(announced).toBe(kill === ffaRules.bountyThreshold)
    for (let tick = 0; tick < 600 && isDead(b.vitals); tick++) stepMatch(session)
    expect(isDead(b.vitals)).toBe(false)
    // Let the blade recover before the next execution.
    session.advance(ticks(1))
  }
  expect(a.progress.streak).toBe(3)
  expect(b.progress.streak).toBe(0)
  expect(session.self().ffa.ranking.find(row => row.id === 'a')).toMatchObject({ streak: 3, bounty: true })

  setPatchCounts(a, { edge: 4 })
  applyRoleProfile(a)
  expect(session.self().feed?.at(-1)).toMatchObject({ actor: 'a', wanted: true })
  const before = patchTotal(b.patches)
  a.life.spawnProtectedUntil = 0
  a.vitals.value = 1
  applyDamage(session, { source: 'b', target: 'a', delivery: 'melee', amount: 1 })
  expect(session.self().feed?.at(-1)).toMatchObject({ actor: 'b', target: 'a', revenge: true, claimed: true, bonus: 3 })
  expect(patchTotal(b.patches)).toBe(before + 3)
  expect(b.progress.stats.revengeOn).toBeUndefined()
  expect(patchTotal(a.patches)).toBe(4 - Math.ceil(4 * patchSpill.bountyShare))
  expect(a.progress.streak).toBe(0)
})

it('acknowledges only simulated commands and replays the same pilot snapshots client-side', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const arena = session.arena('a')
  const baseline = session.self()
  const local = spawnPilot(createCombatWorld(sluiceSolids), arena.movement.position)
  restorePilot(local, baseline.self)
  const control: ArenaInput = {
    aim: arena.look.aim,
    movement: { wish: vec(0, 0, -1), facing: vec(0, 0, -1), jump: true, boost: true, crouch: false },
    combat: { fire: false, melee: false, meleePressed: false },
  }
  const first = encodeInput(1, 0, control, true, arena.life.revision)
  try {
    expect(queueInput(session, 'a', { ...first, moveX: Infinity })).toBe(false)
    expect(queueInput(session, 'a', { ...first, position: vec(999, 999, 999), ammo: -1 })).toBe(true)
    expect(queueInput(session, 'a', first)).toBe(false)
    expect(session.self().ack).toBe(0)
    stepMatch(session)
    stepPilot(local, decodeInput(first))
    for (let sequence = 2; sequence <= 26; sequence++) {
      const command = encodeInput(sequence, 0, { ...control,
        movement: { ...control.movement, jump: false, boost: sequence < 19 } }, true, arena.life.revision)
      expect(queueInput(session, 'a', command)).toBe(true)
      stepMatch(session)
      stepPilot(local, decodeInput(command))
    }
    const confirmed = session.self()
    expect(confirmed.ack).toBe(26)
    expect(confirmed.self).toEqual(snapshotPilot(local))
    expect(confirmed.self.movement.rocket.fuel).toBeLessThan(100)
  } finally { disposeCombatWorld(local.world) }
})

it('rewinds recent target poses and rejects shots into a previous life', () => {
  function shot(useRewind: boolean, age: number, respawn = false) {
    const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }), respawn: 0.02 })
    const a = session.arena('a')
    const b = session.arena('b')
    resetMovement(a.movement, vec(0, 0.018, 30))
    resetMovement(b.movement, vec(0.67, 0.018, 23))
    stepMatch(session)
    const viewTick = session.tick
    if (respawn) {
      environmentDamage(b, 'fall', b.vitals.max)
      stepMatch(session)
      b.life.spawnProtectedUntil = 0
    } else impulseMovement(b.movement, vec(35))
    session.advance(age)
    session.act('a', { fire: true }, vec(0, 0, -1), useRewind ? viewTick : 0)
    session.advance(6)
    return session.self('b').self.vitals.value
  }
  expect(shot(false, 4)).toBe(ffaRules.baseHealth)
  expect(shot(true, 4)).toBeLessThan(ffaRules.baseHealth)
  expect(shot(true, MAX_REWIND_TICKS + 5)).toBe(ffaRules.baseHealth)
  expect(shot(true, 1, true)).toBe(ffaRules.baseHealth)
})

it('returns a bolt when its latency-catch-up segment crosses a live guard', () => {
  const session = match({ fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const shooter = session.arena('a')
  const defender = session.arena('b')
  resetMovement(shooter.movement, vec(0, 0.018, 30))
  resetMovement(defender.movement, vec(0.67, 0.018, 23))
  stepMatch(session)
  const viewTick = session.tick
  session.advance(4)
  session.act('b', { parryPressed: true })
  session.act('a', { fire: true }, vec(0, 0, -1), viewTick)
  stepMatch(session)
  expect(defender.vitals.value).toBe(defender.vitals.max)
  expect(defender.defense.guard.caught).toBe(true)
  expect(session.self('b').events).toContainEqual(expect.objectContaining({ owner: 'b',
    event: expect.objectContaining({ type: 'impact', deflection: expect.objectContaining({ returned: true }) }) }))
})

it('runs seeded bots through a whole FFA of shooting and pickups into the final', () => {
  const session = testMatch({ ...ffaRules, duration: 8 }, { seed: 79, difficulty: 'Hard', bots: 7 })
  sessions.push(session)
  startSolo(session, 'inactive')
  session.debugBots = true
  session.advance(620 + ticks(ffaRules.finalIntro))
  const { ffa, events } = session.self('inactive')
  expect(ffa.status).toBe('final')
  expect(ffa.bots).toHaveLength(7)
  expect(events.some(({ owner, event }) => owner.startsWith('bot-') && event.type === 'shot')).toBe(true)
})

it('reveals Sumo on time and stages pilots on its stage with their builds, cleared abilities and 0%', () => {
  const session = match({ duration: 2, finalIntro: 6, finalReveal: 1, fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) })
  const pilot = session.arena('a')
  setPracticeLoadout(pilot, { weapon: 'shotgun', ability: 'twister', rig: 'anchor' })
  addPatches(pilot, 'weight', 3)
  const revision = pilot.life.revision
  session.advance(session.revealAt - session.tick - 1)
  expect(session.self().ffa.final).toBeUndefined()
  session.advance(1)
  expect(session.self().ffa).toMatchObject({ status: 'live', final: { id: 'sumo' } })
  session.advance(session.endAt - session.tick)
  expect(session.self().ffa).toMatchObject({ status: 'finalIntro', remaining: 6, final: { id: 'sumo' } })
  const frozen = { ...pilot.movement.position }
  session.advance(ticks(6) - 1)
  expect(pilot.movement.position).toEqual(frozen)
  expect(pilot.life.revision).toBe(revision)
  session.advance(1)
  expect(session.self().ffa).toMatchObject({ status: 'final', remaining: sumo.duration, supplies: [], pickups: [], final: { id: 'sumo' } })
  expect(session.self().operators.map(operator => operator.percent)).toEqual([0, 0])
  expect(pilot.life.revision).toBe(revision + 1)
  expect(pilot.patches.weight).toBe(3)
  expect(pilot.rig.id).toBe('anchor')
  expect(pilot.abilities.equipped).toBeUndefined()
  expect(pilot.weaponControl.arsenal.slots.some(slot => slot.weapon === 'shotgun')).toBe(true)
  const seat = session.map.finals!.sumo!.seats[0].spawn
  expect(pilot.movement.position).toMatchObject({ x: seat.x, z: seat.z })
})

it('builds Sumo percent instead of health, credits ring-outs to the last hitter and charges self-destructs', () => {
  const session = match({ duration: 1, finalDuration: 6, finalRespawn: 0.1, fieldEvents: tuneEvents({ supplyDrop: { every: 1000 } }) }, ['a', 'b', 'c'])
  addPatches(session.arena('a'), 'weight', 3)
  session.advance(session.endAt - session.tick)
  const stage = session.map.finals!.sumo!
  const victim = session.arena('a')
  victim.life.spawnProtectedUntil = 0
  // A full health's worth of damage is percent: nobody dies from damage.
  applyDamage(session, { source: 'c', target: victim.id, amount: victim.vitals.max, delivery: 'weapon' })
  expect(isDead(victim.vitals)).toBe(false)
  expect(victim.vitals.value).toBe(victim.vitals.max)
  stepMatch(session)
  expect(session.self().operators.find(operator => operator.id === 'a')?.percent).toBe(Math.round(victim.vitals.max * sumo.percent.scale))
  // b pushes last, then a leaves the blast zones: b scores.
  impulseBody(session, victim.id, { vector: vec(8), strong: false, cause: { kind: 'actor', source: 'b' } })
  stepMatch(session)
  resetMovement(victim.movement, plus(stage.center, vec(0, -stage.center.y + stage.box.min.y - 2, 0)))
  stepMatch(session)
  expect(victim.life.killer).toBe('b')
  expect(session.self().feed?.at(-1)).toMatchObject({ actor: 'b', target: 'a', finish: 'ring-out' })
  expect(isDead(victim.vitals)).toBe(true)
  session.advance(ticks(session.rules.finalRespawn) + 1)
  expect(isDead(victim.vitals)).toBe(false)
  expect(session.self().operators.find(operator => operator.id === 'a')?.percent).toBe(0)
  expect(victim.patches.weight).toBe(3)
  // c walks off the side with nobody credited: a self-destruct.
  const loner = session.arena('c')
  resetMovement(loner.movement, plus(stage.center, vec(stage.box.max.x - stage.center.x + 2, 0, 0)))
  stepMatch(session)
  expect(isDead(loner.vitals)).toBe(true)
  session.advance(session.endAt - session.tick)
  expect(session.self().ffa.result).toMatchObject({
    winner: 'b', placement: [{ id: 'b', score: 1 }, { id: 'a', score: 0 }, { id: 'c', score: -1, selfDestructs: 1 }],
  })
  expect(session.self().operators.every(operator => operator.percent === undefined)).toBe(true)
  for (const id of ['a', 'b', 'c']) setReady(session, id, true)
  expect(session.status).toBe('countdown')
  stepMatch(session)
  expect(session.self().ffa.result).toBeUndefined()
})

it('awards the remaining pilot the round when opponents leave the scramble', () => {
  const session = match()
  leaveMatch(session, 'b')
  expect(session.self().ffa).toMatchObject({ status: 'finished', result: { winner: 'a', placement: [{ id: 'a' }] } })
})

const rush = { duration: 1, finalWeights: { sumo: 0, gates: 0, drop: 0, salvage: 1, lastStand: 0 } }

it('claims shared salvage in entity order, caps cargo and banks once per haul', () => {
  const session = match(rush, ['b', 'a'])
  session.advance(ticks(1))
  const a = session.arena('a'), b = session.arena('b')
  const pieces = session.self().ffa.final!.salvage!
  const rank = (id: string) => session.self().ffa.final!.ranking.find(r => r.id === id)!
  const visit = (index: number) => {
    resetMovement(a.movement, minus(pieces[index].position, vec(0, 0.85)))
    stepMatch(session)
  }
  resetMovement(b.movement, minus(pieces[0].position, vec(0, 0.85)))
  visit(0)
  expect(rank('a').carried).toBe(1)
  expect(rank('b').carried).toBe(0)
  expect(session.self().ffa.final!.salvage).toHaveLength(pieces.length - 1)
  visit(1)
  visit(2)
  visit(3)
  const value = pieces.slice(0, 3).reduce((sum, item) => sum + item.value, 0)
  expect(rank('a')).toMatchObject({ carried: 3, cargoValue: value, score: 0 })
  resetMovement(a.movement, colosseum.depots[0])
  session.advance(3)
  expect(rank('a')).toMatchObject({ carried: 0, cargoValue: 0, score: value })
  visit(3)
  expect(rank('a').carried).toBe(1)
  resetMovement(a.movement, plus(colosseum.box.max, vec(2, 0, 0)))
  stepMatch(session)
  expect(rank('a')).toMatchObject({ carried: 0, cargoValue: 0, score: value })
  expect(rank('a').lostUntil).toBeGreaterThan(session.tick)
  expect(a.movement.position).toEqual(colosseum.seats[a.seat].spawn)
  resetMovement(b.movement, colosseum.seats[b.seat].spawn)
  session.advance(ticks(salvage.waveSeconds * 2))
  expect(session.self().ffa.final!.salvage).toHaveLength(pieces.length)
})

it('blocks pilot hits and knockback and excludes unbanked cargo from the buzzer standings', () => {
  const session = match({ ...rush, finalDuration: 2 })
  session.advance(ticks(2))
  const a = session.arena('a')
  const before = { ...a.movement.velocity }
  applyDamage(session, { source: 'b', target: 'a', amount: 100, delivery: 'weapon' })
  impulseBody(session, 'a', { cause: { kind: 'actor', source: 'b' }, vector: vec(10, 20), strong: true })
  expect(a.movement.velocity).toEqual(before)
  expect(a.vitals.value).toBe(a.vitals.max)
  const gold = session.self().ffa.final!.salvage!.find(piece => piece.value === salvage.points.high)!
  resetMovement(a.movement, minus(gold.position, vec(0, 0.85)))
  stepMatch(session)
  expect(session.finalRanks!.find(r => r.id === 'a')!.cargoValue).toBe(3)
  session.advance(session.endAt - session.tick)
  expect(session.result!.placement.map(rank => rank.score)).toEqual([0, 0])
})

it('lets a seeded bot collect and bank salvage', () => {
  const session = testMatch({ ...ffaRules, ...rush }, { seed: 79, difficulty: 'Hard', bots: 1 })
  sessions.push(session)
  startSolo(session, 'inactive')
  session.advance(ticks(15))
  expect(session.finalRanks!.find(rank => rank.id !== 'inactive')!.score).toBeGreaterThan(0)
})

it('ranks the first pilot to bank a tied score ahead of the seeded leader', () => {
  const session = match(rush)
  session.advance(ticks(1))
  const [late, early] = session.self().ffa.final!.ranking.map(rank => session.arena(rank.id))
  const floor = session.self().ffa.final!.salvage!.filter(piece => piece.value === salvage.points.floor)
  resetMovement(early.movement, minus(floor[0].position, vec(0, 0.85)))
  resetMovement(late.movement, minus(floor[1].position, vec(0, 0.85)))
  stepMatch(session)
  resetMovement(early.movement, colosseum.depots[1])
  stepMatch(session)
  resetMovement(late.movement, colosseum.depots[0])
  stepMatch(session)
  expect(session.self().ffa.final!.ranking.map(rank => [rank.id, rank.score])).toEqual([[early.id, 1], [late.id, 1]])
})

const stand = { duration: 1, finalRespawn: 0.1, finalWeights: { sumo: 0, gates: 0, drop: 0, salvage: 0, lastStand: 1 } }

it('keeps combat kits in Last Stand and counts waiting pilots until their last life is lost', () => {
  const session = match(stand, ['a', 'b', 'c'])
  const a = session.arena('a')
  const b = session.arena('b')
  setPracticeLoadout(a, { weapon: 'shotgun', ability: 'twister', rig: 'anchor' })
  addPatches(a, 'weight', 3)
  session.advance(session.endAt - session.tick)
  expect(a.abilities.equipped).toBe('twister')
  expect(a.rig.id).toBe('anchor')
  expect(a.patches.weight).toBe(3)
  expect(a.weaponControl.arsenal.slots.some(slot => slot.weapon === 'shotgun')).toBe(true)
  for (let lives = 2; lives >= 0; lives--) {
    a.life.spawnProtectedUntil = 0
    applyDamage(session, { source: 'c', target: 'a', amount: a.vitals.max, delivery: 'weapon' })
    expect(isDead(a.vitals)).toBe(true)
    if (lives) environmentDamage(b, 'fall', b.vitals.max)
    session.advance(ticks(stand.finalRespawn))
    expect(session.status).toBe('final')
    expect(session.self().ffa.final?.ranking.find(rank => rank.id === 'a')?.score).toBe(lives)
    expect(isDead(a.vitals)).toBe(lives === 0)
  }
  expect(a.vitals.respawnAt).toBe(0)
  const venue = session.map.finals!.lastStand!
  resetMovement(b.movement, plus(venue.center, vec(0, venue.floor - venue.center.y - 1)))
  stepMatch(session)
  expect(session.status).toBe('finished')
  expect(session.result?.winner).toBe('c')
  expect(session.result?.placement.map(rank => rank.id)).toEqual(['c', 'b', 'a'])
})

it('warns before removing Last Stand rings, keeps the core and ranks equal lives by health at timeout', () => {
  const session = match({ ...stand, finalDuration: 8 })
  session.advance(session.endAt - session.tick)
  const venue = session.map.finals!.lastStand!
  const outer = plus(venue.center, vec(25))
  expect(groundPosition(session.terrain, outer, 2)).toBeDefined()
  for (const id of ['a', 'b']) resetMovement(session.arena(id).movement, venue.rejoin[session.arena(id).seat].spawn)
  session.advance(ticks(1))
  expect(session.self().ffa.final?.collapse).toEqual({ fallen: 0, warning: 1 })
  session.advance(ticks(1))
  expect(groundPosition(session.terrain, outer, 2)).toBeUndefined()
  session.advance(ticks(4))
  expect(session.self().ffa.final?.collapse).toEqual({ fallen: 3 })
  expect(groundPosition(session.terrain, venue.center, 2)).toBeDefined()
  applyDamage(session, { source: 'b', target: 'a', amount: 10, delivery: 'weapon' })
  session.advance(ticks(2))
  expect(session.result?.winner).toBe('b')
  setReady(session, 'a', true)
  setReady(session, 'b', true)
  stepMatch(session)
  expect(session.status).toBe('live')
  expect(groundPosition(session.terrain, outer, 2)).toBeDefined()
})

it('credits a pushed fall once, measures displacement before death and clears the feed on rematch', () => {
  const session = match({ duration: 1, finalDuration: 1 })
  const victim = session.arena('a')
  session.policy.pushed!('b', 'a', true)
  victim.movement.position = plus(victim.movement.position, vec(3, 4))
  environmentDamage(victim, 'fall', 999)
  expect(session.self().feed).toMatchObject([{ actor: 'b', target: 'a', finish: 'fall' }])
  expect(session.arena('b').life.kills).toBe(1)
  session.advance(ticks(2))
  expect(session.self().awards).toContainEqual({ title: 'launch', id: 'b', value: 5 })
  for (const id of ['a', 'b']) setReady(session, id, true)
  expect(session.self().feed).toBeUndefined()
  expect(session.self().awards).toBeUndefined()
})

it('keeps reflected hit credit and leaves self damage out of streaks', () => {
  const session = match()
  for (const id of ['a', 'b']) session.arena(id).life.spawnProtectedUntil = 0
  const shooter = session.arena('a')
  shooter.vitals.value = 1
  resetMovement(shooter.movement, vec(1, 0.018, 13))
  const bolt = launchFlight(shooter, vec(1, 1, 11.8), vec(0, 0, -1),
    { ...pilotWeapons.sniper.flight, radius: .19 }, { kind: 'launcher', model: 'bolt' }, 'sniper')
  expect(deflectFlight(session, bolt, 'b', vec(0, 0, 1))).toBe(true)
  advanceFlights(session)
  applyDamage(session, { source: 'b', target: 'b', amount: 999, delivery: 'weapon', weapon: 'launcher' })
  expect(session.self().feed).toMatchObject([
    { actor: 'b', target: 'a', weapon: 'sniper', reflected: true },
    { target: 'b', finish: 'self' },
  ])
  expect(session.arena('b').progress.streak).toBe(0)
  expect(session.arena('b').progress.stats.revengeOn).toBeUndefined()
})

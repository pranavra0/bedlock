import { getOperator, pickups } from '../../packages/shared/match/world'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { mechMovement } from '../../packages/shared/movement/mech'
import { impulseMovement, resetMovement } from '../../packages/shared/movement/motor'
import { aimPose } from '../../packages/shared/combat/aim'
import { isDead, ticks } from '../../packages/shared/combat/rules'
import { launchFlight } from '../../packages/shared/combat/projectiles'
import { launcherFlight, pilotWeapons, swordTuning } from '../../packages/content/weapons/pilot'
import { disposeMatch, joinMatch, leaveMatch, startSolo, stepMatch, createMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { scatter, spawnPickup, supplyStates } from '../../packages/shared/match/loot'
import { setPracticeLoadout } from '../../packages/shared/combat/practice'
import { droneOf } from '../../packages/shared/combat/drone'
import { applyDamage, environmentDamage } from '../../packages/shared/combat/damage'
import { restorePilot, snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { ffaRules, type FfaRules } from '../../packages/content/match/ffa'
import { beginBoss } from '../../packages/shared/match/boss'
import { minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { decodeInput, encodeInput, MAX_REWIND_TICKS } from '../../packages/shared/match/protocol'
import { downFloor, handlingStacks, movementPatches, patchCap, patchEffects, patchSpill, patchTotal, type Patch } from '../../packages/content/patches/pilot'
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

function match(rules: Partial<FfaRules> = {}, ids = ['a', 'b']) {
  const session = testMatch({ ...ffaRules, countdown: 0, ...rules }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ids) joinMatch(session, id)
  for (const id of ids) setReady(session, id, true)
  stepMatch(session)
  return session
}

/** Starts the Titan practice battle with 'a' as the Titan, as the solo menu does with bots. */
function titan(rules: Partial<FfaRules> = {}, ids = ['a', 'b']) {
  const session = testMatch({ ...ffaRules, supplyInterval: 1000, ...rules }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ids) joinMatch(session, id)
  session.candidate = 'a'
  beginBoss(session)
  return session
}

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
  const session = match({ supplyInterval: 1, supplyLimit: 1 })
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
  const session = match({ supplyInterval: 1, supplyLimit: 1 })
  session.advance(59)
  const inbound = session.self().ffa.deliveries[0]
  resetMovement(session.arena('a').movement, inbound.release)
  stepMatch(session)
  const state = session.self().ffa
  expect(state.supplies).toHaveLength(0)
  expect(state.deliveries).toEqual([{ ...inbound, time: 0 }])
})

it('breaks a descending capsule and spills its patches and rolled drops once', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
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

it('applies each patch up to its rig cap, lets down-patches go below zero, and spills half on death', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.1 })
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
  const { thrust, turn } = movementPatches.standard
  const base = pilotMovement.rocket
  expect(a.movement.tuning.mass).toBeCloseTo(1 + weight.mass, 9)
  expect(a.movement.tuning.rocket.acceleration).toBeCloseTo(base.acceleration * (1 + 3 * thrust.acceleration) * (1 - weight.drag), 9)
  expect(a.movement.tuning.rocket.maxSpeed).toBeCloseTo(base.maxSpeed * (1 + 3 * thrust.topSpeed), 9)
  expect(a.movement.tuning.rocket.airTurnRate).toBeCloseTo(base.airTurnRate * (1 + handlingStacks(2) * turn.turnRate) * (1 - weight.stiffness), 9)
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
  // Half of the seven carried spill, rounded up, and the death clears the down-patch.
  expect(patchTotal(a.patches)).toBe(3)
  expect(a.patches.edge).toBe(0)
  const spilled = pickups(session).filter(loot => loot.id > before && loot.kind === 'patch')
  expect(spilled).toHaveLength(4)
  expect(spilled.every(loot => loot.heldFrom === 'a' && loot.velocity)).toBe(true)
  expect(session.self().progression.filter(event => event.type === 'spill')).toHaveLength(4)
  session.advance(ticks(0.1) + 2)
  expect(isDead(a.vitals)).toBe(false)
  expect(a.vitals).toMatchObject({ max: ffaRules.baseHealth, value: ffaRules.baseHealth })
  expect(a.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol'])
  expect(a.abilities.equipped).toBeUndefined()
  expect(droneOf(a)).toMatchObject({ phase: 'docked' })
})

it('spills a patch for every stretch of hostile damage, and none for self damage', () => {
  const session = match({ supplyInterval: 1000 })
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
  const session = match({ supplyInterval: 1000 })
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
  const session = match({ supplyInterval: 1000 })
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
  const session = match({ supplyInterval: 1000 })
  const a = session.arena('a')
  const b = session.arena('b')
  setPatchCounts(a, { turn: 2 })
  applyRoleProfile(a)
  session.policy.parried!('b', 'a')
  expect(a.patches.turn).toBe(1)
  expect(b.patches.turn).toBe(1)
  const views = matchSnapshots(session)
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
})

it('leaks faster from a loaded pilot, and knocks more out of one', () => {
  const session = match({ supplyInterval: 1000 })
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
  const session = match({ supplyInterval: 1000 })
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
  const session = match({ supplyInterval: 1000 })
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

it('catches an airborne patch crossing the pilot between tick endpoints', () => {
  const session = match({ supplyInterval: 1000 })
  const b = session.arena('b')
  resetMovement(b.movement, vec(4, 6, 38))
  const id = spawnPickup(session, vec(4, 6.85, 36), { kind: 'patch', patch: 'turn' }, undefined, vec(0, 0, 245))
  stepMatch(session)
  expect(b.patches.turn).toBe(1)
  expect(pickups(session).some(loot => loot.id === id)).toBe(false)
})

it('pops out the patches over a new rig\'s caps', () => {
  const session = match({ supplyInterval: 1000 })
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
  const session = match({ supplyInterval: 1000, respawn: 0.05 })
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
  session.execute('b', 'a')
  expect(patchTotal(a.patches)).toBe(4 - Math.ceil(4 * patchSpill.bountyShare))
  expect(a.progress.streak).toBe(0)
})

it('selects the patch leader as Titan at the time limit even while dead, then starts the showdown', () => {
  const session = match({ duration: 1.5, respawn: 3, transition: 0.5, supplyInterval: 1000 })
  const a = session.arena('a')
  setPatchCounts(a, { thrust: 5, edge: 1 })
  session.arena('b').life.kills = 99
  setPatchCounts(session.arena('b'), { lift: 5 })
  resetMovement(a.movement, vec(10, 0.018, 28))
  environmentDamage(a, 'fall', 500)
  expect(patchTotal(a.patches)).toBe(3)
  setPatchCounts(session.arena('b'), { lift: 2 })
  launchFlight(a, a.movement.position, vec(0, 1), launcherFlight, { kind: 'launcher' })
  session.advance(session.endAt - session.tick)
  const selecting = session.self()
  expect(selecting.ffa).toMatchObject({ status: 'transition', candidate: 'a' })
  expect(selecting.progression).toContainEqual(expect.objectContaining({ type: 'selection' }))
  // Loot on the ground at selection stays for the showdown.
  expect(selecting.ffa.pickups.length).toBeGreaterThan(0)
  expect(selecting.operators.find(row => row.id === 'a')?.role).toBe('mech')
  session.advance(session.endAt - session.tick)
  expect(session.self().ffa.status).toBe('boss')
  expect(session.self('b').self.role).toBe('pilot')
})

it('moves to Titan selection when the room falls below two pilots', () => {
  const session = match({ supplyInterval: 1000 })
  setPatchCounts(session.arena('b'), { lift: 5 })
  leaveMatch(session, 'b')
  expect(session.self().ffa).toMatchObject({ status: 'transition', candidate: 'a' })
})

it('breaks exact ties reproducibly when choosing the Titan', () => {
  const rules = { duration: 0.1 }
  const a = match(rules, ['a', 'b', 'c'])
  const b = match(rules, ['a', 'b', 'c'])
  a.advance(6)
  b.advance(6)
  const first = a.self().ffa.ranking
  expect(first).toEqual(b.self().ffa.ranking)
  expect(a.self().ffa.candidate).toBe(first[0].id)
  expect(b.self().ffa.candidate).toBe(a.self().ffa.candidate)
})

it('acknowledges only simulated commands and replays the same pilot snapshots client-side', () => {
  const session = match({ supplyInterval: 1000 })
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
    const session = match({ supplyInterval: 1000, respawn: 0.02 })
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
  const session = match({ supplyInterval: 1000 })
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

it('runs seeded bots through a whole FFA of shooting and pickups into Titan selection', () => {
  const session = testMatch({ ...ffaRules, duration: 8 }, { seed: 79, difficulty: 'Hard', bots: 7 })
  sessions.push(session)
  startSolo(session, 'inactive')
  session.debugBots = true
  session.advance(620)
  const { ffa, events } = session.self('inactive')
  expect(ffa.status).toBe('transition')
  expect(ffa.bots).toHaveLength(7)
  expect(events.some(({ owner, event }) => owner.startsWith('bot-') && event.type === 'shot')).toBe(true)
})

it('deploys the Titan, scales boss health, and resets the assault team while it keeps its FFA kit', () => {
  const session = testMatch({ ...ffaRules, bossDuration: 0.3, supplyInterval: 1000 }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ['a', 'b', 'c']) joinMatch(session, id)
  const pilot = session.arena('b')
  setPracticeLoadout(pilot, { weapon: 'smg', ability: 'dodgeball' })
  pilot.vitals.value = 40
  pilot.defense.guard.readyAt = session.tick + 180
  session.candidate = 'a'
  beginBoss(session)
  const boss = session.self()
  expect(boss.ffa.status).toBe('boss')
  expect(boss.ffa.bossMaxHealth).toBe(2 * ffaRules.bossHealthPerPilot)
  expect(boss.operators.find(player => player.id === 'a')?.role).toBe('mech')
  expect(boss.operators.filter(player => player.id !== 'a').every(player => player.role === 'pilot')).toBe(true)
  // The assault team keeps what it earned in the FFA, with gunbots docked.
  expect(session.self('b').self.drone).toMatchObject({ phase: 'docked' })
  expect(droneOf(session.arena('c'))).toMatchObject({ phase: 'docked' })
  expect(pilot.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol', 'smg'])
  expect(pilot.abilities.equipped).toBe('dodgeball')
  expect(pilot.vitals).toMatchObject({ max: ffaRules.baseHealth, value: ffaRules.baseHealth })
  expect(session.arena('a').movement.tuning).toBe(mechMovement)
  expect(boss.ffa.supplies).toEqual([])
})

it('prevents friendly damage among pilots and awards boss damage to the assault team', () => {
  const session = titan({ bossDuration: 1, supplyInterval: 1000 }, ['a', 'b', 'c'])
  expect(session.self().ffa.status).toBe('boss')
  const a = session.arena('a')
  const b = session.arena('b')
  const c = session.arena('c')
  resetMovement(b.movement, vec(0, 0.018, 20))
  resetMovement(c.movement, vec(0, 0.018, 18.5))
  c.life.spawnProtectedUntil = 0
  session.act('b', { meleePressed: true }, vec(0, 0, -1))
  session.advance(1 + ticks(swordTuning.lightWindup))
  expect(c.vitals.value).toBe(ffaRules.baseHealth)

  resetMovement(a.movement, vec(0, 0.018, 18))
  resetMovement(b.movement, vec(0, 0.018, 20))
  a.life.spawnProtectedUntil = 0
  session.act('b', { fire: true }, vec(0, 0.15, -1))
  stepMatch(session)
  expect(a.vitals.value).toBeLessThan(a.vitals.max)
  const result = session.self('b').ffa
  expect(result.bossDamage.b).toBeGreaterThan(0)
})

it('lets pilots break supply drops during the showdown', () => {
  const session = titan({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20, bossDuration: 30 })
  session.advance(16)
  const supply = session.self('b').ffa.supplies[0]
  expect(supply).toBeDefined()
  const pilot = session.arena('b')
  const ground = minus(supply.position, vec(0, supply.height))
  resetMovement(pilot.movement, plus(ground, vec(0, 0.018, 3)))
  resetMovement(session.arena('a').movement, vec(40, 0.018, 40))
  let broken = false
  for (let index = 0; index < 76 && !broken; index++) {
    const { origin } = aimPose(pilot.look.aimRig, pilot.movement, pilot.movement.position, pilot.look.aim, pilot.look.recoil)
    session.act('b', { fire: true }, unit(minus(plus(ground, vec(0, 0.65)), origin)))
    stepMatch(session)
    broken = !supplyStates(session).some(item => item.id === supply.id)
  }
  expect(broken).toBe(true)
})

it('ends on boss timeout or destruction and preserves a disconnected mech as an AI takeover', () => {
  const timeout = titan({ bossDuration: 0.1, supplyInterval: 1000 })
  timeout.advance(16)
  expect(timeout.self().ffa.result?.winner).toBe('mech')

  const destroyed = titan({ bossDuration: 5, supplyInterval: 1000 })
  destroyed.arena('a').vitals.value = 1
  resetMovement(destroyed.arena('b').movement, vec(0, 0.018, 20))
  resetMovement(destroyed.arena('a').movement, vec(0, 0.018, 18.5))
  destroyed.arena('a').life.spawnProtectedUntil = 0
  destroyed.act('b', { meleePressed: true }, vec(0, 0, -1))
  destroyed.advance(1 + ticks(swordTuning.lightWindup))
  expect(destroyed.self().ffa.result?.winner).toBe('pilots')

  const takeover = titan({ bossDuration: 5, supplyInterval: 1000 })
  leaveMatch(takeover, 'a')
  expect(takeover.self('b').ffa).toMatchObject({ status: 'boss', candidate: 'a' })
  expect(takeover.debugBots).toBe(false)
  stepMatch(takeover)
  expect(takeover.self('b').operators.find(player => player.id === 'a')?.role).toBe('mech')
})

it('respawns pilots during the boss phase and removes a disconnected mech from the rematch roster', () => {
  const session = titan({ bossDuration: 0.5, bossRespawn: 0.1, supplyInterval: 1000 }, ['a', 'b', 'c'])
  const pilot = session.arena('b')
  pilot.vitals.value = 20
  environmentDamage(pilot, 'a', 20)
  expect(isDead(pilot.vitals)).toBe(true)
  session.advance(8)
  expect(isDead(pilot.vitals)).toBe(false)
  expect(pilot.role).toBe('pilot')
  expect(pilot.vitals.value).toBe(pilot.vitals.max)

  leaveMatch(session, 'a')
  session.advance(30)
  expect(session.self('b').ffa.status).toBe('finished')
  setReady(session, 'b', true)
  setReady(session, 'c', true)
  stepMatch(session)
  expect(session.self('b').ffa.round).toBe(2)
  expect(session.self('b').operators.map(operator => operator.id)).toEqual(['b', 'c'])
})

it('gives the Titan the win on the clock, and on final departure', () => {
  const timed = titan({ bossDuration: 0.2 })
  timed.advance(timed.endAt - timed.tick - 1)
  expect(timed.self().ffa.status).toBe('boss')
  stepMatch(timed)
  const final = timed.self()
  expect(final.ffa.result?.winner).toBe('mech')

  const departed = titan({ bossDuration: 8 })
  leaveMatch(departed, 'b')
  expect(departed.self().ffa.result?.winner).toBe('mech')
  expect(departed.bossMaxHealth).toBe(ffaRules.bossHealthFloor)
})

/** Runs an FFA into selection with every pilot placed by hand, and returns the match in `transition`. */
function selection(ids = ['a', 'b', 'c'], rules: Partial<FfaRules> = {}) {
  const session = match({ duration: 1, transition: 0.5, supplyInterval: 1000, ...rules }, ids)
  setPatchCounts(session.arena('a'), { lift: 5 })
  const places = [vec(10, 0.018, 28), vec(-6, 0.018, 20), vec(4, 0.018, 16)]
  ids.forEach((id, index) => resetMovement(session.arena(id).movement, places[index]))
  session.advance(session.endAt - session.tick)
  expect(session.status).toBe('transition')
  return session
}

it('transforms the Titan in place and leaves every pilot where it stood', () => {
  const session = selection()
  const a = session.arena('a')
  const b = session.arena('b')
  const c = session.arena('c')
  setPracticeLoadout(b, { weapon: 'smg', ability: 'dodgeball' })
  b.weaponControl.arsenal.slots[1].ammo = 3
  b.vitals.value = 40
  const titanAt = { ...a.movement.position }
  expect(titanAt.x).toBeCloseTo(10, 0)
  expect(titanAt.z).toBeCloseTo(28, 0)
  const before = [b, c].map(pilot => ({ ...pilot.movement.position }))
  // The growing Titan is rooted and can't be hurt, and pilots can't hurt each other.
  session.act('a', {}, vec(0, 0, -1))
  applyDamage(session, { source: 'b', target: 'a', amount: 50, delivery: 'weapon' })
  applyDamage(session, { source: 'b', target: 'c', amount: 50, delivery: 'weapon' })
  expect(a.vitals.value).toBe(a.vitals.max)
  expect(c.vitals.value).toBe(c.vitals.max)
  session.advance(session.endAt - session.tick)
  expect(session.status).toBe('boss')
  expect(a.movement.position.x).toBeCloseTo(titanAt.x, 1)
  expect(a.movement.position.z).toBeCloseTo(titanAt.z, 1)
  ;[b, c].forEach((pilot, index) => {
    expect(pilot.movement.position.x).toBeCloseTo(before[index].x, 0)
    expect(pilot.movement.position.z).toBeCloseTo(before[index].z, 0)
  })
  // Pilots keep their gear, and are healed and topped up as the clock starts.
  expect(b.abilities.equipped).toBe('dodgeball')
  expect(b.weaponControl.arsenal.slots[1]).toMatchObject({ weapon: 'smg', ammo: pilotWeapons.smg.magazine })
  expect(b.vitals.value).toBe(b.vitals.max)
})

it('pushes a pilot out of the grown Titan unharmed', () => {
  const session = selection()
  const a = session.arena('a')
  const b = session.arena('b')
  resetMovement(b.movement, plus(a.movement.position, vec(0.4, 0, 0)))
  session.advance(session.endAt - session.tick + 1)
  expect(session.status).toBe('boss')
  expect(b.vitals.value).toBe(b.vitals.max)
  expect(b.movement.velocity.x).toBeGreaterThan(5)
  session.advance(30)
  expect(Math.hypot(b.movement.position.x - a.movement.position.x, b.movement.position.z - a.movement.position.z))
    .toBeGreaterThan(a.movement.tuning.radius + 1)
})

it('respawns a pilot killed by the Titan without its gear, away from the Titan, and keeps its patches', () => {
  const session = titan({ bossRespawn: 0.2, supplyInterval: 1000 }, ['a', 'b', 'c'])
  const b = session.arena('b')
  setPatchCounts(b, { turn: 4 })
  setPracticeLoadout(b, { weapon: 'shotgun', ability: 'twister' })
  b.armor.value = 20
  b.life.spawnProtectedUntil = 0
  applyDamage(session, { source: 'a', target: 'b', amount: 999, delivery: 'melee' })
  expect(isDead(b.vitals)).toBe(true)
  expect(session.mechKills).toBe(1)
  expect(pickups(session).some(loot => loot.kind === 'weapon' && loot.weapon === 'shotgun')).toBe(true)
  session.advance(ticks(0.2) + 2)
  expect(isDead(b.vitals)).toBe(false)
  expect(b.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol'])
  expect(b.abilities.equipped).toBeUndefined()
  expect(b.armor.value).toBe(0)
  expect(b.patches.turn).toBe(4)
  expect(b.life.spawnProtectedUntil - session.tick).toBeGreaterThan(ticks(ffaRules.bossSpawnProtection) - 4)
  const titanAt = session.arena('a').movement.position
  const seats = session.map.seats.map(seat => Math.hypot(seat.spawn.x - titanAt.x, seat.spawn.z - titanAt.z))
  expect(Math.hypot(b.movement.position.x - titanAt.x, b.movement.position.z - titanAt.z)).toBeGreaterThan(Math.min(...seats))
})

it('keeps dropping supplies through the showdown', () => {
  const session = titan({ supplyInterval: 1, bossDuration: 30 })
  session.supplyAt = session.tick
  session.advance(ticks(6))
  expect(session.status).toBe('boss')
  const frame = session.self()
  expect(frame.ffa.supplies.length + frame.ffa.deliveries.length).toBeGreaterThan(0)
})

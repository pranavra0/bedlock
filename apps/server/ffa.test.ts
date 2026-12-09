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
import { queueInput, queuePurchase } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { scatter, supplyStates } from '../../packages/shared/match/loot'
import { setPracticeLoadout } from '../../packages/shared/combat/practice'
import { droneOf } from '../../packages/shared/combat/drone'
import { applyDamage, environmentDamage } from '../../packages/shared/combat/damage'
import { restorePilot, snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { ffaRules, type FfaRules } from '../../packages/content/match/ffa'
import { beginBoss } from '../../packages/shared/match/boss'
import { minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { decodeInput, encodeInput, MAX_REWIND_TICKS } from '../../packages/shared/match/protocol'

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

it('breaks a descending capsule and spills its chips, credits and rolled drops once', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
    supplyChipsMin: 4, supplyChipsMax: 4, chipCap: 3 })
  const before = pickups(session).map(loot => loot.id)
  const opened = openSupply(session)
  expect(opened.progression.filter(event => event.type === 'supplyBreak')).toHaveLength(1)
  expect(opened.ffa.deliveries[0]).toMatchObject({ id: expect.stringMatching(/^capsule-/), released: true })
  const spilled = pickups(session).filter(loot => !before.includes(loot.id))
  const a = session.arena('a')
  // The attacker may already stand on part of the spill.
  expect(spilled.filter(loot => loot.kind === 'chip').length + a.progress.chips).toBe(4)
  expect(spilled.some(loot => loot.kind === 'credits') || a.progress.credits > ffaRules.startingCredits).toBe(true)
  const location = spilled.find(loot => loot.kind === 'chip')!.position
  resetMovement(a.movement, location)
  resetMovement(session.arena('b').movement, location)
  session.advance(2)
  const state = session.self()
  for (const entry of state.ffa.ranking) {
    expect(entry.chips).toBeLessThanOrEqual(3)
    expect(state.operators.find(row => row.id === entry.id)?.chips).toBe(entry.chips)
  }
  expect(state.ffa.ranking.reduce((total, entry) => total + entry.chips, 0)).toBeGreaterThan(0)
})

it('raises maximum health with each chip up to the cap, and drops a third of the chips rounded up on death', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.1 })
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  stepMatch(session)
  for (let index = 0; index < 7; index++) scatter(session, a, a.movement.position, { kind: 'chip', amount: 1 }, { reach: 0.7 })
  stepMatch(session)
  expect(a.progress.chips).toBe(7)
  expect(a.vitals.max).toBe(ffaRules.baseHealth + 7 * ffaRules.chipHealth)
  expect(session.self().self.vitals.max).toBe(170)
  a.progress.chips = ffaRules.chipCap
  scatter(session, a, a.movement.position, { kind: 'chip', amount: 1 }, { reach: 0.7 })
  const loose = pickups(session).filter(loot => loot.kind === 'chip').length
  stepMatch(session)
  expect(a.progress.chips).toBe(ffaRules.chipCap)
  expect(pickups(session).filter(loot => loot.kind === 'chip')).toHaveLength(loose)
  for (const loot of pickups(session)) session.entities.destroy('pickup-' + loot.id)

  a.progress.chips = 7
  const before = session.nextId
  resetMovement(a.movement, vec(10, 0.018, 28))
  environmentDamage(a, 'fall', 500)
  expect(a.progress.chips).toBe(4)
  expect(pickups(session).filter(loot => loot.id > before && loot.kind === 'chip')).toHaveLength(3)
  expect(a.vitals.max).toBe(140)
  session.advance(ticks(0.1) + 2)
  expect(isDead(a.vitals)).toBe(false)
  expect(a.vitals).toMatchObject({ max: 140, value: 140 })
})

it('absorbs a share of each hit with armor until it runs out, ignores it for falls and loses it on death', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.1 })
  const a = session.arena('a')
  const { share, cap, pickup } = ffaRules.armor
  a.life.spawnProtectedUntil = 0
  a.armor.value = 10
  applyDamage(session, { source: 'b', target: 'a', amount: 30, delivery: 'weapon' })
  expect(a.armor.value).toBe(0)
  expect(a.vitals.value).toBe(80)
  a.armor.value = cap
  applyDamage(session, { source: 'b', target: 'a', amount: 20, delivery: 'weapon' })
  expect(a.armor.value).toBe(cap - 20 * share)
  expect(a.vitals.value).toBe(80 - 20 * (1 - share))
  expect(session.self().self).toBeDefined()
  expect(matchSnapshots(session).get('b')!.operators.find(row => row.id === 'a')?.armor).toBe(a.armor.value)
  environmentDamage(a, 'fall', 10)
  expect(a.armor.value).toBe(cap - 20 * share)
  expect(a.vitals.value).toBe(80 - 20 * (1 - share) - 10)

  a.armor.value = cap - 10
  resetMovement(a.movement, vec(4, 0.018, 38))
  stepMatch(session)
  scatter(session, a, a.movement.position, { kind: 'armor', amount: pickup }, { reach: 0.7 })
  stepMatch(session)
  expect(a.armor.value).toBe(cap)
  environmentDamage(a, 'fall', 500)
  expect(a.armor.value).toBe(0)
})

it('stocks equipment sites with weapons and abilities and restocks a site after its item is taken', () => {
  const session = match({ supplyInterval: 1000 })
  const stocked = pickups(session).filter(loot => loot.site !== undefined)
  expect(stocked.length).toBeGreaterThan(0)
  expect(stocked.every(loot => loot.kind === 'weapon' || loot.kind === 'ability')).toBe(true)
  for (const loot of stocked) {
    if (loot.kind !== 'weapon') continue
    const { magazine, reserve } = pilotWeapons[loot.weapon]
    expect([loot.ammo, loot.reserve]).toEqual([magazine, reserve * magazine])
  }
  const a = session.arena('a')
  const item = stocked[0]
  resetMovement(a.movement, item.position)
  stepMatch(session)
  expect(pickups(session).some(loot => loot.id === item.id)).toBe(false)
  if (item.kind === 'weapon') expect(a.weaponControl.arsenal.slots.map(slot => slot.weapon)).toContain(item.weapon)
  else if (item.kind === 'ability') expect(a.abilities.equipped).toBe(item.ability)
  expect(session.self().progression).toContainEqual(expect.objectContaining({ type: 'pickup', kind: item.kind }))
  resetMovement(a.movement, vec(10, 0.018, 28))
  session.advance(ticks(ffaRules.equipmentRespawn))
  expect(pickups(session).find(loot => loot.site === item.site)?.id).toBeGreaterThan(item.id)
})

it('leaves a third weapon on the floor at capacity, swaps it in with a drop, and tops up a carried weapon', () => {
  const session = match({ supplyInterval: 1000 })
  for (const loot of pickups(session)) session.entities.destroy('pickup-' + loot.id)
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  setPracticeLoadout(a, { weapon: 'smg' })
  stepMatch(session)
  const slots = () => a.weaponControl.arsenal.slots
  scatter(session, a, a.movement.position, { kind: 'weapon', weapon: 'shotgun', ammo: 4, reserve: 6 }, { reach: 0.7 })
  session.advance(3)
  expect(slots().map(slot => slot.weapon)).toEqual(['pistol', 'smg'])
  expect(pickups(session).filter(loot => loot.kind === 'weapon')).toHaveLength(1)

  expect(session.act('a', { dropWeapon: true })).toBe(true)
  session.advance(2)
  expect(slots()).toMatchObject([{ weapon: 'pistol' }, { weapon: 'shotgun', ammo: 4, reserve: 6 }])
  const dropped = pickups(session).find(loot => loot.kind === 'weapon')!
  expect(dropped).toMatchObject({ weapon: 'smg', ammo: pilotWeapons.smg.magazine, heldFrom: 'a' })
  // The dropped SMG stays on the floor: both slots are full again.
  session.advance(ticks(ffaRules.dropLockout) + 2)
  expect(pickups(session).some(loot => loot.id === dropped.id)).toBe(true)

  scatter(session, a, a.movement.position, { kind: 'weapon', weapon: 'shotgun', ammo: 2, reserve: 3 }, { reach: 0.7 })
  stepMatch(session)
  expect(slots()[1]).toMatchObject({ weapon: 'shotgun', ammo: 4, reserve: 11 })
  expect(session.act('a', { selectSlot: 0 })).toBe(true)
  stepMatch(session)
  expect(a.weaponControl.arsenal.selected).toBe(0)
})

it('mounts an ability only on a docked gunbot and keeps the replaced one from swapping straight back', () => {
  const session = match({ supplyInterval: 1000 })
  for (const loot of pickups(session)) session.entities.destroy('pickup-' + loot.id)
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  setPracticeLoadout(a, { ability: 'gravity' })
  stepMatch(session)
  session.act('a', { deployPressed: true }, unit(vec(0, -0.2, -1)))
  stepMatch(session)
  expect(droneOf(a)?.phase).not.toBe('docked')
  scatter(session, a, a.movement.position, { kind: 'ability', ability: 'dodgeball' }, { reach: 0.7 })
  stepMatch(session)
  expect(a.abilities.equipped).toBe('gravity')
  session.act('a', { deployPressed: true })
  for (let tick = 0; tick < 120 && droneOf(a)?.phase !== 'docked'; tick++) stepMatch(session)
  expect(a.abilities.equipped).toBe('dodgeball')
  const old = pickups(session).find(loot => loot.kind === 'ability')
  expect(old).toMatchObject({ ability: 'gravity', heldFrom: 'a' })
  session.advance(ticks(ffaRules.dropLockout) * 2)
  expect(a.abilities.equipped).toBe('dodgeball')
  resetMovement(a.movement, vec(4, 0.018, 30))
  stepMatch(session)
  resetMovement(a.movement, old!.position)
  stepMatch(session)
  expect(a.abilities.equipped).toBe('gravity')
})

it('drops field weapons and the ability on death and respawns with the pistol alone', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.15 })
  const a = session.arena('a')
  setPracticeLoadout(a, { weapon: 'sniper', ability: 'meteor' })
  a.weaponControl.arsenal.slots[1].ammo = 2
  const before = session.nextId
  const revision = a.life.revision
  resetMovement(a.movement, vec(10, 0.018, 28))
  environmentDamage(a, 'fall', 500)
  const dropped = pickups(session).filter(loot => loot.id > before)
  expect(dropped).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'weapon', weapon: 'sniper', ammo: 2, reserve: pilotWeapons.sniper.reserve * pilotWeapons.sniper.magazine }),
    expect.objectContaining({ kind: 'ability', ability: 'meteor' }),
  ]))
  expect(dropped.some(loot => loot.kind === 'weapon' && loot.weapon === 'pistol')).toBe(false)
  expect(queueInput(session, 'a', encodeInput(10, 0, { aim: a.look.aim,
    movement: { facing: vec(0, 0, -1), wish: vec(), jump: false, crouch: false },
    combat: { fire: false, melee: false, meleePressed: false, deployPressed: true },
  }, true, revision))).toBe(false)
  session.advance(10)
  expect(a.life.revision).toBeGreaterThan(revision)
  expect(a.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol'])
  expect(a.abilities.equipped).toBeUndefined()
  expect(droneOf(a)).toMatchObject({ phase: 'docked' })
  expect(a.vitals.value).toBe(100)
})

it('pays kills, deaths, streaks and bounties in credits', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.05 })
  const a = session.arena('a')
  const b = session.arena('b')
  const { startingCredits, killCredits, deathCredits, streakCredits, bountyCredits } = ffaRules
  for (let kill = 1; kill <= 3; kill++) {
    session.execute('a', 'b')
    const announced = session.self('b').progression.some(event => event.type === 'bounty')
    expect(announced).toBe(kill === ffaRules.bountyThreshold)
    for (let tick = 0; tick < 600 && isDead(b.vitals); tick++) stepMatch(session)
    expect(isDead(b.vitals)).toBe(false)
    // Let the blade recover before the next execution.
    session.advance(ticks(1))
  }
  expect(a.progress).toMatchObject({ streak: 3, credits: startingCredits + 3 * killCredits + 6 * streakCredits })
  expect(b.progress).toMatchObject({ streak: 0, credits: startingCredits + 3 * deathCredits })
  const ranked = session.self().ffa.ranking.find(row => row.id === 'a')!
  expect(ranked).toMatchObject({ streak: 3, bounty: 3 * bountyCredits })

  const bCredits = b.progress.credits
  session.execute('b', 'a')
  expect(b.progress.credits).toBe(bCredits + killCredits + streakCredits + 3 * bountyCredits)
  expect(a.progress.streak).toBe(0)
})

it('sells equipment only while dead before the respawn and hands it over with the new life', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.5 })
  const a = session.arena('a')
  const order = (id: number, item: object) => queuePurchase(session, 'a', { id, revision: a.life.revision, ...item })
  expect(order(1, { kind: 'weapon', weapon: 'smg' })).toMatchObject({ ok: false, reason: 'closed' })
  resetMovement(a.movement, vec(10, 0.018, 28))
  environmentDamage(a, 'fall', 500)
  expect(order(1, { kind: 'weapon', weapon: 'smg' })).toMatchObject({ ok: false, reason: 'stale' })
  expect(order(2, { kind: 'weapon', weapon: 'pistol' })).toMatchObject({ ok: false, reason: 'invalid' })
  expect(order(3, { kind: 'weapon', weapon: 'smg' })).toBeUndefined()
  expect(order(4, { kind: 'ability', ability: 'meteor' })).toBeUndefined()
  stepMatch(session)
  const frame = session.self()
  expect(frame.shop).toEqual([{ id: 3, revision: a.life.revision, ok: true }, { id: 4, revision: a.life.revision, ok: false, reason: 'funds' }])
  expect(frame.credits).toBe(ffaRules.startingCredits + ffaRules.deathCredits - pilotWeapons.smg.price)
  expect(frame.nextLife).toEqual([{ kind: 'weapon', weapon: 'smg' }])
  expect(pilotAbilities.meteor.price).toBeGreaterThan(frame.credits)
  session.advance(ticks(0.5) + 2)
  expect(isDead(a.vitals)).toBe(false)
  expect(a.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol', 'smg'])
  expect(a.nextLife).toEqual([])
  expect(order(5, { kind: 'weapon', weapon: 'shotgun' })).toMatchObject({ ok: false, reason: 'closed' })
})

it('selects the chip leader as Titan at the time limit even while dead, then starts the showdown', () => {
  const session = match({ duration: 1.5, respawn: 3, transition: 0.5, supplyInterval: 1000 })
  const a = session.arena('a')
  a.progress.chips = 6
  session.arena('b').life.kills = 99
  session.arena('b').progress.chips = 5
  resetMovement(a.movement, vec(10, 0.018, 28))
  environmentDamage(a, 'fall', 500)
  expect(a.progress.chips).toBe(4)
  session.arena('b').progress.chips = 3
  launchFlight(a, a.movement.position, vec(0, 1), launcherFlight, { kind: 'launcher' })
  session.advance(session.endAt - session.tick)
  const selecting = session.self()
  expect(selecting.ffa).toMatchObject({ status: 'transition', candidate: 'a' })
  expect(selecting.progression).toContainEqual(expect.objectContaining({ type: 'selection' }))
  expect(selecting.ffa.pickups).toEqual([])
  expect(selecting.operators.find(row => row.id === 'a')?.role).toBe('mech')
  session.advance(session.endAt - session.tick)
  expect(session.self().ffa.status).toBe('boss')
  expect(session.self('b').self.role).toBe('pilot')
})

it('moves to Titan selection when the room falls below two pilots', () => {
  const session = match({ supplyInterval: 1000 })
  session.arena('b').progress.chips = 5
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
      environmentDamage(b, 'fall', 100)
      stepMatch(session)
      b.life.spawnProtectedUntil = 0
    } else impulseMovement(b.movement, vec(35))
    session.advance(age)
    session.act('a', { fire: true }, vec(0, 0, -1), useRewind ? viewTick : 0)
    session.advance(6)
    return session.self('b').self.vitals.value
  }
  expect(shot(false, 4)).toBe(100)
  expect(shot(true, 4)).toBeLessThan(100)
  expect(shot(true, MAX_REWIND_TICKS + 5)).toBe(100)
  expect(shot(true, 1, true)).toBe(100)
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
  expect(boss.ffa.bossMaxHealth).toBe(900)
  expect(boss.operators.find(player => player.id === 'a')?.role).toBe('mech')
  expect(boss.operators.filter(player => player.id !== 'a').every(player => player.role === 'pilot')).toBe(true)
  // The assault team keeps what it earned in the FFA, with gunbots docked.
  expect(session.self('b').self.drone).toMatchObject({ phase: 'docked' })
  expect(droneOf(session.arena('c'))).toMatchObject({ phase: 'docked' })
  expect(pilot.weaponControl.arsenal.slots.map(slot => slot.weapon)).toEqual(['pistol', 'smg'])
  expect(pilot.abilities.equipped).toBe('dodgeball')
  expect(pilot.vitals).toMatchObject({ max: 100, value: 100 })
  expect(session.arena('a').movement.tuning).toBe(mechMovement)
  expect(boss.ffa.supplies).toEqual([])
  expect(pilot.defense.guard.readyAt).toBe(0)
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
  expect(c.vitals.value).toBe(100)

  resetMovement(a.movement, vec(0, 0.018, 18))
  resetMovement(b.movement, vec(0, 0.018, 20))
  a.life.spawnProtectedUntil = 0
  session.act('b', { fire: true }, vec(0, 0.15, -1))
  stepMatch(session)
  expect(a.vitals.value).toBeLessThan(a.vitals.max)
  const result = session.self('b').ffa
  expect(result.bossDamage.b).toBeGreaterThan(0)
})

it('ends on boss timeout or destruction and preserves a disconnected mech as an AI takeover', () => {
  const timeout = titan({ bossMode: 'respawn', bossRespawnDuration: 0.1, supplyInterval: 1000 })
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
  const session = titan({ bossMode: 'respawn', bossRespawnDuration: 0.5, bossRespawn: 0.1, supplyInterval: 1000 }, ['a', 'b', 'c'])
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

it('eliminates pilots without respawn and resolves a mutual wipe after all hits', () => {
  const session = titan({ bossDuration: 5 }, ['a', 'b', 'c'])
  const mech = session.arena('a')
  const first = session.arena('b')
  const last = session.arena('c')
  environmentDamage(first, 'fall', first.vitals.max)
  expect(first.vitals.respawnAt).toBe(0)
  expect(session.act(first.id, { fire: true })).toBe(false)
  expect(session.self().ffa.survivors).toBe(1)
  expect(joinMatch(session, 'late')).toBe(false)

  // Both live actors have a collected swing on the same fixed tick.
  resetMovement(mech.movement, vec(0, 0.018, 27))
  resetMovement(last.movement, vec(0, 0.018, 24.5))
  mech.vitals.value = last.vitals.value = 1
  last.life.spawnProtectedUntil = 0
  session.act(mech.id, { fire: true }, vec(0, 0, -1))
  stepMatch(session)
  session.act(last.id, { meleePressed: true }, vec(0, 0.32, Math.sqrt(1 - 0.32 ** 2)))
  session.advance(1 + ticks(swordTuning.lightWindup))
  expect(mech.vitals.value).toBe(0)
  expect(last.vitals.value).toBe(0)
  expect(session.self().ffa.result?.winner).toBe('draw')
  const result = session.result
  session.advance(3)
  expect(session.result).toBe(result)
})

it('gives survival to pilots at the deadline and Titan the win on final departure', () => {
  const timed = titan({ bossDuration: 0.2 })
  timed.advance(timed.endAt - timed.tick - 1)
  expect(timed.act('a', { fire: true })).toBe(true)
  stepMatch(timed)
  const final = timed.self()
  expect(final.ffa.result?.winner).toBe('pilots')
  expect(final.events.some(record => record.tick === final.tick && record.event.type === 'action')).toBe(false)

  const departed = titan({ bossDuration: 8 })
  leaveMatch(departed, 'b')
  expect(departed.self().ffa.result?.winner).toBe('mech')
  expect(departed.bossMaxHealth).toBe(600)
})

it('sends a timed last-known position to the Titan seat only', () => {
  const session = titan({ bossDuration: 20 })
  session.advance(ticks(8))
  const snapshots = matchSnapshots(session)
  const marker = snapshots.get('a')!.ffa.survivorReveal?.[0]
  expect(marker?.id).toBe('b')
  expect(snapshots.get('b')!.ffa.survivorReveal).toBeUndefined()
  resetMovement(session.arena('b').movement, vec(5, 0.018, 25))
  stepMatch(session)
  expect(session.self().ffa.survivorReveal?.[0].position).toEqual(marker?.position)
  session.advance(ticks(1.5))
  expect(session.self().ffa.survivorReveal).toBeUndefined()
})

import { markOf } from '../../packages/shared/combat/effects'
import { descentMark } from '../../packages/shared/combat/effects'
import { launchFlight } from '../../packages/shared/combat/projectiles'
import { launcherFlight } from '../../packages/content/weapons/pilot'
import { getOperator, pickups } from '../../packages/shared/match/world'
import { stepPilot, disposeCombatWorld, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { mechMovement } from '../../packages/shared/movement/mech'
import { impulseMovement, resetMovement } from '../../packages/shared/movement/motor'
import { aimPose } from '../../packages/shared/combat/aim'
import { isDead, ticks } from '../../packages/shared/combat/rules'
import { swordTuning } from '../../packages/content/weapons/pilot'
import { disposeMatch, joinMatch, leaveMatch, startSolo, stepMatch, createMatch } from '../../packages/shared/match/world'
import { matchSnapshots } from '../../packages/shared/match/snapshots'
import { queueInput } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { scatter, supplyStates } from '../../packages/shared/match/loot'
import { setPracticeModule } from '../../packages/shared/combat/practice'
import { droneOf } from '../../packages/shared/combat/drone'
import { droneTuning, moduleSiteRespawn } from '../../packages/content/drone/modules'
import { applyDamage, environmentDamage } from '../../packages/shared/combat/damage'
import { syncLift } from '../../packages/shared/combat/lift'
import { knockdownAvailableAt, propulsionScale } from '../../packages/shared/combat/reaction'
import { restorePilot, snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { salvageRules, type SalvageRules } from '../../packages/content/match/salvage'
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

function match(rules: Partial<SalvageRules> = {}, ids = ['a', 'b']) {
  const session = testMatch({ ...salvageRules, countdown: 0, ...rules }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ids) joinMatch(session, id)
  for (const id of ids) setReady(session, id, true)
  stepMatch(session)
  return session
}

/** Starts the Titan practice battle with 'a' as the Titan, as the solo menu does with bots. */
function titan(rules: Partial<SalvageRules> = {}, ids = ['a', 'b']) {
  const session = testMatch({ ...salvageRules, supplyInterval: 1000, ...rules }, undefined, 1, 47)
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
  expect(release.supplies[0].height).toBeCloseTo(salvageRules.supplyHeight, 9)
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

it('breaks a descending capsule and awards contested chips once', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
    supplyChipsMin: 4, supplyChipsMax: 4, chipCap: 3 })
  const opened = openSupply(session)
  expect(opened.progression.some(event => event.type === 'supplyBreak')).toBe(true)
  expect(opened.ffa.deliveries[0]).toMatchObject({ id: expect.stringMatching(/^capsule-/), released: true })
  const chips = opened.ffa.pickups.filter(item => item.kind === 'chip')
  // The attacker may already stand on part of the spill.
  expect(chips.length + session.arena('a').plating.chips).toBe(4)
  const location = chips[0].position
  resetMovement(session.arena('a').movement, location)
  resetMovement(session.arena('b').movement, location)
  stepMatch(session)
  const state = session.self()
  const collected = state.ffa.ranking.reduce((total, entry) => total + entry.carried, 0)
  expect(collected).toBe(4 - state.ffa.pickups.filter(item => item.kind === 'chip').length)
  expect(collected).toBeGreaterThan(0)
  for (const entry of state.ffa.ranking) {
    expect(entry.carried).toBeLessThanOrEqual(3)
    expect(entry.banked).toBe(0)
    expect(state.operators.find(row => row.id === entry.id)?.chips).toBe(entry.carried)
  }

  const leader = state.ffa.ranking[0]
  const victim = session.arena(leader.id)
  const droppedBefore = state.ffa.pickups.filter(item => item.kind === 'chip').length
  resetMovement(victim.movement, vec(10, 0.018, 28))
  environmentDamage(victim, 'fall', 250)
  const after = session.self()
  expect(after.ffa.ranking.find(entry => entry.id === leader.id)?.carried).toBe(0)
  expect(after.ffa.pickups.filter(item => item.kind === 'chip')).toHaveLength(droppedBefore + leader.carried)
  expect(victim.vitals.value).toBe(0)
  session.advance(ticks(salvageRules.respawn) + 1)
  expect(victim.vitals.value).toBe(victim.vitals.max)
})

it('stocks module sites, mounts a module on a docked drone, restocks the site, and fills capsules with chips only', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20 })
  const initial = pickups(session)
  expect(initial.filter(loot => loot.site !== undefined).length).toBeGreaterThan(6)
  const opened = openSupply(session)
  const dropped = opened.ffa.pickups.filter(loot => !initial.some(item => item.id === loot.id))
  expect(dropped.length).toBeGreaterThanOrEqual(salvageRules.supplyChipsMin)
  expect(dropped.length).toBeLessThanOrEqual(salvageRules.supplyChipsMax)
  expect(dropped.every(loot => loot.kind === 'chip')).toBe(true)

  const a = session.arena('a')
  const item = initial.find(loot => loot.kind === 'module' && pickups(session).some(current => current.id === loot.id))!
  if (item.kind !== 'module') throw new Error('Expected a site module')
  expect(item.module).not.toBe('base')
  expect(droneOf(a)).toMatchObject({ phase: 'docked', module: 'base' })
  resetMovement(a.movement, item.position)
  stepMatch(session)
  expect(droneOf(a)).toMatchObject({ module: item.module, charge: item.charge })
  expect(session.self().self.drone).toMatchObject({ module: item.module })
  expect(pickups(session).some(loot => loot.id === item.id)).toBe(false)
  resetMovement(a.movement, vec(10, 0.018, 28))
  session.advance(ticks(moduleSiteRespawn))
  expect(pickups(session).find(loot => loot.site === item.site)?.id).toBeGreaterThan(item.id)
})




it('replicates the Grapple anchor while held and releases once when the key goes up', () => {
  const session = match({ supplyInterval: 1000 })
  const pilot = session.arena('a')
  resetMovement(pilot.movement, vec(4, 0.018, 38))
  const aim = unit(vec(0, -0.14, -1))
  expect(session.act('a', { grapplePressed: true, grappleHeld: true }, aim)).toBe(true)
  session.advance(2)
  const active = matchSnapshots(session)
  const tether = active.get('a')!.self.effects.tether
  expect(tether).toBeDefined()
  expect(active.get('b')!.operators.find(operator => operator.id === 'a')?.grapple).toEqual(tether)
  expect(active.get('b')!.events).toContainEqual(expect.objectContaining({ owner: 'a',
    event: expect.objectContaining({ ability: 'grapple', cue: 'cast', to: tether?.point }) }))

  expect(session.act('a', { grappleHeld: false, grappleReleased: true })).toBe(true)
  session.advance(2)
  const released = session.self('b')
  expect(released.operators.find(operator => operator.id === 'a')?.grapple).toBeUndefined()
  expect(released.events.filter(({ event }) => event.type === 'ability' && event.ability === 'grapple' && event.cue === 'release')).toHaveLength(1)
})

it('drops the mounted module with its charge and the chips on death, then respawns on the base module', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.15 })
  const a = session.arena('a')
  const b = session.arena('b')
  setPracticeModule(a, 'rail')
  droneOf(a)!.charge = 64
  a.plating.chips = 5
  resetMovement(a.movement, vec(170, -15, 13))
  const before = session.nextId
  const revision = a.life.revision
  environmentDamage(a, 'fall', 250)
  const dropped = session.self().ffa.pickups.filter(loot => loot.id > before)
  const modules = dropped.filter(loot => loot.kind === 'module')
  expect(modules).toMatchObject([{ kind: 'module', module: 'rail', charge: 64 }])
  expect(dropped.filter(loot => loot.kind === 'chip')).toHaveLength(5)
  expect(a.plating.chips).toBe(0)
  expect(droneOf(a)).toMatchObject({ module: 'base', charge: droneTuning.charge })
  resetMovement(b.movement, modules[0].position)
  stepMatch(session)
  expect(droneOf(b)).toMatchObject({ module: 'rail', charge: 64 })
  expect(queueInput(session, 'a', encodeInput(10, 0, { aim: a.look.aim,
    movement: { facing: vec(0, 0, -1), wish: vec(), jump: false, crouch: false },
    combat: { fire: false, melee: false, meleePressed: false, deployPressed: true },
  }, true, revision))).toBe(false)
  session.advance(8)
  expect(a.life.revision).toBeGreaterThan(revision)
  expect(droneOf(a)).toMatchObject({ phase: 'docked', module: 'base' })
  expect(a.vitals.value).toBe(100)
})

it('collects loose chips and a module with a deployed drone and delivers them when it docks', () => {
  const session = match({ supplyInterval: 1000 })
  const a = session.arena('a')
  resetMovement(a.movement, vec(4, 0.018, 38))
  stepMatch(session)
  session.act('a', { deployPressed: true }, unit(vec(0, -0.2, -1)))
  const drone = droneOf(a)!
  for (let tick = 0; tick < 60 && drone.phase !== 'deployed'; tick++) stepMatch(session)
  expect(drone.phase).toBe('deployed')
  const at = drone.pose.position
  for (let index = 0; index < 3; index++) scatter(session, a, at, { kind: 'chip', amount: 1 }, { reach: 0.2 })
  scatter(session, a, at, { kind: 'module', module: 'hook', charge: 40 }, { reach: 0.2 })
  for (const loot of pickups(session)) if (loot.heldFrom === 'a') loot.heldUntil = 0
  stepMatch(session)
  expect(drone.chips).toBe(3)
  expect(drone.carried).toEqual({ module: 'hook', charge: 40 })
  expect(a.plating.chips).toBe(0)
  session.act('a', { deployPressed: true })
  for (let tick = 0; tick < 90 && drone.phase !== 'docked'; tick++) stepMatch(session)
  expect(drone.phase).toBe('docked')
  expect(a.plating.chips).toBe(3)
  expect(drone).toMatchObject({ module: 'hook', charge: 40, chips: 0, carried: undefined })
  expect(session.self().progression).toContainEqual(expect.objectContaining({ type: 'chips', transfer: 'drone', count: 3 }))
})

it('ends at the time limit with the banking leader even while dead, clears combat, and starts a fresh rematch', () => {
  const session = match({ duration: 1.5, respawn: 3, supplyInterval: 1000 })
  const a = session.arena('a')
  a.progress.banked = 4
  a.plating.chips = 6
  setPracticeModule(a, 'rocket')
  session.arena('b').life.kills = 99
  session.arena('b').plating.chips = 20
  environmentDamage(a, 'fall', 250)
  expect(a.progress.banked).toBe(4)
  expect(a.plating.chips).toBe(0)
  launchFlight(a, a.movement.position, vec(0, 1), launcherFlight, { kind: 'launcher' })
  const revision = a.life.revision
  session.advance(session.endAt - session.tick)
  const finished = session.self()
  expect(finished.ffa).toMatchObject({ status: 'finished', candidate: null, result: { mode: 'salvage', winner: 'a' } })
  expect(finished.entities.filter(row => row.flight?.style.kind === 'launcher')).toHaveLength(0)
  expect(finished.self.role).toBe('pilot')
  setReady(session, 'a', true)
  setReady(session, 'b', true)
  stepMatch(session)
  const reset = session.self()
  expect(reset.ffa).toMatchObject({ round: 2, status: 'live', candidate: null })
  expect(reset.ffa.result).toBeUndefined()
  expect(reset.ffa.ranking.every(row => !row.banked && !row.carried && !row.kills && !row.deaths)).toBe(true)
  expect(reset.operators.map(row => row.id)).toEqual(['a', 'b'])
  expect(reset.self.drone).toMatchObject({ phase: 'docked', module: 'base' })
  expect(reset.self.life.revision).toBeGreaterThan(revision)
})

it('ends the round when a pilot reaches the score target or the room falls below two pilots', () => {
  const target = match({ scoreTarget: 3, supplyInterval: 1000 })
  target.arena('b').progress.banked = 2
  target.arena('a').plating.chips = 30
  stepMatch(target)
  expect(target.self().ffa.status).toBe('live')
  target.arena('b').progress.banked = 3
  stepMatch(target)
  expect(target.self().ffa).toMatchObject({ status: 'finished', result: { mode: 'salvage', winner: 'b' } })

  const departed = match({ supplyInterval: 1000 })
  departed.arena('b').progress.banked = 5
  departed.arena('b').plating.chips = 4
  const before = pickups(departed).filter(loot => loot.kind === 'chip').length
  leaveMatch(departed, 'b')
  expect(pickups(departed).filter(loot => loot.kind === 'chip')).toHaveLength(before + 4)
  expect(departed.self().ffa).toMatchObject({ status: 'finished', result: { mode: 'salvage', winner: 'a' } })
})

it('breaks exact ties reproducibly when naming the winner', () => {
  const rules = { duration: 0.1 }
  const a = match(rules, ['a', 'b', 'c'])
  const b = match(rules, ['a', 'b', 'c'])
  a.advance(6)
  b.advance(6)
  const first = a.self().ffa.ranking
  expect(first).toEqual(b.self().ffa.ranking)
  expect(a.self().ffa.result).toEqual({ mode: 'salvage', winner: first[0].id })
  expect(b.self().ffa.result).toEqual(a.self().ffa.result)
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

it('runs seeded bots through a whole round of shooting and pickups', () => {
  const session = testMatch({ ...salvageRules, duration: 8 }, { seed: 79, difficulty: 'Hard', bots: 7 })
  sessions.push(session)
  startSolo(session, 'inactive')
  session.debugBots = true
  session.advance(620)
  const { ffa, events } = session.self('inactive')
  expect(ffa.status).toBe('finished')
  expect(ffa.bots).toHaveLength(7)
  expect(events.some(({ owner, event }) => owner.startsWith('bot-') && event.type === 'shot')).toBe(true)
})

it('deploys the Titan, scales boss health, and resets the assault team at the start of the battle', () => {
  const session = testMatch({ ...salvageRules, bossDuration: 0.3, supplyInterval: 1000 }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ['a', 'b', 'c']) joinMatch(session, id)
  const pilot = session.arena('b')
  setPracticeModule(pilot, 'prism')
  pilot.vitals.value = 40
  pilot.defense.guard.readyAt = session.tick + 180
  pilot.world.entities.set(pilot.id, descentMark, { source: 'a', revision: session.arena('a').life.revision, at: session.tick + 40 })
  session.candidate = 'a'
  beginBoss(session)
  const boss = session.self()
  expect(boss.ffa.status).toBe('boss')
  expect(boss.ffa.bossMaxHealth).toBe(900)
  expect(boss.operators.find(player => player.id === 'a')?.role).toBe('mech')
  expect(boss.operators.filter(player => player.id !== 'a').every(player => player.role === 'pilot')).toBe(true)
  // The assault team starts on equal footing, with base drones docked.
  expect(session.self('b').self.drone).toMatchObject({ phase: 'docked', module: 'base' })
  expect(droneOf(session.arena('c'))).toMatchObject({ phase: 'docked', module: 'base' })
  expect(pilot.vitals).toMatchObject({ max: 100, value: 100 })
  expect(session.arena('a').movement.tuning).toBe(mechMovement)
  expect(boss.ffa.supplies).toEqual([])
  expect(pilot.defense.guard.readyAt).toBe(0)
  expect(markOf(pilot)).toBeUndefined()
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

/** Lift timing that lands at 1 s, 4 s and 7 s of a 10 s round. */
const quickLift = { duration: 10, supplyInterval: 1000,
  lift: { interval: 3, warning: 1, stay: 2, rate: 6, lastStay: 3, lastRate: 12 } }

function chipPickups(session: TestMatch) {
  return pickups(session).filter(loot => loot.kind === 'chip')
}

it('steals blade-knocked chips, spills everything else along the hit, and spills a full blade', () => {
  const session = match({ supplyInterval: 1000 })
  const a = session.arena('a')
  const b = session.arena('b')
  b.plating.chips = 10
  b.life.spawnProtectedUntil = 0
  applyDamage(session, { source: 'a', target: 'b', amount: 24, delivery: 'melee', direction: vec(1, 0, 0) })
  expect(b.vitals.value).toBe(88)
  expect(b.plating).toMatchObject({ chips: 9, wear: 4 })
  expect(a.plating.chips).toBe(1)
  expect(chipPickups(session)).toHaveLength(0)

  const at = b.movement.position
  applyDamage(session, { source: 'a', target: 'b', amount: 40, delivery: 'weapon', direction: vec(1, 0, 0) })
  expect(b.plating).toMatchObject({ chips: 6, wear: 0 })
  expect(a.plating.chips).toBe(1)
  const spilled = chipPickups(session)
  expect(spilled).toHaveLength(3)
  // A spill leans along the hit and is held back from its former carrier.
  expect(spilled.reduce((sum, loot) => sum + loot.position.x - at.x, 0) / spilled.length).toBeGreaterThan(0.6)
  expect(spilled.every(loot => loot.heldFrom === 'b')).toBe(true)
  const events = session.self().progression.filter(event => event.type === 'chips')
  expect(events).toMatchObject([
    { transfer: 'steal', source: 'a', target: 'b', count: 1 },
    { transfer: 'strip', source: 'a', target: 'b', count: 3 },
  ])

  a.plating.chips = a.plating.cap
  applyDamage(session, { source: 'a', target: 'b', amount: 32, delivery: 'melee', direction: vec(1, 0, 0) })
  expect(b.plating.chips).toBe(4)
  expect(a.plating.chips).toBe(a.plating.cap)
  expect(chipPickups(session)).toHaveLength(5)
})

it('lets a fall ignore plating so a carrier still dies off the map', () => {
  const session = match({ supplyInterval: 1000 })
  const a = session.arena('a')
  a.plating.chips = 30
  resetMovement(a.movement, vec(0, -60, 0))
  session.advance(1)
  expect(isDead(a.vitals)).toBe(true)
  expect(a.plating.chips).toBe(0)
})

it('resolves simultaneous blade steals on one target in rotating initiative without losing chips', () => {
  const totals = [0, 1].map(offset => {
    const session = match({ supplyInterval: 1000 }, ['a', 'b', 'c'])
    session.advance(offset)
    const [a, b, c] = ['a', 'b', 'c'].map(id => session.arena(id))
    resetMovement(a.movement, vec(1, 0.018, 13))
    resetMovement(c.movement, vec(1, 0.018, 10))
    resetMovement(b.movement, vec(1, 0.018, 11.5))
    b.plating.chips = 2
    b.life.spawnProtectedUntil = 0
    session.act('a', { meleePressed: true }, vec(0, 0, -1))
    session.act('c', { meleePressed: true }, vec(0, 0, 1))
    session.advance(1 + ticks(swordTuning.lightWindup))
    expect(b.vitals.value).toBeLessThan(100)
    expect(a.plating.chips + c.plating.chips + b.plating.chips + chipPickups(session).length).toBe(2)
    expect(chipPickups(session)).toHaveLength(0)
    return [a.plating.chips, c.plating.chips]
  })
  // The plating breaks on the second blade either way; which attacker that is follows the initiative order.
  for (const [a, c] of totals) expect(a + c).toBe(2)
})

it('bursts a dead pilot\'s whole stack and keeps the burst from its former carrier briefly', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.1 })
  const a = session.arena('a')
  const b = session.arena('b')
  b.plating.chips = 12
  resetMovement(b.movement, vec(1, 0.018, 11.5))
  session.execute('a', 'b')
  const burst = chipPickups(session)
  expect(burst.length + a.plating.chips).toBe(12)
  expect(burst.every(loot => loot.heldFrom === 'b')).toBe(true)
  expect(session.self().progression).toContainEqual(expect.objectContaining({ type: 'chips', transfer: 'burst', target: 'b' }))

  resetMovement(a.movement, vec(40, 0.018, 40))
  session.advance(ticks(0.1) + 2)
  expect(isDead(b.vitals)).toBe(false)
  resetMovement(b.movement, burst[0].position)
  session.advance(1)
  expect(b.plating.chips).toBe(0)
  session.advance(ticks(salvageRules.ownChipLockout))
  resetMovement(b.movement, burst[0].position)
  session.advance(1)
  expect(b.plating.chips).toBeGreaterThan(0)
})

it('schedules Lift visits backward from the end and makes the last one longer and faster', () => {
  const session = match(quickLift)
  const start = session.tick
  const end = session.endAt
  const visits: NonNullable<TestMatch['liftVisit']>[] = []
  while (session.self().ffa.status === 'live') {
    const lift = session.liftVisit
    if (lift && !visits.some(visit => visit.id === lift.id)) visits.push({ ...lift })
    stepMatch(session)
  }
  expect(visits.map(visit => visit.landAt - start)).toEqual([60, 240, 420])
  expect(visits.map(visit => visit.departAt - visit.landAt)).toEqual([120, 120, 180])
  expect(visits.map(visit => visit.rate)).toEqual([6, 6, 12])
  expect(visits.map(visit => visit.last)).toEqual([false, false, true])
  expect(visits[2].departAt).toBe(end)
  for (let index = 1; index < visits.length; index++) expect(visits[index].pad).not.toEqual(visits[index - 1].pad)

  const full = match({ supplyInterval: 1000 })
  const lands: number[] = []
  const first = full.tick
  for (let index = 0; index < 6; index++) {
    lands.push(full.liftLandings[index] - first)
  }
  expect(full.liftVisit && full.liftVisit.landAt - first).toBe(ticks(75))
  expect([full.liftVisit!.landAt - first, ...lands.slice(0, 5)]).toEqual([75, 150, 225, 300, 375, 450].map(ticks))
})

it('banks carried chips at the Lift rate only while standing on the landed deck', () => {
  const session = match(quickLift)
  const a = session.arena('a')
  const lift = session.liftVisit!
  a.plating.chips = 9
  a.plating.wear = 3
  const deck = plus(lift.pad, vec(0, 0.92, 0))
  resetMovement(a.movement, deck)
  session.advance(lift.landAt - session.tick - 1)
  expect(a.progress.banked).toBe(0)
  session.advance(1)
  expect(session.lift?.deck).toBeDefined()
  resetMovement(a.movement, deck)
  session.advance(30)
  expect(a.movement.grounded).toBe(true)
  expect(a.progress.banked).toBe(3)
  expect(a.plating.chips).toBe(6)

  // Stepping off discards the partial chip and stops banking.
  session.advance(5)
  resetMovement(a.movement, plus(lift.pad, vec(9, 0.018, 0)))
  session.advance(25)
  const offDeck = a.progress.banked
  expect(offDeck).toBe(3)
  resetMovement(a.movement, deck)
  session.advance(9)
  expect(a.progress.banked).toBe(offDeck)
  session.advance(1)
  expect(a.progress.banked).toBe(offDeck + 1)
  session.advance(lift.departAt - session.tick)
  expect(session.lift?.deck).toBeUndefined()
  const banked = a.progress.banked
  session.advance(30)
  expect(a.progress.banked).toBe(banked)
  expect(session.self().ffa.ranking[0]).toMatchObject({ id: 'a', banked, carried: a.plating.chips })
  expect(session.self().progression.filter(event => event.type === 'chips' && event.transfer === 'bank')).toHaveLength(0)
})

it('lifts pilots and loot caught under a landing deck and replicates the deck to prediction', () => {
  const session = match(quickLift)
  const a = session.arena('a')
  const lift = session.liftVisit!
  resetMovement(a.movement, plus(lift.pad, vec(0.5, 0.018, 0.5)))
  scatter(session, a, plus(lift.pad, vec(1, 0, -1)), { kind: 'chip', amount: 1 })
  const loot = chipPickups(session).at(-1)!
  session.advance(lift.landAt - session.tick)
  expect(a.movement.position.y).toBeGreaterThan(lift.pad.y + 0.85)
  expect(loot.position.y).toBeGreaterThan(lift.pad.y + 0.9)
  session.advance(3)
  expect(a.movement.grounded).toBe(true)

  const snapshot = session.self()
  expect(snapshot.ffa.lift).toEqual(lift)
  const local = spawnPilot(createCombatWorld(sluiceSolids, { prediction: true }), a.movement.position)
  try {
    restorePilot(local, snapshot.self)
    syncLift(local.world, snapshot.tick, snapshot.ffa.lift)
    const idle: ArenaInput = { aim: a.look.aim, movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
      combat: { fire: false, melee: false, meleePressed: false } }
    for (let index = 0; index < 20; index++) stepPilot(local, idle)
    expect(local.movement.grounded).toBe(true)
    expect(local.movement.position.y).toBeCloseTo(a.movement.position.y, 2)
    while (local.world.tick < lift.departAt) stepPilot(local, idle)
    expect(local.world.lift?.deck).toBeUndefined()
  } finally { disposeCombatWorld(local.world) }

  session.advance(lift.departAt - session.tick)
  expect(loot.position.y).toBeCloseTo(lift.pad.y + 0.12, 3)
})

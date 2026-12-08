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
import { queueInput, queuePurchase } from '../../packages/shared/match/commands'
import { setReady } from '../../packages/shared/match/round'
import { scatter, supplyStates } from '../../packages/shared/match/loot'
import { enqueueCard, weaponCard } from '../../packages/shared/combat/pilot'
import { setPracticeCards } from '../../packages/shared/combat/practice'
import { installModification } from '../../packages/shared/combat/modifications'
import { cardPickupRefillSeconds, equipment } from '../../packages/content/combat/equipment'
import { environmentDamage } from '../../packages/shared/combat/damage'
import { knockdownAvailableAt, propulsionScale } from '../../packages/shared/combat/reaction'
import { restorePilot, snapshotPilot } from '../../packages/shared/combat/combat-snapshot'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { ffaRules } from '../../packages/shared/match/ffa'
import { minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { decodeInput, encodeInput, MAX_REWIND_TICKS, type ShopItem } from '../../packages/shared/match/protocol'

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
        combat: { fire: false, reload: false, melee: false, meleePressed: false, cardId: arena.weaponControl.arsenal.selected || undefined, ...combat },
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

function match(rules: Partial<typeof ffaRules> = {}, ids = ['a', 'b']) {
  const session = testMatch({ ...ffaRules, countdown: 0, ...rules }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ids) joinMatch(session, id)
  for (const id of ids) setReady(session, id, true)
  stepMatch(session)
  return session
}

function openSupply(session: TestMatch) {
  session.advance(16)
  const supply = session.self().ffa.supplies[0]
  expect(supply).toBeDefined()
  const attacker = session.arena('a')
  attacker.weaponControl.arsenal.selected = 0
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
  expect(release.supplies).toMatchObject([{ id: inbound.id, position: inbound.release, height: ffaRules.supplyHeight }])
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

it('breaks a descending capsule and awards contested chips once without adding health', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
    supplyChipsMin: 4, supplyChipsMax: 4, chipCap: 3 })
  const opened = openSupply(session)
  expect(opened.progression.some(event => event.type === 'supplyBreak')).toBe(true)
  expect(opened.ffa.deliveries[0]).toMatchObject({ id: expect.stringMatching(/^capsule-/), released: true })
  const chips = opened.ffa.pickups.filter(item => item.kind === 'chip')
  expect(chips).toHaveLength(4)
  for (const item of pickups(session)) if (item.kind === 'health') session.entities.destroy('pickup-' + item.id)
  const location = chips[0].position
  session.arena('a').vitals.value = 45
  resetMovement(session.arena('a').movement, location)
  resetMovement(session.arena('b').movement, location)
  stepMatch(session)
  const state = session.self()
  const collected = state.ffa.ranking.reduce((total, entry) => total + entry.chips, 0)
  expect(collected).toBe(4 - state.ffa.pickups.filter(item => item.kind === 'chip').length)
  expect(collected).toBeGreaterThan(0)
  for (const entry of state.ffa.ranking) {
    const player = session.arena(entry.id).vitals
    expect(entry.chips).toBeLessThanOrEqual(3)
    expect(player.max).toBe(100)
    expect(player.value).toBe(entry.id === 'a' ? 45 : 100)
  }

  const leader = state.ffa.ranking[0]
  const victim = session.arena(leader.id)
  const droppedBefore = state.ffa.pickups.filter(item => item.kind === 'chip').length
  resetMovement(victim.movement, vec(10, 0.018, 28))
  environmentDamage(victim, 'fall', 250)
  const after = session.self()
  const retained = leader.chips - Math.ceil(leader.chips / 3)
  expect(after.ffa.ranking.find(entry => entry.id === leader.id)?.chips).toBe(retained)
  expect(after.ffa.pickups.filter(item => item.kind === 'chip')).toHaveLength(droppedBefore + Math.ceil(leader.chips / 3))
  expect(victim.vitals.value).toBe(0)
  expect(victim.vitals.max).toBe(100)
  session.advance(ticks(ffaRules.respawn) + 1)
  expect(victim.vitals.value).toBe(victim.vitals.max)
})

it('replenishes stocked routes, appends past nine, and keeps capsule cards and credits public', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
    supplyHealChance: 1, supplyWeaponChance: 1 })
  const initial = pickups(session)
  expect(initial.filter(loot => loot.site !== undefined).length).toBeGreaterThan(6)
  const opened = openSupply(session)
  const dropped = opened.ffa.pickups.filter(loot => !initial.some(item => item.id === loot.id))
  expect(dropped.map(loot => loot.kind)).toEqual(expect.arrayContaining(['card', 'chip', 'credits', 'health']))

  const a = session.arena('a')
  const arsenal = a.weaponControl.arsenal
  for (let index = 0; index < 11; index++) enqueueCard(arsenal, weaponCard('revolver'), ++session.nextCardId)
  const selection = arsenal.selected
  const item = initial.find(loot => loot.kind === 'card' && pickups(session).some(current => current.id === loot.id))!
  if (item.kind !== 'card') throw new Error('Expected a route card')
  const count = arsenal.cards.length
  resetMovement(a.movement, item.position)
  stepMatch(session)
  expect(arsenal.selected).toBe(selection)
  expect(arsenal.cards.length).toBeGreaterThan(count)
  expect(arsenal.cards.find(card => card.id === item.cardId)).toMatchObject({ equipment: item.equipment, ammo: item.ammo, reserve: item.reserve })
  expect(session.self().self.weaponControl.arsenal.cards).toEqual(arsenal.cards)
  expect(pickups(session).some(loot => loot.id === item.id)).toBe(false)
  resetMovement(a.movement, vec(10, 0.018, 28))
  session.advance(ticks(cardPickupRefillSeconds))
  expect(pickups(session).find(loot => loot.site === item.site)?.id).toBeGreaterThan(item.id)
})

it('validates shop orders and spawns the exact confirmed purchase order on the next life', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.5 })
  const a = session.arena('a')
  const revision = a.life.revision
  const buy = (id: number, equipment: string, life = revision) => queuePurchase(session, 'a', { id, equipment, revision: life })
  expect(buy(1, 'rifle')).toMatchObject({ ok: false, reason: 'closed' })
  a.progress.credits = 380
  environmentDamage(a, 'fall', 250)
  expect(a.progress.credits).toBe(405)
  expect(buy(1, 'rifle')).toMatchObject({ ok: false, reason: 'stale' })
  expect(buy(2, 'constructor')).toMatchObject({ ok: false, reason: 'invalid' })
  expect(buy(2, 'rifle')).toMatchObject({ ok: false, reason: 'stale' })
  expect(buy(3, 'arcShot')).toMatchObject({ ok: false, reason: 'invalid' })
  expect(buy(100, 'precision', revision - 1)).toMatchObject({ ok: false, reason: 'stale' })
  expect(buy(4, 'rifle')).toBeUndefined()
  expect(buy(4, 'smg')).toMatchObject({ ok: false, reason: 'stale' })
  expect(buy(5, 'rifle')).toBeUndefined()
  expect(buy(6, 'shotgun')).toBeUndefined()
  expect(buy(7, 'pipe')).toBeUndefined()
  stepMatch(session)
  const order = session.self()
  expect(order.shop).toEqual([
    { id: 4, revision, ok: true }, { id: 5, revision, ok: true }, { id: 6, revision, ok: true },
    { id: 7, revision, ok: false, reason: 'funds' },
  ])
  expect(order.credits).toBe(405 - 2 * equipment.rifle.price - equipment.shotgun.price)
  expect(order.nextLife).toEqual(['rifle', 'rifle', 'shotgun'])
  expect(order.self.weaponControl.arsenal.cards).toHaveLength(0)

  session.advance(a.vitals.respawnAt - session.tick - 1)
  expect(buy(8, 'smg')).toMatchObject({ ok: false, reason: 'late' })
  stepMatch(session)
  expect(a.life.revision).toBe(revision + 1)
  expect(buy(9, 'smg')).toMatchObject({ ok: false, reason: 'stale' })
  const spawn = session.self()
  expect(spawn.nextLife).toEqual([])
  expect(spawn.self.weaponControl.arsenal.cards).toMatchObject([weaponCard('rifle'), weaponCard('rifle'), weaponCard('shotgun')])
  expect(new Set(spawn.self.weaponControl.arsenal.cards.map(card => card.id)).size).toBe(3)
  expect(spawn.self.weaponControl.arsenal.selected).toBe(spawn.self.weaponControl.arsenal.cards[0].id)
})

it('commits mod installs, upgrades and replacements once against the quoted socket and price', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.5 })
  const a = session.arena('a')
  const revision = a.life.revision
  environmentDamage(a, 'fall', 250)
  a.progress.credits = 575
  a.movement.rocket.fuel = 40
  const order = (id: number, item: ShopItem) => queuePurchase(session, 'a', { id, revision, ...item })
  const chassis = { kind: 'hardware', modification: 'chassis', socket: 0, incumbent: null, price: 100 } as const
  const reservoir = { kind: 'hardware', modification: 'reservoir', socket: 1, incumbent: null, price: 100 } as const
  const reclaimer = { kind: 'firmware', modification: 'reclaimer', socket: 0, incumbent: null, price: 125 } as const
  order(1, chassis)
  order(2, chassis)
  order(3, { ...chassis, incumbent: 'chassis/1', price: 100 })
  order(4, { ...chassis, incumbent: 'chassis/1', price: 150 })
  order(5, reservoir)
  order(6, reclaimer)
  expect(a.vitals.max).toBe(100)
  stepMatch(session)
  const purchased = session.self()
  expect(purchased.shop.map(reply => reply.ok ? 'ok' : reply.reason)).toEqual(['ok', 'stale', 'stale', 'ok', 'ok', 'ok'])
  expect(purchased.self.build).toEqual({
    hardware: [{ id: 'chassis', level: 2 }, { id: 'reservoir', level: 1 }], firmware: ['reclaimer', null],
  })
  expect(purchased.self.vitals).toMatchObject({ value: 0, max: 120 })
  expect(purchased.self.movement.rocket.fuel).toBe(40)
  expect(purchased.credits).toBe(100)

  order(7, { ...reclaimer, socket: 1 } as const)
  order(8, { ...reservoir, modification: 'capacitor', incumbent: 'chassis/2' } as const)
  order(9, { ...reservoir, modification: 'capacitor', incumbent: 'reservoir/1' } as const)
  stepMatch(session)
  const replaced = session.self()
  expect(replaced.shop.map(reply => reply.ok ? 'ok' : reply.reason)).toEqual(['invalid', 'stale', 'ok'])
  expect(replaced.credits).toBe(0)
  expect(replaced.self.build.hardware[1]).toEqual({ id: 'capacitor', level: 1 })
  session.advance(a.vitals.respawnAt - session.tick)
  expect(a.vitals).toMatchObject({ value: 120, max: 120 })
  expect(a.build.firmware).toEqual(['reclaimer', null])
  expect(a.movement.rocket.fuel).toBe(a.movement.tuning.rocket.capacity)
})

it('rejects a death order when Titan selection is due before the next respawn', () => {
  const session = match({ duration: 2, supplyInterval: 1000 })
  const a = session.arena('a')
  environmentDamage(a, 'fall', 250)
  expect(a.vitals.respawnAt).toBeGreaterThan(session.endAt)
  expect(queuePurchase(session, 'a', { id: 1, equipment: 'rifle', revision: a.life.revision }))
    .toMatchObject({ ok: false, reason: 'late' })
  expect(a.progress.credits).toBe(125)
  expect(a.nextLife).toEqual([])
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

it('drops every found card with exact ammo and stable identity, then spawns a fresh starter', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.15 })
  const a = session.arena('a')
  const b = session.arena('b')
  const arsenal = a.weaponControl.arsenal
  for (let index = 0; index < 12; index++) enqueueCard(arsenal, weaponCard('revolver'), ++session.nextCardId)
  const card = arsenal.cards[1]
  card.ammo = 3
  card.reserve = 1
  card.reloadAt = session.tick + 30
  a.progress.chips = 5
  resetMovement(a.movement, vec(170, -15, 13))
  const before = session.nextId
  const revision = a.life.revision
  environmentDamage(a, 'fall', 250)
  const dropped = session.self().ffa.pickups.filter(loot => loot.id > before)
  const equipment = dropped.filter(loot => loot.kind === 'card')
  expect(equipment).toHaveLength(12)
  const first = equipment.find(loot => loot.cardId === card.id)!
  expect(first).toMatchObject({ kind: 'card', equipment: 'revolver', ammo: 3, reserve: 1 })
  expect(dropped.filter(loot => loot.kind === 'chip')).toHaveLength(2)
  expect(a.progress.chips).toBe(3)
  expect(arsenal.cards).toHaveLength(0)
  resetMovement(b.movement, first.position)
  stepMatch(session)
  expect(b.weaponControl.arsenal.cards).toContainEqual(expect.objectContaining({
    id: card.id, equipment: 'revolver', ammo: 3, reserve: 1, reloadAt: 0,
  }))
  expect(queueInput(session, 'a', encodeInput(10, 0, { aim: a.look.aim,
    movement: { facing: vec(0, 0, -1), wish: vec(), jump: false, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false, castCard: true, cardId: card.id },
  }, true, revision))).toBe(false)
  session.advance(8)
  expect(a.life.revision).toBeGreaterThan(revision)
  expect(arsenal.cards).toMatchObject([{ equipment: 'smg', starter: true }])
  expect(a.vitals.value).toBe(100)
})

it('selects the chip leader even while dead, clears combat, and starts a fresh rematch', () => {
  const session = match({ duration: 1.5, transition: 0.3, bossDuration: 0.1, respawn: 3, supplyInterval: 0.15, supplyDescent: 0.1,
    supplyHealth: 20, supplyChipsMin: 4, supplyChipsMax: 4 })
  const a = session.arena('a')
  a.progress.chips = 4
  expect(session.self().ffa.ranking[0].chips).toBeGreaterThan(1)
  setPracticeCards(a, ['launcher'])
  installModification(a, { kind: 'hardware', modification: 'reservoir' })
  session.arena('b').life.kills = 99
  environmentDamage(a, 'fall', 250)
  launchFlight(a, a.movement.position, vec(0, 1), launcherFlight, { kind: 'launcher' })
  const revision = a.life.revision
  session.advance(session.endAt - session.tick)
  const selecting = session.self()
  expect(selecting.ffa).toMatchObject({ status: 'transition', candidate: 'a', pickups: [], supplies: [] })
  expect(selecting.entities.filter(row => row.flight?.style.kind === 'launcher')).toHaveLength(0)
  expect(selecting.self.vitals.value).toBe(selecting.ffa.bossMaxHealth)
  expect(selecting.self.role).toBe('mech')
  session.advance(25)
  expect(session.self().ffa.status).toBe('finished')
  setReady(session, 'a', true)
  setReady(session, 'b', true)
  stepMatch(session)
  const reset = session.self()
  expect(reset.ffa).toMatchObject({ round: 2, status: 'live', candidate: null })
  expect(reset.ffa.ranking.every(row => !row.chips && !row.kills && !row.deaths)).toBe(true)
  expect(reset.operators.map(row => row.id)).toEqual(['a', 'b'])
  expect(reset.self.weaponControl.arsenal.cards).toMatchObject([{ equipment: 'smg', starter: true }])
  expect(reset.self.build.hardware).toEqual([null, null])
  expect(reset.self.life.revision).toBeGreaterThan(revision)
})

it('breaks exact ties reproducibly and replaces a disconnected nominee during selection', () => {
  const rules = { duration: 0.1, transition: 1 }
  const a = match(rules, ['a', 'b', 'c'])
  const b = match(rules, ['a', 'b', 'c'])
  a.advance(6)
  b.advance(6)
  const first = a.self().ffa.ranking
  expect(first).toEqual(b.self().ffa.ranking)
  expect(a.self().ffa.candidate).toBe(first[0].id)
  leaveMatch(a, first[0].id)
  expect(a.self(first[1].id).ffa.candidate).toBe(first[1].id)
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
    combat: { fire: false, reload: false, melee: false, meleePressed: false },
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
    stepMatch(session)
    return session.self('b').self.vitals.value
  }
  expect(shot(false, 4)).toBe(100)
  expect(shot(true, 4)).toBeLessThan(100)
  expect(shot(true, MAX_REWIND_TICKS + 5)).toBe(100)
  expect(shot(true, 1, true)).toBe(100)
})

it('runs seeded bots through the ordinary pickup and disposable-card paths', () => {
  const session = testMatch({ ...ffaRules, duration: 8, transition: 0.1, bossDuration: 2 }, { seed: 79, difficulty: 'Hard', bots: 7 })
  sessions.push(session)
  startSolo(session, 'inactive')
  session.debugBots = true
  session.advance(620)
  const { ffa, events } = session.self('inactive')
  expect(ffa.status).toBe('finished')
  expect(ffa.bots).toHaveLength(7)
  expect(ffa.ranking.filter(row => row.id.startsWith('bot-')).some(row => session.arena(row.id).weaponControl.arsenal.cardSequence > 2)).toBe(true)
  expect(events.some(({ owner, event }) => owner.startsWith('bot-') && event.type === 'shot')).toBe(true)
})

it('transforms the ranked pilot, scales boss health, and freezes progression in the finale', () => {
  const session = match({ duration: 0.05, transition: 0.1, bossDuration: 0.3, supplyInterval: 1000 }, ['a', 'b', 'c'])
  session.arena('a').life.kills = 7
  const pilot = session.arena('b')
  setPracticeCards(pilot, Array.from({ length: 11 }, () => 'revolver'))
  pilot.progress.chips = 2
  session.arena('a').progress.chips = 2
  const mirror = pilot.weaponControl.arsenal.cards[0]
  installModification(session.arena('a'), { kind: 'hardware', modification: 'reservoir' })
  installModification(pilot, { kind: 'hardware', modification: 'chassis' })
  pilot.defense.guard.readyAt = session.tick + 180
  pilot.world.entities.set(pilot.id, descentMark, { source: 'a', revision: session.arena('a').life.revision, at: session.tick + 40 })
  session.advance(4)
  expect(session.self().ffa.status).toBe('transition')
  expect(session.self().ffa.candidate).toBe('a')
  expect(session.arena('a').role).toBe('mech')
  session.advance(7)
  const boss = session.self()
  expect(boss.ffa.status).toBe('boss')
  expect(boss.ffa.bossMaxHealth).toBe(900)
  expect(boss.operators.find(player => player.id === 'a')?.role).toBe('mech')
  expect(boss.operators.filter(player => player.id !== 'a').every(player => player.role === 'pilot')).toBe(true)
  const self = session.self('b').self
  expect(self.weaponControl.arsenal.cards[0].id).toBe(mirror.id)
  expect(self.weaponControl.arsenal.cards.map(card => card.equipment)).toEqual(Array(11).fill('revolver'))
  expect(session.arena('c').weaponControl.arsenal.cards).toMatchObject([{ equipment: 'smg', starter: true }])
  expect(pilot.vitals).toMatchObject({ max: 110, value: 110 })
  expect(queuePurchase(session, 'b', { id: 1, equipment: 'rifle', revision: pilot.life.revision })).toMatchObject({ ok: false, reason: 'closed' })
  expect(session.arena('a').movement.tuning).toBe(mechMovement)
  expect(boss.ffa.supplies).toEqual([])
  expect(pilot.defense.guard.readyAt).toBe(0)
  expect(markOf(pilot)).toBeUndefined()
  expect(session.arena('b').vitals.value).toBe(session.arena('b').vitals.max)
})

it('prevents friendly damage among pilots and awards boss damage to the assault team', () => {
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 1, supplyInterval: 1000 }, ['a', 'b', 'c'])
  session.arena('a').life.kills = 7
  session.advance(8)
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
  const timeout = match({ duration: 0.05, transition: 0.05, bossMode: 'respawn', bossRespawnDuration: 0.1, supplyInterval: 1000 })
  timeout.arena('a').life.kills = 7
  timeout.advance(16)
  expect(timeout.self().ffa.result?.winner).toBe('mech')

  const destroyed = match({ duration: 0.05, transition: 0.05, bossDuration: 5, supplyInterval: 1000 })
  destroyed.arena('a').life.kills = 7
  destroyed.advance(8)
  destroyed.arena('a').vitals.value = 1
  resetMovement(destroyed.arena('b').movement, vec(0, 0.018, 20))
  resetMovement(destroyed.arena('a').movement, vec(0, 0.018, 18.5))
  destroyed.arena('a').life.spawnProtectedUntil = 0
  destroyed.act('b', { meleePressed: true }, vec(0, 0, -1))
  destroyed.advance(1 + ticks(swordTuning.lightWindup))
  expect(destroyed.self().ffa.result?.winner).toBe('pilots')

  const takeover = match({ duration: 0.05, transition: 0.05, bossDuration: 5, supplyInterval: 1000 })
  takeover.arena('a').life.kills = 7
  takeover.advance(8)
  leaveMatch(takeover, 'a')
  expect(takeover.self('b').ffa).toMatchObject({ status: 'boss', candidate: 'a' })
  expect(takeover.debugBots).toBe(false)
  stepMatch(takeover)
  expect(takeover.self('b').operators.find(player => player.id === 'a')?.role).toBe('mech')
})

it('respawns pilots during the boss phase and removes a disconnected mech from the rematch roster', () => {
  const session = match({ duration: 0.05, transition: 0.05, bossMode: 'respawn', bossRespawnDuration: 0.5, bossRespawn: 0.1, supplyInterval: 1000 }, ['a', 'b', 'c'])
  session.arena('a').life.kills = 7
  session.advance(8)
  const pilot = session.arena('b')
  pilot.vitals.value = 20
  environmentDamage(pilot, 'a', 20)
  expect(isDead(pilot.vitals)).toBe(true)
  session.advance(8)
  expect(isDead(pilot.vitals)).toBe(false)
  expect(pilot.role).toBe('pilot')
  expect(pilot.vitals.value).toBe(pilot.vitals.max)

  leaveMatch(session, 'a')
  session.advance(20)
  expect(session.self('b').ffa.status).toBe('finished')
  setReady(session, 'b', true)
  setReady(session, 'c', true)
  stepMatch(session)
  expect(session.self('b').ffa.round).toBe(2)
  expect(session.self('b').operators.map(operator => operator.id)).toEqual(['b', 'c'])
})

it('lets a full Knockdown team contest the mech and preserves a movement window after the first mark', () => {
  const pilots = ['b', 'c', 'd', 'e', 'f', 'g', 'h']
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 6, supplyInterval: 1000 }, ['a', ...pilots])
  const mech = session.arena('a')
  mech.life.kills = 7
  for (const id of pilots) setPracticeCards(session.arena(id), ['rifle'])
  session.advance(8)
  expect(session.self().ffa.status).toBe('boss')
  mech.life.spawnProtectedUntil = 0
  resetMovement(mech.movement, vec(0, 0.018, 16))
  for (const [index, id] of pilots.entries()) {
    const arena = session.arena(id)
    resetMovement(arena.movement, vec(-6 + index * 2, 0.018, 24))
    const { origin } = aimPose(arena.look.aimRig, arena.movement, arena.movement.position, arena.look.aim, 0)
    const direction = unit(minus(vec(0, 3.5, 16), origin))
    session.act(id, { castCard: true, cardId: arena.weaponControl.arsenal.cards[0].id, abilityTarget: 'a' }, direction)
  }
  stepMatch(session)
  expect(markOf(mech)).toBeDefined()
  expect(pilots.filter(id => session.arena(id).abilities.stats.casts.knockdown === 1)).toHaveLength(1)
  const impact = markOf(mech)!.at
  session.advance(impact - session.tick)
  expect(propulsionScale(mech)).toBeLessThan(1)
  session.advance(7)
  expect(propulsionScale(mech)).toBe(1)
  expect(knockdownAvailableAt(mech)).toBeGreaterThan(session.tick + 50)
  expect(session.act('a', { fire: true }, vec(0, 0, 1))).toBe(true)
  stepMatch(session)
  expect(session.self().events).toContainEqual(expect.objectContaining({ owner: 'a',
    event: expect.objectContaining({ type: 'action', action: 'strike', phase: 'windup' }) }))
})

it('eliminates pilots without respawn and resolves a mutual wipe after all hits', () => {
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 5 }, ['a', 'b', 'c'])
  session.arena('a').life.kills = 7
  session.advance(8)
  const titan = session.arena('a')
  const first = session.arena('b')
  const last = session.arena('c')
  environmentDamage(first, 'fall', first.vitals.max)
  expect(first.vitals.respawnAt).toBe(0)
  expect(session.act(first.id, { fire: true })).toBe(false)
  expect(session.self().ffa.survivors).toBe(1)
  expect(joinMatch(session, 'late')).toBe(false)

  // Both live actors have a collected swing on the same fixed tick.
  resetMovement(titan.movement, vec(0, 0.018, 27))
  resetMovement(last.movement, vec(0, 0.018, 24.5))
  titan.vitals.value = last.vitals.value = 1
  last.life.spawnProtectedUntil = 0
  session.act(titan.id, { fire: true }, vec(0, 0, -1))
  stepMatch(session)
  session.act(last.id, { meleePressed: true }, vec(0, 0.32, Math.sqrt(1 - 0.32 ** 2)))
  session.advance(1 + ticks(swordTuning.lightWindup))
  expect(titan.vitals.value).toBe(0)
  expect(last.vitals.value).toBe(0)
  expect(session.self().ffa.result?.winner).toBe('draw')
  const result = session.bossResult
  session.advance(3)
  expect(session.bossResult).toBe(result)
})

it('gives survival to pilots at the deadline and Titan the win on final departure', () => {
  const timed = match({ duration: 0.05, transition: 0.05, bossDuration: 0.2 })
  timed.arena('a').life.kills = 7
  timed.advance(8)
  timed.advance(timed.endAt - timed.tick - 1)
  expect(timed.act('a', { fire: true })).toBe(true)
  stepMatch(timed)
  const final = timed.self()
  expect(final.ffa.result?.winner).toBe('pilots')
  expect(final.events.some(record => record.tick === final.tick && record.event.type === 'action')).toBe(false)

  const departed = match({ duration: 0.05, transition: 0.05, bossDuration: 8 })
  departed.arena('a').life.kills = 7
  departed.advance(8)
  leaveMatch(departed, 'b')
  expect(departed.self().ffa.result?.winner).toBe('mech')
  expect(departed.bossMaxHealth).toBe(600)
})

it('sends a timed last-known position to the Titan seat only', () => {
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 20 })
  session.arena('a').life.kills = 7
  session.advance(8 + ticks(8))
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

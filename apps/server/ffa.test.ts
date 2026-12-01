import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { sluiceSolids } from '../../packages/content/maps/sluice'
import { abilityIds, pilotAbilities } from '../../packages/content/abilities/pilot'
import type { ArenaInput } from '../../packages/shared/combat/arena'
import { createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { ffaRules } from '../../packages/shared/match/ffa'
import { minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { decodeInput, encodeInput, MAX_REWIND_TICKS } from '../../packages/shared/match/protocol'
import { PilotFfa } from './ffa'

class TestMatch extends PilotFfa {
  arena(id: string) { return this.operators.get(id)!.arena }
  advance(ticks: number) { for (let index = 0; index < ticks; index++) this.step() }
  self(id = 'a') { return this.snapshots().get(id)! }
  sequence = 0

  act(id: string, combat: Partial<ArenaInput['combat']> = {}, direction?: Vec3, viewTick = 0) {
    const arena = this.arena(id)
    const aim = direction ? { yaw: Math.atan2(-direction.x, -direction.z), pitch: Math.asin(direction.y) - arena.recoil,
      ads: true, shoulder: 1 } : arena.aimInput
    return this.input(id, encodeInput(++this.sequence, viewTick, {
      aim,
      movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
      combat: { fire: false, reload: false, melee: false, meleePressed: false, ...combat },
    }, true, arena.revision))
  }

  execute(killer: string, victim: string) {
    const attacker = this.arena(killer)
    const target = this.arena(victim)
    attacker.movement.reset(vec(1, 0.018, 13))
    target.movement.reset(vec(1, 0.018, 11.5))
    target.player.value = 1
    target.spawnProtectedUntil = 0
    this.act(killer, { meleePressed: true }, vec(0, 0, -1))
    this.step()
    expect(target.player.dead).toBe(true)
  }
}

const sessions: TestMatch[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const session of sessions.splice(0)) session.dispose() })

function match(rules: Partial<typeof ffaRules> = {}, ids = ['a', 'b']) {
  const session = new TestMatch({ ...ffaRules, countdown: 0, ...rules }, undefined, 1, 47)
  sessions.push(session)
  for (const id of ids) session.join(id)
  for (const id of ids) session.ready(id, true)
  session.step()
  return session
}

function openSupply(session: TestMatch) {
  session.advance(16)
  const supply = session.self().ffa.supplies[0]
  expect(supply).toBeDefined()
  const attacker = session.arena('a')
  const ground = minus(supply.position, vec(0, supply.height))
  attacker.movement.reset(plus(ground, vec(0, 0.018, 3)))
  const victim = session.arena('b')
  victim.movement.reset(vec(40, 0.018, 40))
  for (let index = 0; index < 35; index++) {
    const { origin } = attacker.aimRig.pose(attacker.movement, attacker.movement.position, attacker.aimInput, attacker.recoil)
    session.act('a', { fire: true }, unit(minus(plus(ground, vec(0, 0.65)), origin)))
    session.step()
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
  const views = session.snapshots()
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
  session.arena('a').movement.reset(inbound.release)
  session.step()
  const state = session.self().ffa
  expect(state.supplies).toHaveLength(0)
  expect(state.deliveries).toEqual([{ ...inbound, time: 0 }])
})

it('breaks a descending capsule with pilot weapons and awards contested chips once, up to the health cap', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20,
    supplyChipsMin: 4, supplyChipsMax: 4, chipCap: 3 })
  const opened = openSupply(session)
  expect(opened.progression.some(event => event.type === 'supplyBreak')).toBe(true)
  expect(opened.ffa.deliveries[0]).toMatchObject({ id: 'capsule-1', released: true })
  const chips = opened.ffa.pickups.filter(item => item.kind === 'chip')
  expect(chips).toHaveLength(4)
  const location = chips[0].position
  session.arena('a').player.value = 45
  session.arena('a').movement.reset(location)
  session.arena('b').movement.reset(location)
  session.step()
  const state = session.self()
  const collected = state.ffa.ranking.reduce((total, entry) => total + entry.chips, 0)
  expect(collected).toBe(4 - state.ffa.pickups.filter(item => item.kind === 'chip').length)
  expect(collected).toBeGreaterThan(0)
  for (const entry of state.ffa.ranking) {
    const player = session.arena(entry.id).player
    expect(entry.chips).toBeLessThanOrEqual(3)
    expect(player.max).toBe(100 + entry.chips * 10)
    expect(player.value).toBe((entry.id === 'a' ? 45 : 100) + entry.chips * 10)
  }

  const leader = state.ffa.ranking[0]
  const victim = session.arena(leader.id)
  const droppedBefore = state.ffa.pickups.filter(item => item.kind === 'chip').length
  victim.movement.reset(vec(10, 0.018, 28))
  victim.environmentDamage('fall', 250)
  const after = session.self()
  const retained = leader.chips - Math.ceil(leader.chips / 3)
  expect(after.ffa.ranking.find(entry => entry.id === leader.id)?.chips).toBe(retained)
  expect(after.ffa.pickups.filter(item => item.kind === 'chip')).toHaveLength(droppedBefore + Math.ceil(leader.chips / 3))
  expect(victim.player.value).toBe(0)
  expect(victim.player.max).toBe(100 + retained * 10)
  session.advance(181)
  expect(victim.player.value).toBe(victim.player.max)
})

it('drops labeled abilities alongside guns and requires a swap command for a full loadout', () => {
  const session = match({ supplyInterval: 0.15, supplyDescent: 0.1, supplyLimit: 1, supplyHealth: 20, supplyWeaponChance: 1 })
  const a = session.arena('a')
  expect(a.abilities.slots).toEqual(['kickback', 'meteor', null, null])
  a.equipAbility('mirror')
  a.equipAbility('knockdown')
  a.setSecondary('precision')
  const opened = openSupply(session)
  const pickup = opened.ffa.pickups.find(item => item.kind === 'ability')
  expect(pickup).toBeDefined()
  expect(opened.ffa.pickups.some(item => item.kind === 'weapon')).toBe(true)
  if (!pickup || pickup.kind !== 'ability') throw new Error('Ability pickup missing')
  const loadout = abilityIds.filter(ability => ability !== pickup.ability)
  a.abilities.slots = [loadout[0], loadout[1], loadout[2], loadout[3]]
  a.movement.reset(pickup.position)
  session.step()
  expect(session.self().ffa.pickups.some(item => item.id === pickup.id)).toBe(true)
  expect(session.act('a', { abilitySlot: 2, replaceAbility: true })).toBe(true)
  session.step()
  expect(a.abilities.slots).toEqual([loadout[0], loadout[1], pickup.ability, loadout[3]])
  expect(a.arsenal.secondary?.weapon).toBe('precision')
  expect(session.self().progression).toContainEqual(expect.objectContaining({ type: 'pickup', kind: 'ability', ability: pickup.ability }))
})

it('buys abilities into empty slots during respawn and respects cooldowns, duplicates, and separate gun slots', () => {
  const session = match({ supplyInterval: 1000, startingCredits: 500, respawn: 0.18 })
  const a = session.arena('a')
  a.setSecondary('launcher')
  a.abilities.readyAt.rift = session.tick + 240
  a.environmentDamage('fall', 100)
  const revision = a.revision
  expect(session.shop('a', { id: 1, revision, ability: 'rift', slot: 4 })).toBe(false)
  expect(session.shop('a', { id: 1, revision, ability: 'rift', slot: 0 })).toBe(true)
  expect(session.shop('a', { id: 2, revision, ability: 'rift', slot: 1 })).toBe(true)
  session.step()
  const state = session.self()
  expect(state.shop).toEqual([{ id: 1, ok: true }, { id: 2, ok: false }])
  expect(state.credits).toBe(525 - pilotAbilities.rift.price)
  expect(a.abilities.slots).toEqual(['kickback', 'meteor', 'rift', null])
  expect(a.arsenal.secondary?.weapon).toBe('launcher')
  session.advance(14)
  expect(a.player.dead).toBe(false)
  expect(a.abilities.slots[2]).toBe('rift')
  expect(a.abilityRemaining('rift')).toBeGreaterThan(0)
})

it('uses death stipends, capped streak and bounty rewards, and validates shop requests by life', () => {
  const session = match({ respawn: 0.15, supplyInterval: 1000 })
  const a = session.arena('a')
  const b = session.arena('b')
  expect(session.shop('a', { id: 1, revision: a.revision, weapon: 'smg' })).toBe(false)
  for (let kill = 1; kill <= 7; kill++) {
    session.execute('a', 'b')
    const state = session.snapshots()
    const aView = state.get('a')!
    const bView = state.get('b')!
    expect(aView.ffa.ranking[0]).toMatchObject({ id: 'a', streak: kill, bounty: kill >= 3 ? Math.min(100, kill * 20) : 0 })
    expect(bView.credits).toBe(100 + kill * 25 - (kill > 1 ? 120 : 0))
    expect(aView.ffa).toEqual(bView.ffa)
    if (kill === 1) {
      const request = { id: 1, revision: b.revision, weapon: 'smg' }
      expect(session.shop('b', { ...request, weapon: 'rifle' })).toBe(false)
      expect(session.shop('b', { ...request, revision: b.revision - 1 })).toBe(false)
      expect(session.shop('b', request)).toBe(true)
      expect(session.shop('b', request)).toBe(false)
      expect(session.shop('b', { ...request, id: 2, weapon: 'launcher' })).toBe(true)
      const deadline = b.player.respawnAt
      session.step()
      expect(b.player.respawnAt).toBe(deadline)
      expect(session.self('b').shop).toEqual([{ id: 1, ok: true }, { id: 2, ok: false }])
    }
    session.advance(35)
  }
  expect(session.self().credits).toBe(100 + 350 + 250)
  expect(b.arsenal.secondary?.weapon).toBe('smg')
  session.execute('b', 'a')
  const snapshots = session.snapshots()
  expect(snapshots.get('a')!.credits).toBe(725)
  expect(snapshots.get('b')!.credits).toBe(315)
  expect(snapshots.get('a')!.ffa.ranking.find(entry => entry.id === 'a')).toMatchObject({ streak: 0, bounty: 0 })
})

it('handles deliberate weapon drops, rejects stale input and preserves an occupied secondary slot', () => {
  const session = match({ supplyInterval: 1000, respawn: 0.05 })
  const a = session.arena('a')
  const b = session.arena('b')
  a.equipSecondary('smg')
  a.movement.reset(vec(10, 0.018, 13))
  b.equipSecondary('shotgun')
  b.movement.reset(vec(10, 0.018, 13))
  session.act('a', { dropWeapon: true })
  session.step()
  const dropped = session.self().ffa.pickups[0]
  expect(dropped).toMatchObject({ kind: 'weapon', weapon: 'smg' })
  expect(a.arsenal.secondary).toBeUndefined()
  expect(b.arsenal.secondary?.weapon).toBe('shotgun')
  b.setSecondary()
  b.movement.reset(dropped.position)
  session.step()
  expect(b.arsenal.secondary?.weapon).toBe('smg')
  const revision = a.revision
  const stale = encodeInput(100, 0, {
    movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
    combat: { fire: true, reload: false, melee: false, meleePressed: false },
    aim: a.aimInput,
  }, true, revision)
  a.environmentDamage('fall', 100)
  expect(session.input('a', stale)).toBe(false)
  session.advance(5)
  expect(a.revision).toBeGreaterThan(revision)
  expect(session.input('a', stale)).toBe(false)
  expect(session.input('a', { ...stale, revision: a.revision })).toBe(true)
})

it('selects the chip leader even while dead, clears combat, and starts a fresh rematch', () => {
  const session = match({ duration: 1.5, transition: 0.3, bossDuration: 0.1, respawn: 3, supplyInterval: 0.15, supplyDescent: 0.1,
    supplyHealth: 20, supplyChipsMin: 4, supplyChipsMax: 4 })
  const opened = openSupply(session)
  const chip = opened.ffa.pickups.find(item => item.kind === 'chip')!
  const a = session.arena('a')
  a.movement.reset(chip.position)
  session.step()
  expect(session.self().ffa.ranking[0].chips).toBeGreaterThan(1)
  a.equipSecondary('launcher')
  session.arena('b').kills = 99
  a.environmentDamage('fall', 250)
  a.arsenal.projectiles.push({ id: 50, position: a.movement.position, direction: vec(0, 1), distance: 0 })
  const revision = a.revision
  session.advance(41)
  const selecting = session.self()
  expect(selecting.ffa).toMatchObject({ status: 'transition', candidate: 'a', pickups: [], supplies: [] })
  expect(selecting.self.arsenal.projectiles).toHaveLength(0)
  expect(selecting.self.vitals.value).toBe(selecting.ffa.bossMaxHealth)
  expect(selecting.self.role).toBe('mech')
  expect(session.shop('a', { id: 1, revision, weapon: 'smg' })).toBe(false)
  session.advance(25)
  expect(session.self().ffa.status).toBe('finished')
  session.ready('a', true)
  session.ready('b', true)
  session.step()
  const reset = session.self()
  expect(reset.ffa).toMatchObject({ round: 2, status: 'live', candidate: null })
  expect(reset.ffa.ranking.every(row => !row.chips && !row.kills && !row.deaths && !row.bounty)).toBe(true)
  expect(reset.operators.map(row => row.id)).toEqual(['a', 'b'])
  expect(reset.credits).toBe(100)
  expect(reset.self.arsenal.secondary).toBeUndefined()
  expect(reset.self.revision).toBeGreaterThan(revision)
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
  a.leave(first[0].id)
  expect(a.self(first[1].id).ffa.candidate).toBe(first[1].id)
})


it('acknowledges only simulated commands and replays the same pilot snapshots client-side', () => {
  const session = match({ supplyInterval: 1000 })
  const arena = session.arena('a')
  const baseline = session.self()
  const local = spawnPilot(createCombatWorld(sluiceSolids), arena.movement.position)
  local.restore(baseline.self)
  const control: ArenaInput = {
    aim: arena.aimInput,
    movement: { wish: vec(0, 0, -1), facing: vec(0, 0, -1), jump: true, boost: true, crouch: false },
    combat: { fire: false, reload: false, melee: false, meleePressed: false },
  }
  const first = encodeInput(1, 0, control, true, arena.revision)
  try {
    expect(session.input('a', { ...first, moveX: Infinity })).toBe(false)
    expect(session.input('a', { ...first, position: vec(999, 999, 999), ammo: -1 })).toBe(true)
    expect(session.input('a', first)).toBe(false)
    expect(session.self().ack).toBe(0)
    session.step()
    local.step(decodeInput(first))
    for (let sequence = 2; sequence <= 26; sequence++) {
      const command = encodeInput(sequence, 0, { ...control,
        movement: { ...control.movement, jump: false, boost: sequence < 19 } }, true, arena.revision)
      expect(session.input('a', command)).toBe(true)
      session.step()
      local.step(decodeInput(command))
    }
    const confirmed = session.self()
    expect(confirmed.ack).toBe(26)
    expect(confirmed.self).toEqual(local.snapshot())
    expect(confirmed.self.movement.rocket.fuel).toBeLessThan(100)
  } finally { local.dispose() }
})

it('rewinds recent target poses and rejects shots into a previous life', () => {
  function shot(useRewind: boolean, age: number, respawn = false) {
    const session = match({ supplyInterval: 1000, respawn: 0.02 })
    const a = session.arena('a')
    const b = session.arena('b')
    a.movement.reset(vec(0, 0.018, 30))
    b.movement.reset(vec(0.67, 0.018, 23))
    session.step()
    const viewTick = session.tick
    if (respawn) {
      b.environmentDamage('fall', 100)
      session.step()
      b.spawnProtectedUntil = 0
    } else b.movement.impulse(vec(35))
    session.advance(age)
    session.act('a', { fire: true }, vec(0, 0, -1), useRewind ? viewTick : 0)
    session.step()
    return session.self('b').self.vitals.value
  }
  expect(shot(false, 4)).toBe(100)
  expect(shot(true, 4)).toBeLessThan(100)
  expect(shot(true, MAX_REWIND_TICKS + 5)).toBe(100)
  expect(shot(true, 1, true)).toBe(100)
})

it('runs seven competing bots with real fights, capsule loot and purchased weapons', () => {
  const botAbilities = new Set<string>()
  for (const [seed, difficulty] of [[37, 'Easy'], [44, 'Normal'], [79, 'Hard']] as const) {
    const session = new TestMatch({ ...ffaRules, duration: 90, transition: 0.1, bossDuration: 3 }, { seed, difficulty, bots: 7 })
    sessions.push(session)
    session.startSolo('inactive')
    session.debugBots = true
    session.advance(5660)
    const { ffa: end, events } = session.self('inactive')
    expect(end.status).toBe('finished')
    expect(end.bots).toHaveLength(7)
    const bots = end.ranking.filter(row => row.id.startsWith('bot-'))
    expect(bots.filter(row => row.kills > 0).length, difficulty).toBeGreaterThanOrEqual(2)
    expect(bots.some(row => row.chips > 0), difficulty).toBe(true)
    expect(bots.some(row => session.arena(row.id).arsenal.secondary), difficulty).toBe(true)
    expect(bots.some(row => session.arena(row.id).abilities.slots.filter(Boolean).length > 2), difficulty).toBe(true)
    expect(end.candidate, difficulty).toMatch(/^bot-/)
    for (const { owner, event } of events) {
      if (owner.startsWith('bot-') && event.type === 'ability' && event.cue === 'cast') botAbilities.add(event.ability)
    }
  }
  expect(botAbilities.has('kickback')).toBe(true)
  expect(botAbilities.size).toBeGreaterThanOrEqual(4)
}, 45_000)

it('transforms the ranked pilot, scales boss health, and freezes progression in the finale', () => {
  const session = match({ duration: 0.05, transition: 0.1, bossDuration: 0.3, supplyInterval: 1000 }, ['a', 'b', 'c'])
  session.arena('a').kills = 7
  const pilot = session.arena('b')
  pilot.equipAbility('mirror')
  pilot.abilities.readyAt.kickback = session.tick + 240
  pilot.guard.readyAt = session.tick + 180
  pilot.abilities.mark = { source: 'a', revision: session.arena('a').revision, at: session.tick + 40 }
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
  expect(session.self('b').self.abilities?.slots).toContain('mirror')
  expect(pilot.abilityRemaining('kickback')).toBe(0)
  expect(pilot.guard.readyAt).toBe(0)
  expect(pilot.abilities.mark).toBeUndefined()
  expect(session.shop('b', { id: 1, revision: session.arena('b').revision, weapon: 'smg' })).toBe(false)
  expect(session.arena('b').player.value).toBe(session.arena('b').player.max)
})

it('prevents friendly damage among pilots and awards boss damage to the assault team', () => {
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 1, supplyInterval: 1000 }, ['a', 'b', 'c'])
  session.arena('a').kills = 7
  session.advance(8)
  expect(session.self().ffa.status).toBe('boss')
  const a = session.arena('a')
  const b = session.arena('b')
  const c = session.arena('c')
  b.movement.reset(vec(0, 0.018, 20))
  c.movement.reset(vec(0, 0.018, 18.5))
  c.spawnProtectedUntil = 0
  session.act('b', { meleePressed: true }, vec(0, 0, -1))
  session.step()
  expect(c.player.value).toBe(100)

  a.movement.reset(vec(0, 0.018, 18))
  b.movement.reset(vec(0, 0.018, 20))
  a.spawnProtectedUntil = 0
  session.act('b', { fire: true }, vec(0, 0.15, -1))
  session.step()
  expect(a.player.value).toBeLessThan(a.player.max)
  const result = session.self('b').ffa
  expect(result.bossDamage.b).toBeGreaterThan(0)
})

it('ends on boss timeout or destruction and preserves a disconnected mech as an AI takeover', () => {
  const timeout = match({ duration: 0.05, transition: 0.05, bossDuration: 0.1, supplyInterval: 1000 })
  timeout.arena('a').kills = 7
  timeout.advance(16)
  expect(timeout.self().ffa.result?.winner).toBe('mech')

  const destroyed = match({ duration: 0.05, transition: 0.05, bossDuration: 5, supplyInterval: 1000 })
  destroyed.arena('a').kills = 7
  destroyed.advance(8)
  destroyed.arena('a').player.value = 1
  destroyed.arena('b').movement.reset(vec(0, 0.018, 20))
  destroyed.arena('a').movement.reset(vec(0, 0.018, 18.5))
  destroyed.arena('a').spawnProtectedUntil = 0
  destroyed.act('b', { meleePressed: true }, vec(0, 0, -1))
  destroyed.step()
  expect(destroyed.self().ffa.result?.winner).toBe('pilots')

  const takeover = match({ duration: 0.05, transition: 0.05, bossDuration: 5, supplyInterval: 1000 })
  takeover.arena('a').kills = 7
  takeover.advance(8)
  takeover.leave('a')
  expect(takeover.self('b').ffa).toMatchObject({ status: 'boss', candidate: 'a' })
  expect(takeover.debugBots).toBe(false)
  takeover.step()
  expect(takeover.self('b').operators.find(player => player.id === 'a')?.role).toBe('mech')
})

it('respawns pilots during the boss phase and removes a disconnected mech from the rematch roster', () => {
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 0.5, respawn: 0.1, supplyInterval: 1000 }, ['a', 'b', 'c'])
  session.arena('a').kills = 7
  session.advance(8)
  const pilot = session.arena('b')
  pilot.player.value = 20
  pilot.environmentDamage('a', 20)
  expect(pilot.player.dead).toBe(true)
  session.advance(8)
  expect(pilot.player.dead).toBe(false)
  expect(pilot.role).toBe('pilot')
  expect(pilot.player.value).toBe(pilot.player.max)

  session.leave('a')
  session.advance(20)
  expect(session.self('b').ffa.status).toBe('finished')
  session.ready('b', true)
  session.ready('c', true)
  session.step()
  expect(session.self('b').ffa.round).toBe(2)
  expect(session.self('b').operators.map(operator => operator.id)).toEqual(['b', 'c'])
})

it('lets a full Knockdown team contest the mech and preserves a movement window after the first mark', () => {
  const pilots = ['b', 'c', 'd', 'e', 'f', 'g', 'h']
  const session = match({ duration: 0.05, transition: 0.05, bossDuration: 6, supplyInterval: 1000 }, ['a', ...pilots])
  const mech = session.arena('a')
  mech.kills = 7
  for (const id of pilots) session.arena(id).equipAbility('knockdown')
  session.advance(8)
  expect(session.self().ffa.status).toBe('boss')
  mech.spawnProtectedUntil = 0
  mech.movement.reset(vec(0, 0.018, 16))
  for (const [index, id] of pilots.entries()) {
    const arena = session.arena(id)
    arena.movement.reset(vec(-6 + index * 2, 0.018, 24))
    const { origin } = arena.aimRig.pose(arena.movement, arena.movement.position, arena.aimInput, 0)
    const direction = unit(minus(vec(0, 3.5, 16), origin))
    session.act(id, { abilitySlot: 2, abilityTarget: 'a' }, direction)
  }
  session.step()
  expect(mech.abilities.mark).toBeDefined()
  expect(pilots.filter(id => session.arena(id).abilityRemaining('knockdown') > 0)).toHaveLength(1)
  const impact = mech.abilities.mark!.at
  session.advance(impact - session.tick)
  expect(mech.propulsionScale).toBeLessThan(1)
  session.advance(7)
  expect(mech.propulsionScale).toBe(1)
  expect(mech.knockdownAvailableAt).toBeGreaterThan(session.tick + 50)
  expect(session.act('a', { fire: true }, vec(0, 0, 1))).toBe(true)
  session.step()
  expect(session.self().events).toContainEqual(expect.objectContaining({ owner: 'a',
    event: expect.objectContaining({ type: 'shot' }) }))
})

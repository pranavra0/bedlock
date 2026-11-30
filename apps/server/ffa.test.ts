import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { weaponSites } from '../../packages/content/maps/yard'
import { ffaRules } from '../../packages/shared/match/ffa'
import { vec } from '../../packages/shared/movement/math'
import { encodeInput } from '../../packages/shared/scrim/protocol'
import { PilotFfa } from './ffa'

class TestMatch extends PilotFfa {
  arena(id: string) { return this.operators.get(id)!.arena }
}

const sessions: TestMatch[] = []
beforeAll(async () => { await RAPIER.init() })
afterEach(() => { for (const session of sessions.splice(0)) session.dispose() })

const input = (sequence: number, revision: number, dropWeapon = false) => ({ ...encodeInput(sequence, 0, {
  aim: { yaw: 0, pitch: 0, ads: false, shoulder: 1 },
  movement: { wish: vec(), facing: vec(0, 0, -1), crouch: false, jump: false, dash: false },
  combat: { fire: true, reload: false, melee: false, meleePressed: false, parry: false, abilities: [], dropWeapon },
}, true), revision })

it('resolves pickup races, drops weapons, and rejects commands from an earlier life', () => {
  const session = new TestMatch({ ...ffaRules, countdown: 0, respawn: 0.05 })
  sessions.push(session)
  session.join('a')
  session.join('b')
  session.ready('a', true)
  session.ready('b', true)
  session.step()
  const players = ['a', 'b'].map(id => session.arena(id))
  const site = weaponSites[0]
  for (const arena of players) arena.movement.reset(site.position)
  session.step()
  const equipped = players.filter(arena => arena.arsenal?.secondary?.weapon === site.weapon)
  expect(equipped).toHaveLength(1)
  const [first] = equipped
  const other = players.find(arena => arena !== first)!
  const revision = first.revision
  expect(session.input(first.id, input(1, revision, true))).toBe(true)
  expect(session.input(first.id, input(1, revision, true))).toBe(false)
  session.step()
  expect(first.arsenal?.secondary).toBeUndefined()
  expect(other.arsenal?.secondary?.weapon).toBe(site.weapon)
  first.environmentDamage('fall', 100)
  for (let tick = 0; tick < 5; tick++) session.step()
  expect(first.revision).toBeGreaterThan(revision)
  expect(first.player.value).toBe(100)
  expect(session.input(first.id, input(2, revision))).toBe(false)
  expect(session.input(first.id, input(2, first.revision))).toBe(true)
})

it('completes seeded bot rounds with real combat and field pickups', () => {
  for (const [seed, difficulty] of [[37, 'Easy'], [44, 'Normal'], [79, 'Hard']] as const) {
    const session = new TestMatch({ ...ffaRules, duration: 40 }, { seed, difficulty, bots: 7 })
    sessions.push(session)
    session.startSolo('inactive')
    session.debugBots = true
    let collected = 0
    for (let tick = 0; tick < 2400; tick++) {
      session.step()
      if (tick % 90 === 0) collected += Number((session.snapshots().get('inactive')!.ffa?.pickups.length ?? 0) < 4)
    }
    const end = session.snapshots().get('inactive')!
    const bots = end.operators.filter(actor => actor.id.startsWith('bot-'))
    expect(end.ffa?.status).toBe('finished')
    expect(bots.filter(bot => bot.kills > 0).length, difficulty).toBeGreaterThanOrEqual(2)
    expect(collected, difficulty).toBeGreaterThan(0)
    expect(end.ffa?.bots).toHaveLength(7)
  }
}, 30_000)

it('resets inventory, projectiles and life revisions on a rematch while keeping the same players', () => {
  const session = new TestMatch({ ...ffaRules, duration: 0.1, countdown: 0 })
  sessions.push(session)
  session.join('a')
  session.join('b')
  session.ready('a', true)
  session.ready('b', true)
  session.step()
  session.arena('a').equipSecondary('launcher')
  session.arena('a').kills = 2
  const revision = session.arena('a').revision
  for (let tick = 0; tick < 7; tick++) session.step()
  expect(session.snapshots().get('a')?.ffa).toMatchObject({ status: 'finished', winner: 'a' })
  session.ready('a', true)
  session.ready('b', true)
  session.step()
  const state = session.snapshots().get('a')!
  expect(state.ffa).toMatchObject({ status: 'live', winner: null, round: 2 })
  expect(state.operators.map(actor => actor.id)).toEqual(['a', 'b'])
  expect(state.self.arsenal).toMatchObject({ active: 'primary', projectiles: [] })
  expect(state.self.arsenal?.secondary).toBeUndefined()
  expect(state.self.revision).toBeGreaterThan(revision)
  expect(state.self.kills).toBe(0)
})

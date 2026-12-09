import { expect, it } from 'vitest'
import { appearanceForId, defaultAppearance, randomAppearance } from '../../content/cosmetics/appearance'
import { ProfileTable, readProfiles } from './profiles'

it('validates profiles on join and forgets them on leave', () => {
  const table = new ProfileTable()
  table.join('a', { ...randomAppearance(3), hair: 'mohawk' })
  table.join('b', 'garbage')
  expect(table.get('a')?.hair).toBe(defaultAppearance.hair)
  expect(table.get('b')).toEqual(defaultAppearance)
  expect(table.leave('a')).toBe(true)
  expect(Object.keys(table.table())).toEqual(['b'])
})

it('allows outfit changes only between rounds', () => {
  const table = new ProfileTable()
  table.join('a', defaultAppearance)
  const next = randomAppearance(9)
  expect(table.change('a', next, 'live')).toBe(false)
  expect(table.change('a', next, 'boss')).toBe(false)
  expect(table.get('a')).toEqual(defaultAppearance)
  expect(table.change('a', next, 'lobby')).toBe(true)
  expect(table.get('a')).toEqual(next)
  expect(table.change('stranger', next, 'lobby')).toBe(false)
})

it('reads a broadcast table defensively', () => {
  const profiles = readProfiles({ a: randomAppearance(1), b: 7 })
  expect(profiles.get('a')).toEqual(randomAppearance(1))
  expect(profiles.get('b')).toEqual(defaultAppearance)
  expect(readProfiles(null).size).toBe(0)
})

it('gives bots a stable outfit from their ID', () => {
  expect(appearanceForId('bot-3')).toEqual(appearanceForId('bot-3'))
  expect(appearanceForId('bot-3')).not.toEqual(appearanceForId('bot-4'))
})

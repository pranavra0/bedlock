import { expect, it } from 'vitest'
import { component, Entities } from './world'

it('owns identities and typed columns, and gives each query a stable traversal', () => {
  const entities = new Entities()
  const position = component<{ x: number }>('position')
  const speed = component<{ x: number }>('speed')
  const note = component<string>('unrelated')
  for (const id of ['c', 'a', 'b']) {
    entities.create(id)
    entities.set(id, position, { x: 0 })
    entities.set(id, speed, { x: 2 })
  }
  entities.set('a', note, 'kept')
  expect(() => entities.create('a')).toThrow()
  expect(() => entities.set('missing', position, { x: 1 })).toThrow()

  const rows = entities.query(position, speed)
  expect(rows.map(([id]) => id)).toEqual(['a', 'b', 'c'])
  entities.remove('a', speed)
  entities.destroy('b')
  entities.create('d')
  entities.set('d', position, { x: 4 })
  entities.set('d', speed, { x: 1 })

  expect(rows.map(([id]) => id)).toEqual(['a', 'b', 'c'])
  for (const [, pose, velocity] of entities.query(position, speed)) pose.x += velocity.x
  expect(entities.get('a', note)).toBe('kept')
  expect(entities.get('b', position)).toBeUndefined()
  expect(entities.values(position)).toEqual([{ x: 0 }, { x: 2 }, { x: 5 }])
})

it('releases entity-owned runtime resources once on destroy or clear', () => {
  const entities = new Entities()
  const released: string[] = []
  for (const id of ['b', 'a', 'c']) {
    entities.create(id)
    entities.onDestroy(id, () => released.push(id))
  }
  expect(entities.destroy('c')).toBe(true)
  expect(entities.destroy('c')).toBe(false)
  entities.clear()
  expect(released).toEqual(['c', 'a', 'b'])
})

it('includes explicit undefined values when intersecting sparse columns', () => {
  const entities = new Entities()
  const optional = component<number | undefined>('optional')
  const label = component<string>('label')
  const priority = component<number>('priority')
  for (const id of ['c', 'b', 'a']) entities.create(id)
  entities.set('c', optional, undefined)
  entities.set('c', priority, 2)
  entities.set('b', label, 'missing value')
  entities.set('b', priority, 1)
  entities.set('a', optional, undefined)
  entities.set('a', label, 'valid')
  entities.set('a', priority, 0)

  const rows = entities.query(label, optional, priority)
  expect(rows).toEqual([['a', 'valid', undefined, 0]])
  entities.set('a', optional, 3)
  expect(rows).toEqual([['a', 'valid', undefined, 0]])
  expect(entities.query(optional, priority, label)).toEqual([['a', 3, 0, 'valid']])
})

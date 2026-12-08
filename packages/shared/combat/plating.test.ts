import { expect, it } from 'vitest'
import { absorbHit, addChips, createPlating, stripPlating } from './plating'

const tuning = { share: 0.5, perChip: 8 }

it('carries absorbed damage across partial hits until a whole chip breaks', () => {
  const plate = createPlating(tuning, 30)
  plate.chips = 3
  expect(absorbHit(plate, 9)).toEqual({ absorbed: 4.5, knocked: 0 })
  expect(absorbHit(plate, 5)).toEqual({ absorbed: 2.5, knocked: 0 })
  expect(plate).toMatchObject({ chips: 3, wear: 7 })
  expect(absorbHit(plate, 2)).toEqual({ absorbed: 1, knocked: 1 })
  expect(plate).toMatchObject({ chips: 2, wear: 0 })
  expect(absorbHit(plate, 40)).toEqual({ absorbed: 16, knocked: 2 })
  expect(plate).toMatchObject({ chips: 0, wear: 0 })
  expect(absorbHit(plate, 40)).toEqual({ absorbed: 0, knocked: 0 })
})

it('sends the rest of a hit to health when the last chip breaks mid-hit', () => {
  const plate = createPlating(tuning, 30)
  plate.chips = 1
  plate.wear = 5
  expect(absorbHit(plate, 20)).toEqual({ absorbed: 3, knocked: 1 })
  expect(plate).toMatchObject({ chips: 0, wear: 0 })
})

it('caps carried chips, returns the overflow and strips everything', () => {
  const plate = createPlating(tuning, 5)
  expect(addChips(plate, 3)).toBe(0)
  expect(addChips(plate, 4)).toBe(2)
  plate.wear = 6
  expect(stripPlating(plate)).toBe(5)
  expect(plate).toMatchObject({ chips: 0, wear: 0 })
})

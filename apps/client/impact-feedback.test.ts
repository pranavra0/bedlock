import { expect, it } from 'vitest'
import { confirmationKind, contactFor, ContactHold, impactFeedback, type Hit } from './impact-feedback'
import { vec } from '../../packages/shared/movement/math'

const hit: Hit = { type: 'hit', target: 'victim', point: vec(), amount: 7, killed: false, headshot: false, delivery: 'weapon' }

it('gives ordinary weapon hits a light hitstop and scales powerful impacts by nominal strength', () => {
  const { hitstop, finishingHold } = impactFeedback
  expect(contactFor(hit)).toMatchObject({ kind: 'light', duration: hitstop.weapon, pose: 'current', target: 'victim' })
  expect(contactFor({ ...hit, killed: true })?.duration).toBeCloseTo(hitstop.weapon + finishingHold)
  expect(confirmationKind({ ...hit, killed: true, headshot: true })).toBe('criticalKill')
  expect(contactFor({ ...hit, melee: true })).toMatchObject({ duration: hitstop.light, pose: 'light' })
  expect(contactFor({ ...hit, melee: true, heavy: true })).toMatchObject({ duration: hitstop.heavy, pose: 'heavy' })
  expect(contactFor({ ...hit, delivery: 'ability', strength: 0 })?.duration).toBe(hitstop.ability[0])
  expect(contactFor({ ...hit, delivery: 'ability', strength: 75 })?.duration).toBe(hitstop.ability[1])
  expect(contactFor({ ...hit, titan: true, strength: 160 })?.duration).toBe(hitstop.titan[1])
})

it('samples the strongest pending contact, bounds repeated holds, and resumes with leftover frame time', () => {
  const hold = new ContactHold()
  hold.request(0.035, 'reaction')
  hold.request(0.065, 'heavy')
  expect(hold.advance(0.016)).toEqual({ held: true, sample: 'heavy', elapsed: 0 })
  expect(hold.request(0.035, 'reaction')).toBe(false)
  expect(hold.advance(0.05)).toEqual({ held: true, sample: undefined, elapsed: 0 })
  const released = hold.advance(0.020)
  expect(released.held).toBe(false)
  expect(released.elapsed).toBeCloseTo(0.005)
  expect(hold.request(0.035, 'reaction')).toBe(false)
  hold.advance(0.01)
  expect(hold.request(0.035, 'reaction')).toBe(true)
  expect(hold.advance(0.016)).toEqual({ held: true, sample: 'reaction', elapsed: 0 })

  hold.clear()
  hold.request(0.035, 'reaction')
  expect(hold.advance(0.016).held).toBe(true)
  hold.clear()
  expect(hold.advance(0.016)).toMatchObject({ held: false, elapsed: 0.016 })
})

it('does not restart the accent for overlapping pellets and lets a heavy take priority', () => {
  const hold = new ContactHold()
  expect(hold.request(0.02, 'current')).toBe(true)
  expect(hold.request(0.02, 'current')).toBe(false)
  hold.advance(0.016)
  hold.advance(0.022)
  expect(hold.request(0.02, 'current')).toBe(false)
  expect(hold.request(0.095, 'heavy')).toBe(true)
  expect(hold.advance(0.016)).toMatchObject({ sample: 'heavy', held: true })
})

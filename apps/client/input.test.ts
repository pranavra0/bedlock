import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { decodeInput, encodeInput, validateInput } from '../../packages/shared/match/protocol'
import { Input, shiftHoldThresholdMs } from './input'

let input: Input
let windowEvents: EventTarget
let documentEvents: EventTarget & { pointerLockElement: unknown }
let canvas: HTMLCanvasElement

function key(code: string, down = true, repeat = false) {
  windowEvents.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code, repeat }))
}

beforeEach(() => {
  canvas = new EventTarget() as HTMLCanvasElement
  documentEvents = Object.assign(new EventTarget(), { pointerLockElement: canvas })
  windowEvents = new EventTarget()
  vi.stubGlobal('window', windowEvents)
  vi.stubGlobal('document', documentEvents)
  input = new Input(canvas, () => {}, () => {})
  documentEvents.dispatchEvent(new Event('pointerlockchange'))
})

afterEach(() => vi.unstubAllGlobals())

it('sends E as a deploy edge once across the protocol, and keeps weapon keys separate from it', () => {
  const sample = (active = true) => validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, active, 4))!
  key('KeyE')
  const packet = sample()
  expect(decodeInput(packet).combat.deployPressed).toBe(true)
  expect(decodeInput(packet, true).combat.deployPressed).toBe(false)
  key('KeyE', true, true)
  expect(decodeInput(sample()).combat.deployPressed).toBe(false)
  key('KeyE', false)
  for (const code of ['KeyG', 'KeyX', 'Digit2', 'Digit0', 'KeyR']) key(code)
  const combat = decodeInput(sample()).combat
  expect(combat).toMatchObject({ deployPressed: false, fire: false, melee: false,
    dropWeapon: true, cycleWeapon: true, reload: true, selectSlot: 1 })
  expect(Object.keys(combat)).not.toContain('castCard')
  expect(decodeInput(sample()).combat).toMatchObject({ dropWeapon: false, cycleWeapon: false, reload: false, selectSlot: undefined })
  key('KeyE')
  windowEvents.dispatchEvent(new Event('blur'))
  expect(input.sampleCombat().deployPressed).toBe(false)
})

it('keeps movement and ADS available while deploying, and sends parry as a press edge', () => {
  key('KeyE')
  key('KeyW')
  key('ShiftLeft')
  documentEvents.dispatchEvent(Object.assign(new Event('mousedown'), { button: 2 }))
  expect(input.sample()).toMatchObject({ boost: false, boostPressed: false, wish: { z: -1 } })
  expect(input.sampleAim().ads).toBe(true)
  key('KeyF')
  expect(input.sampleCombat()).toMatchObject({ parryPressed: true, deployPressed: true, melee: false, meleePressed: false })
  expect(input.sampleCombat()).toMatchObject({ parryPressed: false, deployPressed: false })
})

it('dashes on a Shift tap release and only thrusts once held past the threshold', () => {
  vi.useFakeTimers()
  try {
    key('ShiftLeft')
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(false)
    vi.advanceTimersByTime(shiftHoldThresholdMs - 1)
    key('ShiftLeft', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(true)
    expect(input.sampleCombat().dashPressed).toBe(false)

    key('ShiftRight')
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    vi.advanceTimersByTime(shiftHoldThresholdMs)
    expect(input.sample()).toMatchObject({ boost: true, boostPressed: true })
    expect(input.sample()).toMatchObject({ boost: true, boostPressed: false })
    key('ShiftRight', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

it('encodes delayed thrusters, keeps Shift sides continuous, and clears input on focus loss', () => {
  vi.useFakeTimers()
  try {
    key('ShiftLeft')
    const sample = (active = true) => validateInput(encodeInput(1, 0, {
      movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
    }, active, 4))!
    expect(decodeInput(sample()).movement).toMatchObject({ boost: false, boostPressed: false })

    key('ShiftRight')
    key('ShiftLeft', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    vi.advanceTimersByTime(shiftHoldThresholdMs)
    const engaged = sample()
    expect(decodeInput(engaged).movement).toMatchObject({ boost: true, boostPressed: true })
    expect(decodeInput(engaged, true).movement).toMatchObject({ boost: true, boostPressed: false })
    key('ShiftRight', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(false)

    key('ShiftRight')
    key('ShiftRight', false)
    expect(input.sampleCombat().dashPressed).toBe(true)
    input.clear()
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

it('samples Q as both a melee press and a hold', () => {
  key('KeyQ')
  expect(input.sampleCombat()).toMatchObject({ melee: true, meleePressed: true, parryPressed: false })
  expect(input.sampleCombat()).toMatchObject({ melee: true, meleePressed: false })
  key('KeyQ', false)
  expect(input.sampleCombat().melee).toBe(false)
  key('KeyQ')
  key('KeyQ', false)
  expect(input.sampleCombat()).toMatchObject({ melee: false, meleePressed: true })
})

it('keeps an optional dedicated dash bind edge-triggered and clears it on Escape', () => {
  expect(input.dashCode).toBeUndefined()
  key('KeyB')
  const sample = (active = true) => validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, active, 4))!
  const wire = sample()
  expect(decodeInput(wire).combat.dashPressed).toBe(false)
  expect(decodeInput(wire, true).combat.dashPressed).toBe(false)
  key('KeyB', true, true)
  expect(decodeInput(sample()).combat.dashPressed).toBe(false)
  key('KeyB', false)
  key('KeyB')
  expect(decodeInput(sample(false)).combat.dashPressed).toBe(false)
  key('KeyB', false)

  input.restoreBindings('KeyB', 'KeyN')
  expect(input.parryCode).toBe('KeyB')
  expect(input.dashCode).toBe('KeyN')
  input.restoreBindings('KeyB')
  expect(input.dashCode).toBeUndefined()
  const done = vi.fn()
  input.bind('dashCode', done)
  key('KeyB')
  key('KeyG')
  expect(done).not.toHaveBeenCalled()
  key('KeyZ')
  expect(done).toHaveBeenCalledWith('KeyZ')
  key('KeyZ', false)
  key('KeyZ')
  windowEvents.dispatchEvent(new Event('blur'))
  expect(decodeInput(sample()).combat.dashPressed).toBe(false)
  key('KeyZ')
  expect(decodeInput(sample()).combat.dashPressed).toBe(true)

  const unbind = vi.fn()
  input.bind('dashCode', unbind)
  key('Escape')
  expect(unbind).toHaveBeenCalledWith(undefined)
  expect(input.dashCode).toBeUndefined()
})

it.each([
  ['KeyQ', 'KeyV', 'KeyF', 'KeyV'],
  ['KeyP', 'KeyZ', 'KeyP', 'KeyZ'],
  ['KeyV', 'KeyV', 'KeyV', undefined],
  ['KeyX', 'KeyG', 'KeyF', undefined],
  ['KeyE', 'KeyE', 'KeyF', undefined],
])('restores saved bindings %s and %s without conflicts', (parry, dash, expectedParry, expectedDash) => {
  input.restoreBindings(parry, dash)
  expect(input.parryCode).toBe(expectedParry)
  expect(input.dashCode).toBe(expectedDash)
})

it('thrusts on Shift at once with a dedicated dash bind, and never dashes on its release', () => {
  vi.useFakeTimers()
  try {
    input.restoreBindings('KeyF', 'KeyV')
    key('ShiftLeft')
    expect(input.sample()).toMatchObject({ boost: true, boostPressed: true })
    key('ShiftLeft', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(false)
    key('KeyV')
    expect(input.sampleCombat().dashPressed).toBe(true)
    key('KeyV', false)

    input.restoreBindings('KeyF')
    key('ShiftLeft')
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(false)
    vi.advanceTimersByTime(shiftHoldThresholdMs - 1)
    key('ShiftLeft', false)
    expect(input.sampleCombat().dashPressed).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('sends direct slot selection once and cycles weapons on X or the wheel', () => {
  const sample = () => validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, true, 4))!
  key('Digit1')
  const selected = sample()
  expect(selected.selectSlot).toBe(0)
  expect(decodeInput(selected).combat.selectSlot).toBe(0)
  expect(decodeInput(selected, true).combat.selectSlot).toBeUndefined()
  expect(sample().selectSlot).toBeUndefined()
  documentEvents.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: 120 }))
  expect(decodeInput(sample()).combat.cycleWeapon).toBe(true)
  expect(validateInput({ ...selected, selectSlot: 2 })).toBeUndefined()
})

it('keeps Titan strike held while charge, slam and Overdrive are press edges', () => {
  const mouse = (button: number, down = true) =>
    documentEvents.dispatchEvent(Object.assign(new Event(down ? 'mousedown' : 'mouseup'), { button }))
  mouse(0)
  mouse(2)
  key('ControlLeft')
  key('KeyR')
  const packet = encodeInput(4, 0, { movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat() }, true, 7)
  expect(decodeInput(packet).combat).toMatchObject({
    fire: true, fireHeld: true, chargePressed: true, slamPressed: true, overdrivePressed: true,
  })
  expect(decodeInput(packet, true).combat).toMatchObject({
    fire: false, fireHeld: true, chargePressed: false, slamPressed: false, overdrivePressed: false,
  })

  mouse(2)
  key('ControlRight')
  expect(input.sampleCombat()).toMatchObject({ fireHeld: true, chargePressed: false, slamPressed: false })
  key('ControlRight', false)
  key('ControlLeft', false)
  mouse(2, false)
  key('ControlRight')
  mouse(2)
  expect(input.sampleCombat()).toMatchObject({ chargePressed: true, slamPressed: true })

  documentEvents.pointerLockElement = null
  documentEvents.dispatchEvent(new Event('pointerlockchange'))
  expect(input.sampleCombat()).toMatchObject({ fireHeld: false, chargePressed: false, slamPressed: false })
})

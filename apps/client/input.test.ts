import { enqueueCard, freshArsenal, weaponCard, type PilotCombatState } from '../../packages/shared/combat/pilot'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { decodeInput, encodeInput, validateInput } from '../../packages/shared/match/protocol'
import { Input, shiftHoldThresholdMs } from './input'

let input: Input
let arsenal: PilotCombatState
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
  arsenal = freshArsenal()
  arsenal.selected = enqueueCard(arsenal, weaponCard('shotgun')).id
  input.inventory = () => arsenal
  input.targetAt = () => 'aimed-target'
  documentEvents.dispatchEvent(new Event('pointerlockchange'))
})

afterEach(() => vi.unstubAllGlobals())

it('captures a quick tap at the release edge and sends it once across the protocol', () => {
  key('KeyG')
  expect(input.pending?.id).toBe(1)
  input.yaw = 0.5
  input.aiming = true
  key('KeyG', false)
  input.yaw = 0.8
  input.aiming = false
  const wire = validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, true, 4))!
  expect(decodeInput(wire).combat).toMatchObject({ castCard: true, cardId: 1,
    abilityAim: { yaw: 0.5, ads: true } })
  expect(decodeInput(wire, true).combat.abilityAim).toBeUndefined()
  expect(input.sampleCombat().castCard).toBeUndefined()
})

it('supports instant and toggle casting of the same active card', () => {
  arsenal.selected = enqueueCard(arsenal, weaponCard('rifle'), 8).id
  input.castMode = 'toggle'
  key('KeyG')
  key('KeyG', false)
  expect(input.sampleCombat().castCard).toBeUndefined()
  input.targetHint = 'displayed-target'
  key('KeyG')
  expect(input.sampleCombat()).toMatchObject({ castCard: true, cardId: 8, abilityTarget: 'displayed-target' })
  key('KeyG', false)
  input.castMode = 'instant'
  key('KeyG')
  expect(input.sampleCombat().castCard).toBe(true)
  key('KeyG', false)
  expect(input.sampleCombat().castCard).toBeUndefined()
})

it('sends instance-based direct selection, cycles beyond nine, and preserves pistol selection as an edge', () => {
  for (let index = 2; index <= 12; index++) enqueueCard(arsenal, weaponCard('shotgun'), index * 10)
  const sample = () => encodeInput(1, 0, { movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat() }, true, 4)
  key('Digit9')
  expect(decodeInput(sample()).combat).toMatchObject({ cardId: 1, selectCard: 90 })
  arsenal.selected = 90
  key('KeyE')
  expect(decodeInput(sample()).combat.selectCard).toBe(100)
  arsenal.selected = 100
  canvas.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { deltaY: 1 }))
  expect(decodeInput(sample()).combat.selectCard).toBe(110)
  key('Digit0')
  const packet = sample()
  expect(decodeInput(packet).combat.selectCard).toBe(0)
  expect(decodeInput(packet, true).combat.selectCard).toBeUndefined()
  expect(validateInput({ ...packet, cardId: -1 })).toBeUndefined()
  expect(validateInput({ ...packet, selectCard: -1 })).toBeUndefined()
})

it('clears pending aim on cancel, pickup, context change, focus loss and unlock', () => {
  key('KeyG')
  key('KeyX')
  key('KeyG', false)
  expect(input.sampleCombat().castCard).toBeUndefined()
  key('KeyG')
  key('Digit0')
  key('KeyG', false)
  expect(input.sampleCombat().selectCard).toBe(0)
  key('KeyG')
  input.updateCastContext('slot-changed')
  key('KeyG', false)
  expect(input.sampleCombat().castCard).toBeUndefined()
  key('KeyG')
  windowEvents.dispatchEvent(new Event('blur'))
  key('KeyG', false)
  expect(input.sampleCombat().castCard).toBeUndefined()
  key('KeyG')
  documentEvents.pointerLockElement = null
  documentEvents.dispatchEvent(new Event('pointerlockchange'))
  key('KeyG', false)
  expect(input.sampleCombat().castCard).toBeUndefined()
})

it('keeps movement and ADS available while aiming, and sends parry as a press edge', () => {
  key('KeyG')
  key('KeyW')
  key('ShiftLeft')
  documentEvents.dispatchEvent(Object.assign(new Event('mousedown'), { button: 2 }))
  expect(input.sample()).toMatchObject({ boost: false, boostPressed: true, wish: { z: -1 } })
  expect(input.sampleAim().ads).toBe(true)
  key('KeyF')
  expect(input.sampleCombat()).toMatchObject({ parryPressed: true, melee: false, meleePressed: false })
  expect(input.sampleCombat().parryPressed).toBe(false)
  expect(input.pending?.id).toBe(1)
})

it('uses a quick Shift tap to dash and engages thrusters only after the hold threshold', () => {
  vi.useFakeTimers()
  try {
    key('ShiftLeft')
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: true })
    vi.advanceTimersByTime(shiftHoldThresholdMs - 1)
    key('ShiftLeft', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    expect(input.sampleCombat().dashPressed).toBe(true)
    expect(input.sampleCombat().dashPressed).toBe(false)

    key('ShiftRight')
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: true })
    vi.advanceTimersByTime(shiftHoldThresholdMs)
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
    const pressed = sample()
    expect(decodeInput(pressed).movement).toMatchObject({ boost: false, boostPressed: true })
    expect(decodeInput(pressed, true).movement).toMatchObject({ boost: false, boostPressed: false })

    key('ShiftRight')
    key('ShiftLeft', false)
    expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
    vi.advanceTimersByTime(shiftHoldThresholdMs)
    expect(decodeInput(sample()).movement).toMatchObject({ boost: true, boostPressed: false })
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
  expect(input.cancelCode).toBe('KeyN')
  expect(input.dashCode).toBeUndefined()
  const done = vi.fn()
  input.bind('dashCode', done)
  key('KeyB')
  key('KeyT')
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
  ['KeyQ', 'KeyX', 'KeyF', 'KeyX'],
  ['KeyP', 'KeyZ', 'KeyP', 'KeyZ'],
  ['KeyX', 'KeyQ', 'KeyX', 'KeyF'],
])('restores saved bindings %s and %s without conflicts', (parry, cancel, expectedParry, expectedCancel) => {
  input.restoreBindings(parry, cancel)
  expect(input.parryCode).toBe(expectedParry)
  expect(input.cancelCode).toBe(expectedCancel)
})

it('casts Grapple on key down, sustains it across held commands, and releases on key up', () => {
  key('KeyT')
  expect(input.pending).toBeUndefined()
  const sample = () => validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, true, 4))!
  const launch = sample()
  expect(decodeInput(launch).combat).toMatchObject({ grapplePressed: true, grappleHeld: true, castCard: false })
  expect(decodeInput(launch, true).combat).toMatchObject({ grapplePressed: false, grappleHeld: true })
  input.updateCastContext('equipment changed')
  windowEvents.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyT', repeat: true }))
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: true })
  key('KeyG')
  expect(input.pending?.id).toBe(1)
  key('KeyG', false)
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: true, castCard: true, cardId: 1 })
  key('KeyT', false)
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: false, grappleReleased: true })
  key('KeyT')
  key('KeyT', false)
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: false })
  key('KeyT')
  windowEvents.dispatchEvent(new Event('blur'))
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: false, grappleReleased: true })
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

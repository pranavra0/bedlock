import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { decodeInput, encodeInput, validateInput } from '../../packages/shared/match/protocol'
import { Input } from './input'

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
  input.abilityAt = slot => slot === 0 ? 'kickback' : 'knockdown'
  input.targetAt = () => 'aimed-target'
  documentEvents.dispatchEvent(new Event('pointerlockchange'))
})

afterEach(() => vi.unstubAllGlobals())

it('captures a quick tap at the release edge and sends it once across the protocol', () => {
  key('Digit1')
  expect(input.pending?.slot).toBe(0)
  input.yaw = 0.5
  input.aiming = true
  key('Digit1', false)
  input.yaw = 0.8
  input.aiming = false
  const wire = validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, true, 4))!
  expect(decodeInput(wire).combat).toMatchObject({ abilitySlot: 0, expectedAbility: 'kickback',
    abilityAim: { yaw: 0.5, ads: true } })
  expect(decodeInput(wire, true).combat.abilityAim).toBeUndefined()
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
})

it('supports instant and toggle, superseding old aim without submitting its release', () => {
  input.castModes[1] = 'toggle'
  key('Digit1')
  key('Digit2')
  key('Digit1', false)
  key('Digit2', false)
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
  input.targetHint = 'displayed-target'
  key('Digit2')
  expect(input.sampleCombat()).toMatchObject({ abilitySlot: 1, abilityTarget: 'displayed-target' })
  input.castModes[0] = 'instant'
  key('Digit1')
  expect(input.sampleCombat().abilitySlot).toBe(0)
  key('Digit1', false)
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
})

it('clears pending aim on cancel, pickup, context change, focus loss and unlock', () => {
  key('Digit1')
  key('KeyX')
  key('Digit1', false)
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
  key('Digit1')
  key('KeyV')
  key('Digit2')
  key('Digit1', false)
  expect(input.sampleCombat()).toMatchObject({ abilitySlot: 1, replaceAbility: true })
  key('KeyV', false)
  key('Digit1')
  input.updateCastContext('slot-changed')
  key('Digit1', false)
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
  key('Digit1')
  windowEvents.dispatchEvent(new Event('blur'))
  key('Digit1', false)
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
  key('Digit1')
  documentEvents.pointerLockElement = null
  documentEvents.dispatchEvent(new Event('pointerlockchange'))
  key('Digit1', false)
  expect(input.sampleCombat().abilitySlot).toBeUndefined()
})

it('keeps movement and ADS available while aiming, and sends parry as a press edge', () => {
  key('Digit1')
  key('KeyW')
  key('ShiftLeft')
  documentEvents.dispatchEvent(Object.assign(new Event('mousedown'), { button: 2 }))
  expect(input.sample()).toMatchObject({ boost: true, wish: { z: -1 } })
  expect(input.sampleAim().ads).toBe(true)
  key('KeyF')
  expect(input.sampleCombat()).toMatchObject({ parryPressed: true, melee: false, meleePressed: false })
  expect(input.sampleCombat().parryPressed).toBe(false)
  expect(input.pending?.slot).toBe(0)
})

it('sends a single boost edge for either Shift and suppresses it on packet holds and focus loss', () => {
  key('ShiftLeft')
  const wire = validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, true, 4))!
  expect(decodeInput(wire).movement).toMatchObject({ boost: true, boostPressed: true })
  expect(decodeInput(wire, true).movement).toMatchObject({ boost: true, boostPressed: false })
  key('ShiftRight')
  key('ShiftLeft', false)
  expect(input.sample()).toMatchObject({ boost: true, boostPressed: false })
  key('ShiftRight', false)
  key('ShiftRight')
  expect(input.sample()).toMatchObject({ boost: true, boostPressed: true })
  key('ShiftRight', false)
  key('ShiftRight')
  key('ShiftRight', false)
  expect(input.sample()).toMatchObject({ boost: false, boostPressed: true })
  input.clear()
  expect(input.sample()).toMatchObject({ boost: false, boostPressed: false })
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

it('keeps dash on a fresh configurable edge through holds, autorepeat and legacy bindings', () => {
  key('KeyB')
  const sample = (active = true) => validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, active, 4))!
  const wire = sample()
  expect(decodeInput(wire).combat.dashPressed).toBe(true)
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
  expect(input.dashCode).toBe('KeyJ')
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
  expect(decodeInput(launch).combat).toMatchObject({ grapplePressed: true, grappleHeld: true, abilitySlot: undefined })
  expect(decodeInput(launch, true).combat).toMatchObject({ grapplePressed: false, grappleHeld: true })
  expect(validateInput({ ...launch, expectedAbility: 'grapple' })).toBeUndefined()
  input.updateCastContext('equipment changed')
  windowEvents.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyT', repeat: true }))
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: true })
  key('Digit4')
  expect(input.pending?.slot).toBe(3)
  key('Digit4', false)
  expect(decodeInput(sample()).combat).toMatchObject({ grapplePressed: false, grappleHeld: true, abilitySlot: 3 })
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

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { decodeInput, encodeInput, validateInput } from '../../packages/shared/match/protocol'
import { Input } from './input'

let input: Input
let windowEvents: EventTarget
let documentEvents: EventTarget & { pointerLockElement: unknown }
let canvas: HTMLCanvasElement

function key(code: string, down = true) {
  windowEvents.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code, repeat: false }))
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
  input.abilityAt = () => 'grapple'
  input.castModes[3] = 'toggle'
  expect(input.castModeFor(3, 'grapple')).toBe('sustain')
  key('Digit4')
  expect(input.pending).toBeUndefined()
  const sample = () => validateInput(encodeInput(1, 0, {
    movement: input.sample(), aim: input.sampleAim(), combat: input.sampleCombat(),
  }, true, 4))!
  const launch = sample()
  expect(decodeInput(launch).combat).toMatchObject({ grappleHeld: true, abilitySlot: 3, expectedAbility: 'grapple' })
  expect(decodeInput(launch, true).combat).toMatchObject({ grappleHeld: true, abilitySlot: undefined })
  expect(decodeInput(sample()).combat).toMatchObject({ grappleHeld: true, abilitySlot: undefined })
  key('Digit4', false)
  expect(decodeInput(sample()).combat).toMatchObject({ grappleHeld: false, grappleReleased: true, abilitySlot: undefined })
  key('Digit4')
  key('Digit4', false)
  expect(decodeInput(sample()).combat).toMatchObject({ grappleHeld: false, abilitySlot: undefined })
  key('Digit4')
  windowEvents.dispatchEvent(new Event('blur'))
  expect(decodeInput(sample()).combat).toMatchObject({ grappleHeld: false, abilitySlot: undefined })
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

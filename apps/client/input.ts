import type { MovementInput } from '../../packages/shared/movement/locomotion'
import type { CombatInput } from '../../packages/shared/combat/combat-input'
import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import { facingOf, type AimInput } from '../../packages/shared/combat/aim'

/** Without a dedicated dash bind, Shift dashes when released sooner than this, and engages thrusters once held this long. */
export const shiftHoldThresholdMs = 180
/** E sends the gunbot out to perform the equipped ability, and calls it back. */
export const deployCode = 'KeyE'
export const reloadCode = 'KeyR'
export const cycleCode = 'KeyX'
export const dropCode = 'KeyG'
/** T, or the middle mouse button, calls an orbital strike on the crosshair while a barrage is held. */
export const strikeCode = 'KeyT'
export const emoteCodes = ['Digit5', 'Digit6', 'Digit7', 'Digit8']
const slotCodes = ['Digit1', 'Digit2']
const shortcutKeys = new Set(['Tab', 'KeyY', deployCode, strikeCode, 'KeyM', 'BracketLeft', 'BracketRight', 'F2', 'F3', 'F4', cycleCode, dropCode, ...slotCodes, ...emoteCodes])

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])
export const meleeCode = 'KeyQ'
const defaultParryCode = 'KeyF'
type Binding = 'parryCode' | 'dashCode' | 'grappleCode'
const bindings: Binding[] = ['parryCode', 'dashCode', 'grappleCode']
const fixedKeys = new Set([...movementKeys, ...shortcutKeys, reloadCode, meleeCode, 'KeyC', 'KeyH'])

function isBindableLetter(code: unknown): code is string {
  return typeof code === 'string' && /^Key[A-Z]$/.test(code) && !fixedKeys.has(code)
}


export class Input {
  yaw = 0
  pitch = -0.07
  sensitivity = 1
  zoomSensitivity = 1
  shoulder = 1
  locked = false
  aiming = false
  private readonly keys = new Set<string>()
  private readonly edges = new Set<string>()
  private jump = false
  private boosting = false
  private shiftStartedAt?: number
  private dashPressed = false
  private fireHeld = false
  parryCode = defaultParryCode
  dashCode?: string
  grappleCode = 'KeyV'
  private binding?: Binding
  private onBinding?: (code: string | undefined) => void
  private selectSlot?: number

  constructor(
    public readonly canvas: HTMLCanvasElement,
    onLock: (locked: boolean) => void,
    onShortcut: (code: string) => void,
  ) {
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas
      if (this.locked && this.binding) {
        this.onBinding?.(this[this.binding])
        this.binding = this.onBinding = undefined
      }
      this.clear()
      onLock(this.locked)
    })
    window.addEventListener('blur', () => this.clear())
    canvas.addEventListener('contextmenu', event => event.preventDefault())
    document.addEventListener('mousedown', event => {
      if (!this.locked) return
      if (event.button === 0) {
        this.fireHeld = true
        this.edges.add('Mouse0')
      }
      if (event.button === 1) {
        event.preventDefault()
        this.edges.add(strikeCode)
      }
      if (event.button === 2 && !this.aiming) {
        this.aiming = true
        this.edges.add('Mouse2')
      }
    })
    document.addEventListener('mouseup', event => {
      if (event.button === 0) this.fireHeld = false
      if (event.button === 2) this.aiming = false
    })
    document.addEventListener('wheel', event => {
      if (this.locked && event.deltaY !== 0) this.edges.add('Wheel')
    }, { passive: true })
    document.addEventListener('mousemove', (event) => {
      if (!this.locked) return
      this.yaw -= event.movementX * 0.0022 * this.sensitivity * this.zoomSensitivity
      this.pitch = Math.max(-1.25, Math.min(1.15, this.pitch - event.movementY * 0.0022 * this.sensitivity * this.zoomSensitivity))
    })
    window.addEventListener('keydown', (event) => {
      if (this.binding) {
        event.preventDefault()
        const binding = this.binding
        if (event.code === 'Escape' && binding === 'dashCode') {
          this.dashCode = undefined
          this.onBinding?.(undefined)
        } else if (event.code === 'Escape') this.onBinding?.(this[binding])
        else {
          if (!isBindableLetter(event.code) || bindings.some(action => action !== binding && this[action] === event.code)) return
          this[binding] = event.code
          this.onBinding?.(event.code)
        }
        this.binding = this.onBinding = undefined
        return
      }
      if (!this.locked) return
      if (event.code === 'Escape') document.exitPointerLock()
      if (movementKeys.has(event.code) || shortcutKeys.has(event.code) || bindings.some(action => this[action] === event.code)) event.preventDefault()
      if (event.repeat) return
      if (this.dashCode && event.code === this.dashCode && this.keys.has(event.code)) return
      if ((event.code === 'ShiftLeft' || event.code === 'ShiftRight')
        && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) {
        this.shiftStartedAt = performance.now()
      }
      const slot = slotCodes.indexOf(event.code)
      if (slot >= 0) this.selectSlot = slot
      this.keys.add(event.code)
      this.edges.add(event.code)
      if (event.code === 'Space') this.jump = true
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => {
      const shiftKey = event.code === 'ShiftLeft' || event.code === 'ShiftRight'
      const wasDown = this.keys.delete(event.code)
      if (shiftKey && wasDown && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) {
        // A tap dashes on release; a hold past the threshold was thrust. A dedicated dash bind leaves Shift as pure thrust.
        if (!this.dashCode && this.shiftStartedAt !== undefined
          && performance.now() - this.shiftStartedAt < shiftHoldThresholdMs) this.dashPressed = true
        this.shiftStartedAt = undefined
      }
    })
  }

  restoreBindings(parry: unknown, dash?: unknown, grapple?: unknown) {
    this.parryCode = isBindableLetter(parry) ? parry : defaultParryCode
    const available = (code: unknown): code is string => isBindableLetter(code) && code !== this.parryCode
    this.dashCode = available(dash) ? dash : undefined
    this.grappleCode = available(grapple) && grapple !== this.dashCode ? grapple
      : ['KeyV', 'KeyB', 'KeyZ'].find(code => code !== this.parryCode && code !== this.dashCode)!
  }

  bind(action: Binding, done: (code: string | undefined) => void) {
    this.binding = action
    this.onBinding = done
  }

  get interruptEmote() {
    if (this.fireHeld || this.aiming || this.dashPressed || this.jump || this.selectSlot !== undefined) return true
    for (const code of this.keys) if (this.actionKey(code)) return true
    for (const code of this.edges) {
      if (this.actionKey(code) || code === 'Mouse0' || code === 'Wheel' || code === reloadCode
        || code === deployCode || code === cycleCode || code === dropCode || code === strikeCode) return true
    }
    return false
  }

  private actionKey(code: string) {
    return movementKeys.has(code) || code === meleeCode || code === this.parryCode || code === this.dashCode || code === this.grappleCode
  }

  sampleCombat(): CombatInput {
    const input = {
      fireHeld: this.fireHeld,
      reload: this.edges.has(reloadCode),
      cycleWeapon: this.edges.has(cycleCode) || this.edges.has('Wheel'),
      dropWeapon: this.edges.has(dropCode),
      selectSlot: this.selectSlot,
      fire: this.fireHeld || this.edges.has('Mouse0'),
      melee: this.keys.has(meleeCode),
      meleePressed: this.edges.has(meleeCode),
      deployPressed: this.edges.has(deployCode),
      forwardHeld: this.keys.has('KeyW'),
      interactPressed: this.edges.has('KeyY'),
      strikePressed: this.edges.has(strikeCode),
      parryPressed: this.edges.has(this.parryCode),
      dashPressed: this.dashPressed || Boolean(this.dashCode && this.edges.has(this.dashCode)),
      grapplePressed: this.edges.has(this.grappleCode),
      grappleHeld: this.keys.has(this.grappleCode),
    }
    this.edges.clear()
    this.dashPressed = false
    this.selectSlot = undefined
    return input
  }

  sampleAim(): AimInput {
    return { yaw: this.yaw, pitch: this.pitch, ads: this.aiming, shoulder: this.shoulder }
  }

  held(code: string) { return this.keys.has(code) }

  axes() {
    return {
      z: Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS')),
      x: Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA')),
    }
  }

  sample(): MovementInput {
    const facing = this.facing()
    const right = vec(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
    const { x: across, z: ahead } = this.axes()
    const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')
    const boost = shiftHeld && this.shiftStartedAt !== undefined
      && (this.dashCode !== undefined || performance.now() - this.shiftStartedAt >= shiftHoldThresholdMs)
    const input = {
      facing,
      wish: unit(plus(scale(facing, ahead), scale(right, across))),
      jump: this.jump,
      jumpHeld: this.keys.has('Space'),
      boost,
      boostPressed: boost && !this.boosting,
      crouch: this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
    }
    this.jump = false
    this.boosting = boost
    return input
  }

  facing() { return facingOf(this.yaw) }

  clear() {
    this.keys.clear()
    this.selectSlot = undefined
    this.jump = this.boosting = false
    this.shiftStartedAt = undefined
    this.dashPressed = false
    this.fireHeld = this.aiming = false
    this.edges.clear()
  }
}

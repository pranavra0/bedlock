import type { MovementInput } from '../../packages/shared/movement/locomotion'
import type { CombatInput } from '../../packages/shared/combat/combat-input'
import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import { facingOf, type AimInput } from '../../packages/shared/combat/aim'

export const shiftHoldThresholdMs = 180
/** E sends the drone to where the pilot aims, and calls it back. */
export const deployCode = 'KeyE'
const grappleCode = 'KeyT'
const shortcutKeys = new Set(['Tab', deployCode, 'KeyM', grappleCode, 'BracketLeft', 'BracketRight', 'F2', 'F3', 'F4'])

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])
export const meleeCode = 'KeyQ'
const defaultParryCode = 'KeyF'
type Binding = 'parryCode' | 'dashCode'
const fixedKeys = new Set([...movementKeys, ...shortcutKeys, 'KeyR', meleeCode, 'KeyC', 'KeyH'])

function isBindableLetter(code: unknown): code is string {
  return typeof code === 'string' && /^Key[A-Z]$/.test(code) && !fixedKeys.has(code)
}

const isControl = (code: string) => code === 'ControlLeft' || code === 'ControlRight'

export class Input {
  yaw = 0
  pitch = -0.07
  sensitivity = 1
  shoulder = 1
  locked = false
  aiming = false
  private readonly keys = new Set<string>()
  private readonly edges = new Set<string>()
  private jump = false
  private boostPressed = false
  private shiftStartedAt?: number
  private shiftThrustersEngaged = false
  private dashPressed = false
  private fireHeld = false
  parryCode = defaultParryCode
  dashCode?: string
  private binding?: Binding
  private onBinding?: (code: string | undefined) => void
  private grappleReleased = false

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
      if (event.button === 2 && !this.aiming) {
        this.aiming = true
        this.edges.add('Mouse2')
      }
    })
    document.addEventListener('mouseup', event => {
      if (event.button === 0) this.fireHeld = false
      if (event.button === 2) this.aiming = false
    })
    document.addEventListener('mousemove', (event) => {
      if (!this.locked) return
      this.yaw -= event.movementX * 0.0022 * this.sensitivity
      this.pitch = Math.max(-1.25, Math.min(1.15, this.pitch - event.movementY * 0.0022 * this.sensitivity))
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
          const bindings: Binding[] = ['parryCode', 'dashCode']
          if (!isBindableLetter(event.code) || bindings.some(action => action !== binding && this[action] === event.code)) return
          this[binding] = event.code
          this.onBinding?.(event.code)
        }
        this.binding = this.onBinding = undefined
        return
      }
      if (!this.locked) return
      if (event.code === 'Escape') document.exitPointerLock()
      if (movementKeys.has(event.code) || shortcutKeys.has(event.code) || event.code === this.dashCode) event.preventDefault()
      if (event.repeat) return
      if (this.dashCode && event.code === this.dashCode && this.keys.has(event.code)) return
      if ((event.code === 'ShiftLeft' || event.code === 'ShiftRight')
        && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) {
        this.shiftStartedAt = performance.now()
        this.shiftThrustersEngaged = false
        this.boostPressed = true
      }
      if (isControl(event.code) && !this.keys.has('ControlLeft') && !this.keys.has('ControlRight')) this.edges.add('Slam')
      this.keys.add(event.code)
      this.edges.add(event.code)
      if (event.code === 'Space') this.jump = true
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => {
      if (event.code === grappleCode) this.clearGrapple()
      const shiftKey = event.code === 'ShiftLeft' || event.code === 'ShiftRight'
      const wasDown = this.keys.delete(event.code)
      if (shiftKey && wasDown && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) {
        const heldFor = performance.now() - (this.shiftStartedAt ?? performance.now())
        if (!this.shiftThrustersEngaged && heldFor < shiftHoldThresholdMs) this.dashPressed = true
        this.shiftStartedAt = undefined
        this.shiftThrustersEngaged = false
      }
    })
  }

  get grappleHeld() { return this.keys.has(grappleCode) }

  clearGrapple() {
    if (this.keys.delete(grappleCode)) this.grappleReleased = true
    this.edges.delete(grappleCode)
  }

  restoreBindings(parry: unknown, dash?: unknown) {
    this.parryCode = isBindableLetter(parry) ? parry : defaultParryCode
    const available = (code: unknown): code is string => isBindableLetter(code) && code !== this.parryCode
    this.dashCode = available(dash) ? dash : undefined
  }

  bind(action: Binding, done: (code: string | undefined) => void) {
    this.binding = action
    this.onBinding = done
  }

  sampleCombat(): CombatInput {
    const input = {
      fireHeld: this.fireHeld,
      chargePressed: this.edges.has('Mouse2'),
      slamPressed: this.edges.has('Slam'),
      overdrivePressed: this.edges.has('KeyR'),
      fire: this.fireHeld || this.edges.has('Mouse0'),
      melee: this.keys.has(meleeCode),
      meleePressed: this.edges.has(meleeCode),
      deployPressed: this.edges.has(deployCode),
      parryPressed: this.edges.has(this.parryCode),
      dashPressed: this.dashPressed || Boolean(this.dashCode && this.edges.has(this.dashCode)),
      grapplePressed: this.edges.has(grappleCode),
      grappleHeld: this.grappleHeld,
      grappleReleased: this.grappleReleased,
    }
    this.edges.clear()
    this.dashPressed = false
    this.grappleReleased = false
    return input
  }

  sampleAim(): AimInput {
    return { yaw: this.yaw, pitch: this.pitch, ads: this.aiming, shoulder: this.shoulder }
  }

  sample(): MovementInput {
    const facing = this.facing()
    const right = vec(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
    const ahead = Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'))
    const across = Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA'))
    const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')
    const boost = shiftHeld && this.shiftStartedAt !== undefined
      && performance.now() - this.shiftStartedAt >= shiftHoldThresholdMs
    if (boost) this.shiftThrustersEngaged = true
    const input = {
      facing,
      wish: unit(plus(scale(facing, ahead), scale(right, across))),
      jump: this.jump,
      jumpHeld: this.keys.has('Space'),
      boost,
      boostPressed: this.boostPressed,
      crouch: this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
    }
    this.jump = this.boostPressed = false
    return input
  }

  facing() { return facingOf(this.yaw) }

  clear() {
    this.clearGrapple()
    this.keys.clear()
    this.jump = this.boostPressed = false
    this.shiftStartedAt = undefined
    this.shiftThrustersEngaged = false
    this.dashPressed = false
    this.fireHeld = this.aiming = false
    this.edges.clear()
  }
}

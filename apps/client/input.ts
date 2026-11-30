import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { MovementInput } from '../../packages/shared/movement/controller'
import type { CombatInput } from '../../packages/shared/combat/arena'
import type { AimInput } from '../../packages/shared/combat/aim'

const shortcutKeys = new Set(['Tab', 'KeyB', 'KeyE', 'KeyM', 'BracketLeft', 'BracketRight', 'F2', 'F3', 'F4'])

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
  'KeyX',
])

export class Input {
  yaw = 0
  pitch = -0.07
  sensitivity = 1
  shoulder = 1
  locked = false
  aiming = false
  pilot = false
  private readonly keys = new Set<string>()
  private jump = false
  private dash = false
  private fireHeld = false
  private firePressed = false
  private reload = false
  private meleePressed = false
  private parry = false
  private switchWeapon = false
  private dropWeapon = false
  private readonly abilities = new Set<number>()

  constructor(
    public readonly canvas: HTMLCanvasElement,
    onLock: (locked: boolean) => void,
    onShortcut: (code: string) => void,
  ) {
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas
      this.clear()
      onLock(this.locked)
    })
    window.addEventListener('blur', () => this.clear())
    canvas.addEventListener('contextmenu', event => event.preventDefault())
    document.addEventListener('mousedown', event => {
      if (!this.locked) return
      if (event.button === 0) this.fireHeld = this.firePressed = true
      if (event.button === 2) this.aiming = true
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
      if (!this.locked) return
      if (event.code === 'Escape') document.exitPointerLock()
      if (movementKeys.has(event.code) || shortcutKeys.has(event.code)) event.preventDefault()
      if (event.repeat) return
      this.keys.add(event.code)
      if (event.code === 'Space') this.jump = true
      if (event.code.startsWith('Shift')) this.dash = true
      if (event.code === 'KeyR') this.reload = true
      if (!this.pilot && event.code === 'KeyQ') this.meleePressed = true
      if (event.code === 'KeyF') {
        if (this.pilot) this.meleePressed = true
        else this.parry = true
      }
      if (this.pilot && event.code === 'KeyE') this.switchWeapon = true
      if (this.pilot && (event.code === 'KeyG' || event.code === 'Backquote')) this.dropWeapon = true
      if (/^Digit[1-3]$/.test(event.code)) this.abilities.add(Number(event.code.at(-1)) - 1)
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => this.keys.delete(event.code))
  }

  sampleCombat(): CombatInput {
    const input = {
      fire: this.fireHeld || this.firePressed,
      reload: this.reload,
      melee: this.keys.has(this.pilot ? 'KeyF' : 'KeyQ'),
      meleePressed: this.meleePressed,
      parry: this.parry,
      abilities: [...this.abilities],
      switchWeapon: this.switchWeapon,
      dropWeapon: this.dropWeapon,
    }
    this.firePressed = this.reload = this.meleePressed = this.parry = false
    this.switchWeapon = this.dropWeapon = false
    this.abilities.clear()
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
    const input = {
      facing,
      wish: unit(plus(scale(facing, ahead), scale(right, across))),
      jump: this.jump,
      jumpHeld: this.keys.has('Space'),
      dash: this.dash,
      boost: this.pilot && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')),
      crouch: this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyX'),
    }
    this.jump = false
    this.dash = false
    return input
  }

  facing() {
    return vec(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
  }

  clear() {
    this.keys.clear()
    this.jump = false
    this.dash = false
    this.fireHeld = this.firePressed = this.reload = this.meleePressed = this.parry = this.aiming = false
    this.switchWeapon = this.dropWeapon = false
    this.abilities.clear()
  }
}

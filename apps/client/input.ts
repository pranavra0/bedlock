import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { MovementInput } from '../../packages/shared/movement/controller'
import type { CombatInput } from '../../packages/shared/combat/arena'
import type { AimInput } from '../../packages/shared/combat/aim'

const abilityKeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4']
const shortcutKeys = new Set(['Tab', 'KeyE', 'KeyM', 'KeyV', ...abilityKeys, 'BracketLeft', 'BracketRight', 'F2', 'F3', 'F4'])

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight',
])

export class Input {
  yaw = 0
  pitch = -0.07
  sensitivity = 1
  shoulder = 1
  locked = false
  aiming = false
  private readonly keys = new Set<string>()
  private jump = false
  private fireHeld = false
  private firePressed = false
  private reload = false
  private meleePressed = false
  private switchWeapon = false
  private dropWeapon = false
  private abilitySlot?: number
  private replaceAbility = false
  easyCastTarget?: { slot: number; id: string }
  private abilityTarget?: string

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
      if (event.code === 'KeyR') this.reload = true
      if (event.code === 'KeyF') this.meleePressed = true
      if (event.code === 'KeyE') this.switchWeapon = true
      if (event.code === 'KeyG' || event.code === 'Backquote') this.dropWeapon = true
      const slot = abilityKeys.indexOf(event.code)
      if (slot >= 0) {
        this.abilitySlot = slot
        this.replaceAbility = this.keys.has('KeyV')
        this.abilityTarget = !this.replaceAbility && this.easyCastTarget?.slot === slot ? this.easyCastTarget.id : undefined
      }
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => this.keys.delete(event.code))
  }

  sampleCombat(): CombatInput {
    const input = {
      fire: this.fireHeld || this.firePressed,
      reload: this.reload,
      melee: this.keys.has('KeyF'),
      meleePressed: this.meleePressed,
      switchWeapon: this.switchWeapon,
      dropWeapon: this.dropWeapon,
      abilitySlot: this.abilitySlot,
      abilityTarget: this.abilityTarget,
      replaceAbility: this.replaceAbility,
    }
    this.firePressed = this.reload = this.meleePressed = false
    this.switchWeapon = this.dropWeapon = false
    this.replaceAbility = false
    this.abilityTarget = undefined
    this.abilitySlot = undefined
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
      boost: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      crouch: false,
    }
    this.jump = false
    return input
  }

  facing() {
    return vec(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
  }

  clear() {
    this.keys.clear()
    this.jump = false
    this.fireHeld = this.firePressed = this.reload = this.meleePressed = this.aiming = false
    this.switchWeapon = this.dropWeapon = false
    this.replaceAbility = false
    this.abilityTarget = this.easyCastTarget = undefined
    this.abilitySlot = undefined
  }
}

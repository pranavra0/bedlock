import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { MovementInput } from '../../packages/shared/movement/controller'

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
  'KeyX',
])

export class Input {
  yaw = 0
  pitch = -0.16
  sensitivity = 1
  locked = false
  private readonly keys = new Set<string>()
  private jump = false
  private dash = false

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
    document.addEventListener('mousemove', (event) => {
      if (!this.locked) return
      this.yaw -= event.movementX * 0.0022 * this.sensitivity
      this.pitch = Math.max(-1.25, Math.min(1.15, this.pitch - event.movementY * 0.0022 * this.sensitivity))
    })
    window.addEventListener('keydown', (event) => {
      if (!this.locked) return
      if (event.code === 'Escape') document.exitPointerLock()
      if (movementKeys.has(event.code)) event.preventDefault()
      if (event.repeat) return
      this.keys.add(event.code)
      if (event.code === 'Space') this.jump = true
      if (event.code.startsWith('Shift')) this.dash = true
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => this.keys.delete(event.code))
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
      crouch: this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyX'),
    }
    this.jump = false
    this.dash = false
    return input
  }

  facing() {
    return vec(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
  }

  aimDirection() {
    const pitchCos = Math.cos(this.pitch)
    return vec(-Math.sin(this.yaw) * pitchCos, Math.sin(this.pitch), -Math.cos(this.yaw) * pitchCos)
  }

  private clear() {
    this.keys.clear()
    this.jump = false
    this.dash = false
  }
}

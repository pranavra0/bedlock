import type { CombatInput } from '../../packages/shared/combat/combat-input'
import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { MovementInput } from '../../packages/shared/movement/controller'
import type { Ability } from '../../packages/content/abilities/pilot'
import type { AimInput } from '../../packages/shared/combat/aim'

export const castModes = ['release', 'instant', 'toggle'] as const
export type CastMode = typeof castModes[number]
type AbilityEdge = Pick<CombatInput, 'abilitySlot' | 'replaceAbility' | 'abilityTarget' | 'abilityAim' | 'expectedAbility'>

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
  parryCode = 'KeyQ'
  cancelCode = 'KeyX'
  readonly castModes: CastMode[] = abilityKeys.map(() => 'release')
  private parryPressed = false
  private readonly abilityEdges: AbilityEdge[] = []
  private binding?: 'parryCode' | 'cancelCode'
  private onBinding?: (code: string) => void
  private castContext?: string
  pending?: { slot: number; ability: Ability; mode: CastMode }
  targetHint?: string
  abilityAt: (slot: number) => Ability | null = () => null
  beforeAbility = () => {}
  targetAt: (aim: AimInput) => string | undefined = () => undefined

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
      if (this.binding) {
        event.preventDefault()
        const binding = this.binding
        if (event.code === 'Escape') this.onBinding?.(this[binding])
        else {
          const blocked = new Set([...movementKeys, ...shortcutKeys, 'KeyR', 'KeyF', 'KeyG', 'KeyC', 'KeyH', 'Backquote',
            this[binding === 'parryCode' ? 'cancelCode' : 'parryCode']])
          if (blocked.has(event.code) || !/^Key[A-Z]$/.test(event.code)) return
          this[binding] = event.code
          this.onBinding?.(event.code)
        }
        this.binding = this.onBinding = undefined
        return
      }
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
      if (event.code === this.parryCode) this.parryPressed = true
      if (event.code === this.cancelCode) this.clearAim()
      const slot = abilityKeys.indexOf(event.code)
      if (slot >= 0) this.pressAbility(slot)
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => {
      this.keys.delete(event.code)
      if (abilityKeys.includes(event.code)) this.beforeAbility()
      const pending = this.pending
      if (this.locked && pending?.mode === 'release' && abilityKeys[pending.slot] === event.code) this.commit(pending)
    })
  }

  private pressAbility(slot: number) {
    this.beforeAbility()
    if (this.keys.has('KeyV')) {
      this.clearAim()
      this.abilityEdges.push({ abilitySlot: slot, replaceAbility: true })
      return
    }
    if (this.pending?.slot === slot && this.pending.mode === 'toggle') {
      this.commit(this.pending)
      return
    }
    this.clearAim()
    const ability = this.abilityAt(slot)
    if (!ability) return
    const mode = this.castModes[slot]
    this.pending = { slot, ability, mode }
    if (mode === 'instant') this.commit(this.pending)
  }

  private commit({ slot, ability }: NonNullable<Input['pending']>) {
    const aim = this.sampleAim()
    this.abilityEdges.push({ abilitySlot: slot, expectedAbility: ability, abilityAim: aim,
      abilityTarget: ability === 'knockdown' ? this.targetHint ?? this.targetAt(aim) : undefined })
    this.clearAim()
  }

  bind(action: 'parryCode' | 'cancelCode', done: (code: string) => void) {
    this.binding = action
    this.onBinding = done
  }

  updateCastContext(context: string) {
    if (context === this.castContext) return
    this.castContext = context
    this.clearAim()
    this.abilityEdges.length = 0
  }

  clearAim() { this.pending = undefined; this.targetHint = undefined }

  sampleCombat(): CombatInput {
    const input = {
      fire: this.fireHeld || this.firePressed,
      reload: this.reload,
      melee: this.keys.has('KeyF'),
      meleePressed: this.meleePressed,
      switchWeapon: this.switchWeapon,
      dropWeapon: this.dropWeapon,
      parryPressed: this.parryPressed,
      ...this.abilityEdges.shift(),
    }
    this.firePressed = this.reload = this.meleePressed = false
    this.switchWeapon = this.dropWeapon = false
    this.parryPressed = false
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
    this.parryPressed = false
    this.abilityEdges.length = 0
    this.clearAim()
  }
}

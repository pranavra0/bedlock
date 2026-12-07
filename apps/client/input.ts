import type { MovementInput } from '../../packages/shared/movement/locomotion'
import type { CombatInput } from '../../packages/shared/combat/combat-input'
import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import type { EquippableAbility } from '../../packages/content/abilities/pilot'
import { facingOf, type AimInput } from '../../packages/shared/combat/aim'

export const castModes = ['release', 'instant', 'toggle'] as const
export type CastMode = typeof castModes[number]
type AbilityEdge = Pick<CombatInput, 'abilitySlot' | 'replaceAbility' | 'abilityTarget' | 'abilityAim' | 'expectedAbility'>

const abilityKeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4']
const grappleCode = 'KeyT'
const shortcutKeys = new Set(['Tab', 'KeyE', 'KeyM', 'KeyV', grappleCode, ...abilityKeys, 'BracketLeft', 'BracketRight', 'F2', 'F3', 'F4'])

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])
export const meleeCode = 'KeyQ'
const defaultParryCode = 'KeyF'
const defaultCancelCode = 'KeyX'
const defaultDashCode = 'KeyB'
type Binding = 'parryCode' | 'cancelCode' | 'dashCode'
const fixedKeys = new Set([...movementKeys, ...shortcutKeys, 'KeyR', meleeCode, 'KeyG', 'KeyC', 'KeyH', 'Backquote'])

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
  private fireHeld = false
  parryCode = defaultParryCode
  cancelCode = defaultCancelCode
  dashCode = defaultDashCode
  readonly castModes: CastMode[] = abilityKeys.map(() => 'release')
  private readonly abilityEdges: AbilityEdge[] = []
  private binding?: Binding
  private onBinding?: (code: string) => void
  private castContext?: string
  private grappleReleased = false
  pending?: { slot: number; ability: EquippableAbility; mode: CastMode }
  targetHint?: string
  abilityAt: (slot: number) => EquippableAbility | null = () => null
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
        if (event.code === 'Escape') this.onBinding?.(this[binding])
        else {
          const bindings: Binding[] = ['parryCode', 'cancelCode', 'dashCode']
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
      if (event.code === this.dashCode && this.keys.has(event.code)) return
      if (event.code === grappleCode) this.beforeAbility()
      if ((event.code === 'ShiftLeft' || event.code === 'ShiftRight')
        && !this.keys.has('ShiftLeft') && !this.keys.has('ShiftRight')) this.boostPressed = true
      if (isControl(event.code) && !this.keys.has('ControlLeft') && !this.keys.has('ControlRight')) this.edges.add('Slam')
      this.keys.add(event.code)
      this.edges.add(event.code)
      if (event.code === 'Space') this.jump = true
      if (event.code === this.cancelCode) this.clearAim()
      const slot = abilityKeys.indexOf(event.code)
      if (slot >= 0) this.pressAbility(slot)
      onShortcut(event.code)
    })
    window.addEventListener('keyup', (event) => {
      if (event.code === grappleCode) this.clearGrapple()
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
    const ability = this.abilityAt(slot)
    if (this.pending?.slot === slot && this.pending.mode === 'toggle') {
      this.commit(this.pending)
      return
    }
    this.clearAim()
    if (!ability) return
    const mode = this.castModes[slot]
    this.pending = { slot, ability, mode }
    if (mode === 'instant') this.commit(this.pending)
  }

  private commit({ slot, ability }: { slot: number; ability: EquippableAbility }) {
    const aim = this.sampleAim()
    this.abilityEdges.push({ abilitySlot: slot, expectedAbility: ability, abilityAim: aim,
      abilityTarget: ability === 'knockdown' ? this.targetHint ?? this.targetAt(aim) : undefined })
    this.clearAim()
  }

  get grappleHeld() { return this.keys.has(grappleCode) }

  clearGrapple() {
    if (this.keys.delete(grappleCode)) this.grappleReleased = true
    this.edges.delete(grappleCode)
  }

  restoreBindings(parry: unknown, cancel: unknown, dash?: unknown) {
    this.parryCode = isBindableLetter(parry) ? parry : defaultParryCode
    this.cancelCode = this.parryCode === defaultCancelCode ? defaultParryCode : defaultCancelCode
    if (isBindableLetter(cancel) && cancel !== this.parryCode) this.cancelCode = cancel
    const available = (code: unknown): code is string => isBindableLetter(code) && code !== this.parryCode && code !== this.cancelCode
    this.dashCode = available(dash) ? dash : [defaultDashCode, 'KeyN', 'KeyJ'].find(available)!
  }

  bind(action: Binding, done: (code: string) => void) {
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
      fireHeld: this.fireHeld,
      chargePressed: this.edges.has('Mouse2'),
      slamPressed: this.edges.has('Slam'),
      overdrivePressed: this.edges.has('KeyR'),
      fire: this.fireHeld || this.edges.has('Mouse0'),
      reload: this.edges.has('KeyR'),
      melee: this.keys.has(meleeCode),
      meleePressed: this.edges.has(meleeCode),
      switchWeapon: this.edges.has('KeyE'),
      dropWeapon: this.edges.has('KeyG') || this.edges.has('Backquote'),
      parryPressed: this.edges.has(this.parryCode),
      dashPressed: this.edges.has(this.dashCode),
      grapplePressed: this.edges.has(grappleCode),
      grappleHeld: this.grappleHeld,
      grappleReleased: this.grappleReleased,
      ...this.abilityEdges.shift(),
    }
    this.edges.clear()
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
    const input = {
      facing,
      wish: unit(plus(scale(facing, ahead), scale(right, across))),
      jump: this.jump,
      jumpHeld: this.keys.has('Space'),
      boost: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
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
    this.fireHeld = this.aiming = false
    this.edges.clear()
    this.abilityEdges.length = 0
    this.clearAim()
  }
}

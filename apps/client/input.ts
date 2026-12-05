import type { MovementInput } from '../../packages/shared/movement/locomotion'
import type { CombatInput } from '../../packages/shared/combat/combat-input'
import { plus, scale, unit, vec } from '../../packages/shared/movement/math'
import { pilotAbilities, type Ability } from '../../packages/content/abilities/pilot'
import { facingOf, type AimInput } from '../../packages/shared/combat/aim'

export const castModes = ['release', 'instant', 'toggle'] as const
export type CastMode = typeof castModes[number]
type AbilityEdge = Pick<CombatInput, 'abilitySlot' | 'replaceAbility' | 'abilityTarget' | 'abilityAim' | 'expectedAbility'>

const abilityKeys = ['Digit1', 'Digit2', 'Digit3', 'Digit4']
const shortcutKeys = new Set(['Tab', 'KeyE', 'KeyM', 'KeyV', ...abilityKeys, 'BracketLeft', 'BracketRight', 'F2', 'F3', 'F4'])

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])
export const meleeCode = 'KeyQ'
const defaultParryCode = 'KeyF'
const defaultCancelCode = 'KeyX'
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
  private fireHeld = false
  parryCode = defaultParryCode
  cancelCode = defaultCancelCode
  readonly castModes: CastMode[] = abilityKeys.map(() => 'release')
  private readonly abilityEdges: AbilityEdge[] = []
  private binding?: 'parryCode' | 'cancelCode'
  private onBinding?: (code: string) => void
  private castContext?: string
  private grappleSlot?: number
  private grappleReleased = false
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
          const otherCode = this[binding === 'parryCode' ? 'cancelCode' : 'parryCode']
          if (!isBindableLetter(event.code) || event.code === otherCode) return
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
      this.keys.delete(event.code)
      if (abilityKeys.includes(event.code)) this.beforeAbility()
      if (this.grappleSlot !== undefined && abilityKeys[this.grappleSlot] === event.code) {
        this.grappleSlot = undefined
        this.grappleReleased = true
        const queued = this.abilityEdges.findIndex(edge => edge.expectedAbility === 'grapple')
        if (queued >= 0) this.abilityEdges.splice(queued, 1)
      }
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
    const mode = this.castModeFor(slot, ability)
    if (mode === 'sustain') {
      this.grappleSlot = slot
      this.commit({ slot, ability })
      return
    }
    this.pending = { slot, ability, mode }
    if (mode === 'instant') this.commit(this.pending)
  }

  private commit({ slot, ability }: { slot: number; ability: Ability }) {
    const aim = this.sampleAim()
    this.abilityEdges.push({ abilitySlot: slot, expectedAbility: ability, abilityAim: aim,
      abilityTarget: ability === 'knockdown' ? this.targetHint ?? this.targetAt(aim) : undefined })
    this.clearAim()
  }

  castModeFor(slot: number, ability: Ability | null) {
    const definition = ability && pilotAbilities[ability]
    return definition && 'castMode' in definition ? definition.castMode : this.castModes[slot]
  }

  get grappleHeld() { return this.grappleSlot !== undefined }

  restoreBindings(parry: unknown, cancel: unknown) {
    this.parryCode = isBindableLetter(parry) ? parry : defaultParryCode
    this.cancelCode = this.parryCode === defaultCancelCode ? defaultParryCode : defaultCancelCode
    if (isBindableLetter(cancel) && cancel !== this.parryCode) this.cancelCode = cancel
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
    this.grappleSlot = undefined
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
      crouch: this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
    }
    this.jump = false
    return input
  }

  facing() { return facingOf(this.yaw) }

  clear() {
    this.keys.clear()
    this.jump = false
    this.fireHeld = this.aiming = false
    this.edges.clear()
    this.abilityEdges.length = 0
    this.grappleSlot = undefined
    this.grappleReleased = false
    this.clearAim()
  }
}

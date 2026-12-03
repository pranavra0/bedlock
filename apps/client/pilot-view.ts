import type { Scene, Vector3 } from 'three'
import { swordTuning } from '../../packages/content/weapons/pilot'
import { directionOf } from '../../packages/shared/combat/aim'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { seconds } from '../../packages/shared/combat/rules'
import type { Vec3 } from '../../packages/shared/movement/math'
import { MechView } from './mech-view'
import { Runner } from './rendering'
import type { RagdollWorld } from './character/ragdoll-world'

interface LocalPose {
  yaw: number
  direction: Vec3
  aiming: boolean
  grounded?: boolean
  mechElapsed: number
}

export class PilotView {
  private readonly runner: Runner
  private mech?: MechView
  private revision?: number
  private role?: PilotViewState['role']

  constructor(private readonly scene: Scene, ragdollWorld: RagdollWorld, private readonly persistentMech = false) {
    this.runner = new Runner(scene, ragdollWorld)
    if (persistentMech) this.mech = new MechView(scene)
  }

  get ragdollPosition() { return this.runner.ragdollPosition }

  grappleOrigin(target: Vector3) { return this.runner.grappleOrigin(target) }

  update(state: PilotViewState, tick: number, elapsed: number, groundAt: (position: Vec3) => Vec3 | undefined, local?: LocalPose) {
    if (this.revision !== undefined && (this.revision !== state.revision || this.role !== state.role)) {
      this.runner.resetCombatPose()
    }
    this.revision = state.revision
    this.role = state.role
    if (state.role === 'mech') {
      this.runner.visible(false)
      this.mech ??= new MechView(this.scene)
      this.mech.update(state, local?.mechElapsed ?? elapsed, groundAt)
      return
    }
    if (this.mech) {
      if (this.persistentMech) {
        if (this.mech.root.visible) this.mech.hide()
      } else {
        this.mech.dispose()
        this.mech = undefined
      }
    }
    const { position, aim, meleeWindup } = state
    const age = meleeWindup && seconds(tick - meleeWindup.from)
    const windup = meleeWindup && age !== undefined && age < (meleeWindup.heavy ? swordTuning.heavyWindup : swordTuning.lightWindup)
      ? { age, heavy: meleeWindup.heavy } : undefined
    this.runner.visible(true)
    if (state.health > 0) this.runner.setWeapon(state.weapon)
    this.runner.update(position, local?.grounded === undefined ? state : { ...state, grounded: local.grounded },
      local?.yaw ?? aim.yaw, local?.direction ?? directionOf(aim.yaw, aim.pitch), elapsed, state.health > 0,
      state.reloading, windup, state.grounded ? position : groundAt(position), local?.aiming, local && groundAt)
  }

  attack(event: CombatEvent, role: PilotViewState['role']) {
    if (event.type !== 'shot' && event.type !== 'melee') return
    if (role === 'mech') this.mech?.event(event.type)
    else if (event.type === 'shot') this.runner.fire()
    else this.runner.melee(event.heavy)
  }

  resetPose() {
    this.revision = undefined
    this.runner.resetCombatPose()
  }
  confirmMelee() { this.runner.confirmMelee() }
  parried() { this.runner.parried() }
  hurt() { this.runner.hurt() }
  hideMech() { this.mech?.hide() }

  dispose() {
    this.runner.dispose()
    this.mech?.dispose()
  }
}

import type { Scene } from 'three'
import { swordTuning } from '../../packages/content/weapons/pilot'
import { directionOf } from '../../packages/shared/combat/aim'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { seconds } from '../../packages/shared/combat/rules'
import type { Vec3 } from '../../packages/shared/movement/math'
import { MechView } from './mech-view'
import { Runner } from './rendering'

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

  constructor(private readonly scene: Scene, private readonly persistentMech = false) {
    this.runner = new Runner(scene)
    if (persistentMech) this.mech = new MechView(scene)
  }

  update(state: PilotViewState, tick: number, elapsed: number, groundAt: (position: Vec3) => Vec3 | undefined, local?: LocalPose) {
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
    this.runner.setWeapon(state.weapon)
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

  resetPose() { this.runner.resetCombatPose() }
  confirmMelee() { this.runner.confirmMelee() }
  parried() { this.runner.parried() }
  hurt() { this.runner.hurt() }
  hideMech() { this.mech?.hide() }

  dispose() {
    this.runner.dispose()
    this.mech?.dispose()
  }
}

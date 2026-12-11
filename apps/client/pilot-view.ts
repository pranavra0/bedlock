import type { ContactPose } from './impact-feedback'
import type { Camera, Scene, Vector3 } from 'three'
import { swordTuning } from '../../packages/content/weapons/pilot'
import { directionOf } from '../../packages/shared/combat/aim'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { PatchCounts } from '../../packages/content/patches/pilot'
import { seconds } from '../../packages/shared/combat/rules'
import type { Vec3 } from '../../packages/shared/movement/math'
import { stageSurface } from '../../packages/shared/physics/stage'
import { Runner } from './rendering'
import type { RagdollWorld } from './character/ragdoll-world'
import type { WallSurfaceAt } from './character/wall-reach'
import type { Appearance } from '../../packages/content/cosmetics/appearance'
import type { Rig } from '../../packages/content/rigs/pilot'

interface LocalPose {
  yaw: number
  direction: Vec3
  aiming: boolean
  grounded?: boolean
  /** The camera this frame was framed with, and how far the aim rig has blended to the sights. */
  sights?: { camera: Camera; ads: number }
}

export class PilotView {
  private runner: Runner
  private revision?: number
  private appearance?: Appearance
  private readonly wallSurface: WallSurfaceAt = (origin, direction, distance) =>
    stageSurface(this.ragdollWorld.world, origin, direction, distance)

  constructor(private readonly scene: Scene, private readonly ragdollWorld: RagdollWorld, appearance?: Appearance) {
    this.appearance = appearance
    this.runner = new Runner(scene, ragdollWorld, true, true, appearance, this.wallSurface)
  }

  /** Restyles the pilot; a different base body rebuilds the rig. */
  setAppearance(appearance: Appearance) {
    if (appearance === this.appearance) return
    this.appearance = appearance
    if (this.runner.setAppearance(appearance)) return
    this.runner.dispose()
    this.runner = new Runner(this.scene, this.ragdollWorld, true, true, appearance, this.wallSurface)
    this.revision = undefined
  }

  get ragdollPosition() { return this.runner.ragdollPosition }
  get currentRig() { return this.runner.currentRig }

  prepareRigPickup(rig: Rig) { this.runner.prepareRigPickup(rig) }
  rigMountPosition(target: Vector3) { return this.runner.rigMountPosition(target) }

  shotOrigin(target: Vector3) { return this.runner.shotOrigin(target) }

  update(state: PilotViewState & { patches?: PatchCounts }, tick: number, elapsed: number, groundAt: (position: Vec3) => Vec3 | undefined, local?: LocalPose) {
    if (this.revision !== undefined && (this.revision !== state.revision)) {
      this.runner.resetCombatPose()
    }
    this.revision = state.revision
    const { position, aim, meleeWindup } = state
    const age = meleeWindup && seconds(tick - meleeWindup.from)
    const duration = meleeWindup?.heavy ? swordTuning.heavyWindup : swordTuning.lightWindup
    const windup = meleeWindup && age !== undefined && (meleeWindup.fuelCharge || age < duration)
      ? { age, heavy: meleeWindup.heavy, duration, fuelCharge: meleeWindup.fuelCharge, airCharge: meleeWindup.airCharge } : undefined
    this.runner.visible(true)
    this.runner.setRig(state.rig)
    this.runner.setPatches(state.health <= 0 ? undefined : state.patches)
    if (state.health > 0) this.runner.setWeapon(state.weapon)
    this.runner.update(position, local?.grounded === undefined ? state : { ...state, grounded: local.grounded },
      local?.yaw ?? aim.yaw, local?.direction ?? directionOf(aim.yaw, aim.pitch), elapsed, state.health > 0,
      state.drone && state.drone.phase !== 'docked' ? state.drone : undefined, windup, state.grounded ? position : groundAt(position), local?.aiming,
      local ? groundAt : undefined)
    if (local?.sights) this.runner.holdInView(local.sights.camera, local.sights.ads)
  }

  attack(event: CombatEvent) {
    if (event.type === 'shot') this.runner.fire()
    else if (event.type === 'melee') this.runner.melee(event.heavy)
    else if (event.type === 'dash') this.runner.dash(event.direction)
  }

  resetPose() {
    this.revision = undefined
    this.runner.resetCombatPose()
  }
  holdContact(duration: number, pose: ContactPose) { this.runner.holdContact(duration, pose) }
  parried() { this.runner.parried() }
  hurt(duration = 0.035, strength = 1) { this.runner.hurt(duration, strength) }

  dispose() {
    this.runner.dispose()
  }
}

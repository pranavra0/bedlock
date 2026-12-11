import type { ContactPose } from './impact-feedback'
import type { Camera, Scene, Vector3 } from 'three'
import { swordTuning } from '../../packages/content/weapons/pilot'
import { directionOf } from '../../packages/shared/combat/aim'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { PatchCounts } from '../../packages/content/patches/pilot'
import { seconds } from '../../packages/shared/combat/rules'
import type { Vec3 } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import { titanSmash } from '../../packages/content/mechs/titan'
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
  private role?: PilotViewState['role']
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
    if (this.revision !== undefined && (this.revision !== state.revision || this.role !== state.role)) {
      this.runner.resetCombatPose()
    }
    this.revision = state.revision
    this.role = state.role
    const titan = state.role === 'mech'
    const full = (state.standingHeight ?? pilotMovement.standingHeight) / pilotMovement.standingHeight
    // The transformation grows the pilot into the Titan over the transition.
    const growth = state.titan?.growth
    this.runner.setScale(growth === undefined ? full : 1 + (full - 1) * growth * growth * (3 - 2 * growth))
    const { position, aim, meleeWindup } = state
    const age = meleeWindup && seconds(tick - meleeWindup.from)
    const duration = titan ? titanSmash.windup : meleeWindup?.heavy ? swordTuning.heavyWindup : swordTuning.lightWindup
    const windup = meleeWindup && age !== undefined && (titan || meleeWindup.fuelCharge || age < duration)
      ? { age, heavy: meleeWindup.heavy, duration, fuelCharge: meleeWindup.fuelCharge, airCharge: meleeWindup.airCharge } : undefined
    const phase = state.titan?.phase
    const locked = phase === 'pounce' || phase === 'strike' || phase === 'strikeWindup' ? state.titan?.direction : undefined
    this.runner.visible(true)
    this.runner.setRig(titan ? undefined : state.rig)
    this.runner.setPatches(titan || state.health <= 0 ? undefined : state.patches)
    if (state.health > 0 && !titan) this.runner.setWeapon(state.weapon)
    this.runner.update(position, local?.grounded === undefined ? state : { ...state, grounded: local.grounded },
      locked ? Math.atan2(-locked.x, -locked.z) : local?.yaw ?? aim.yaw, locked ?? local?.direction ?? directionOf(aim.yaw, aim.pitch), elapsed, state.health > 0,
      !titan && state.drone && state.drone.phase !== 'docked' ? state.drone : undefined, windup, state.grounded ? position : groundAt(position), !titan && local?.aiming,
      (local || titan) ? groundAt : undefined, state.titan)
    if (local?.sights && !titan) this.runner.holdInView(local.sights.camera, local.sights.ads)
  }

  attack(event: CombatEvent, role: PilotViewState['role']) {
    if (event.type === 'shot') {
      if (role === 'pilot') this.runner.fire()
    }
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

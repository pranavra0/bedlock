import type { Emote } from '../../packages/shared/match/emote'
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
  interrupt?: boolean
  hideBody?: boolean
  tacticalRaised?: boolean
  grounded?: boolean
  /** The camera this frame was framed with, and how far the aim rig has blended to the sights. */
  sights?: { camera: Camera; ads: number }
}

export class PilotView {
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  private runner: Runner
  private revision?: number
  private appearance?: Appearance
  private readonly wallSurface: WallSurfaceAt = (origin, direction, distance) =>
    stageSurface(this.ragdollWorld.world, origin, direction, distance)

  constructor(private readonly scene: Scene, private readonly ragdollWorld: RagdollWorld, appearance?: Appearance, private readonly tactical = false) {
    this.appearance = appearance
    this.runner = new Runner(scene, ragdollWorld, true, !tactical, appearance, this.wallSurface)
    if (!this.tactical) this.runner.installInk()
  }

  /** Restyles the pilot; a different base body rebuilds the rig. */
  setAppearance(appearance: Appearance) {
    if (appearance === this.appearance) return
    this.appearance = appearance
    this.runner.ink.dispose()
    if (this.runner.setAppearance(appearance)) return this.tactical ? undefined : this.runner.installInk()
    this.runner.dispose()
    this.runner = new Runner(this.scene, this.ragdollWorld, true, !this.tactical, appearance, this.wallSurface)
    if (!this.tactical) this.runner.installInk()
    this.revision = undefined
  }

  get ragdollPosition() { return this.runner.ragdollPosition }
  get currentRig() { return this.runner.currentRig }

  prepareRigPickup(rig: Rig) { this.runner.prepareRigPickup(rig) }
  rigMountPosition(target: Vector3) { return this.runner.rigMountPosition(target) }

  shotOrigin(target: Vector3) { return this.runner.shotOrigin(target) }
  casingOrigin(target: Vector3) { return this.runner.casingOrigin(target) }
  pickup() { this.runner.pickup() }
  emote(id: Emote) { this.runner.emote(id) }
  stopActing() { this.runner.stopActing() }
  ringOut(point: Vec3, velocity: Vec3, stage: Vec3, twinkle: (point: Vec3) => void) {
    this.runner.ringOut(point, velocity, stage, twinkle)
  }

  update(state: PilotViewState & { tactical?: { stride: number; reach: number }; mantle?: { grip?: Vec3 }; patches?: PatchCounts; seat?: number }, tick: number, elapsed: number, groundAt: (position: Vec3) => Vec3 | undefined, local?: LocalPose) {
    if (this.revision !== undefined && (this.revision !== state.revision)) {
      this.runner.resetCombatPose()
    }
    this.revision = state.revision
    if (!this.tactical) this.runner.ink.update(state, seconds(tick), elapsed, this.reducedMotion.matches)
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
      state.drone && state.drone.phase !== 'docked' ? state.drone : undefined, windup, state.grounded ? position : groundAt(position), local?.aiming ?? aim.ads,
      local ? groundAt : undefined, local?.interrupt)
    if (local?.hideBody) this.runner.hideBody()
    if (this.tactical) {
      if (local?.sights) this.runner.tacticalWeapon(local.direction, !!state.health)
      else this.runner.tacticalWeapon(local?.direction ?? directionOf(aim.yaw, aim.pitch),
        Boolean(state.health && (local?.tacticalRaised ?? aim.ads)))
    }
    if (local?.sights) this.runner.holdInView(local.sights.camera, local.sights.ads)
  }

  attack(event: CombatEvent, tick: number) {
    if (event.type === 'shot') return this.runner.fire(event.weapon, tick)
    if (event.type === 'melee') this.runner.melee(event.heavy)
    else if (event.type === 'dash') {
      this.runner.dash(event.direction)
      this.runner.ink.dash(event.direction)
    } else if (event.type === 'parry') {
      this.runner.stopActing()
      this.runner.ink.parry(event.point)
    } else if (event.type === 'reload' || event.type === 'drone' || event.type === 'tether'
      || event.type === 'ability' && event.cue === 'cast'
      || event.type === 'telegraph' && (event.attack === 'guard' || event.attack === 'commit')) {
      this.runner.stopActing()
    }
    return false
  }

  resetPose() {
    this.revision = undefined
    this.runner.resetCombatPose()
  }
  holdContact(duration: number, pose: ContactPose) { this.runner.holdContact(duration, pose) }
  parried() { this.runner.parried() }
  hurt(duration = 0.035, strength = 1, point?: Vec3, accent?: number, critical = false, hit?: Parameters<Runner['hurt']>[4]) {
    if (point) this.runner.ink.ripple(point)
    this.runner.hurt(duration, strength, accent, critical, hit)
  }

  dispose() {
    this.runner.dispose()
  }
}

import { hospitalGown } from './hospital-view'
import type { Emote } from '../../packages/shared/match/emote'
import type { ContactPose } from './impact-feedback'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { CircleGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, PlaneGeometry, type Quaternion, type Scene, type Vector3 } from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { pilots } from './pilots'
import { PilotView } from './pilot-view'
import type { RagdollWorld } from './character/ragdoll-world'
import type { Appearance } from '../../packages/content/cosmetics/appearance'

const glyph = new CircleGeometry(0.105, 4)
const rail = new PlaneGeometry(0.48, 0.046)
const backing = new MeshBasicMaterial({ color: 0x303638, polygonOffset: true, polygonOffsetFactor: 1 })

class OpponentView {
  readonly pilot: PilotView
  private readonly marker = new Group()
  private readonly health: Mesh<PlaneGeometry, MeshBasicMaterial>
  constructor(private readonly id: string, scene: Scene, color: number, ragdollWorld: RagdollWorld, appearance?: Appearance) {
    this.pilot = new PilotView(scene, ragdollWorld, appearance)
    const signal = new MeshBasicMaterial({ color })
    const border = new Mesh(glyph, backing)
    border.scale.setScalar(1.23)
    const track = new Mesh(rail, backing)
    track.position.y = -0.151
    this.health = new Mesh(rail, signal)
    this.health.position.set(0, -0.151, 0.01)
    this.marker.add(border, new Mesh(glyph, signal), track, this.health)
    scene.add(this.marker)
  }

  event(event: CombatEvent, tick: number, accent?: number, yaw?: number) {
    const fired = this.pilot.attack(event, tick)
    if (event.type === 'impact' && !event.deflection) this.pilot.hurt(0.06, 0.8)
    if (event.type === 'hit' && event.target === this.id) this.pilot.hurt(event.killed ? 0.14 : event.melee ? event.heavy ? 0.1 : 0.06 : 0.035,
      MathUtils.clamp((event.strength ?? event.amount) / (event.heavy ? 100 : 75), 0.65, 1), event.point, accent, event.headshot, event.direction && { direction: event.direction, yaw })
    return fired
  }

  parried() { this.pilot.parried() }
  setAppearance(appearance: Appearance) { this.pilot.setAppearance(appearance) }
  holdContact(duration: number, pose: ContactPose) { this.pilot.holdContact(duration, pose) }

  shotOrigin(target: Vector3) { return this.pilot.shotOrigin(target) }

  update(operator: OperatorState & PilotViewState, tick: number, rotation: Quaternion, elapsed: number, groundAt: (position: Vec3) => Vec3 | undefined) {
    const { position, height, health, maxHealth } = operator
    this.pilot.update(operator, tick, elapsed, groundAt)
    this.marker.visible = health > 0
    this.marker.position.set(position.x, position.y + height + 0.33, position.z)
    this.marker.quaternion.copy(rotation)
    const fraction = health / maxHealth
    this.health.scale.x = fraction
    this.health.position.x = -0.24 * (1 - fraction)
  }

  dispose() {
    this.pilot.dispose()
    this.marker.removeFromParent()
    this.health.material.dispose()
  }
}

export class OpponentViews {
  private readonly players = new Map<string, OpponentView>()

  constructor(private readonly scene: Scene, private readonly ragdollWorld: RagdollWorld,
    private readonly appearanceOf?: (id: string) => Appearance) {}

  pilot(id: string) { return this.players.get(id)?.pilot }

  event(id: string, event: CombatEvent, tick: number, accent?: number, yaw?: number) {
    return this.players.get(id)?.event(event, tick, accent, yaw)
  }

  emote(id: string, emote: Emote) { this.pilot(id)?.emote(emote) }

  parried(id: string) { this.players.get(id)?.parried() }
  holdContact(id: string, duration: number, pose: ContactPose) {
    this.players.get(id)?.holdContact(duration, pose)
  }

  shotOrigin(id: string, target: Vector3) { return this.players.get(id)?.shotOrigin(target) }

  update(operators: readonly (OperatorState & PilotViewState)[], tick: number, rotation: Quaternion, elapsed: number,
    groundAt: (position: Vec3) => Vec3 | undefined, patient?: string) {
    for (const [id, view] of this.players) {
      if (operators.some(player => player.id === id)) continue
      view.dispose()
      this.players.delete(id)
    }
    for (const operator of operators) {
      let view = this.players.get(operator.id)
      const base = this.appearanceOf?.(operator.id)
      const appearance = base && operator.id === patient ? hospitalGown(base) : base
      if (!view) {
        view = new OpponentView(operator.id, this.scene, pilots[operator.seat].color, this.ragdollWorld, appearance)
        this.players.set(operator.id, view)
      } else if (appearance) view.setAppearance(appearance)
      view.update(operator, tick, rotation, elapsed, groundAt)
    }
  }
}

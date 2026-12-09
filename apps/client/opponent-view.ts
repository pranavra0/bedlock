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
  private readonly pilot: PilotView
  private role: OperatorState['role'] = 'pilot'
  private readonly marker = new Group()
  private readonly health: Mesh<PlaneGeometry, MeshBasicMaterial>
  /** The Titan's Roar meter under its health: amber while filling, flashing red when the Roar is ready. */
  private readonly roar = new Group()
  private readonly roarFill = new Mesh(rail, new MeshBasicMaterial({ color: 0xffa24a }))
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
    const roarTrack = new Mesh(rail, backing)
    this.roarFill.position.z = 0.01
    this.roar.add(roarTrack, this.roarFill)
    this.roar.position.y = -0.205
    this.roar.scale.y = 0.6
    this.roar.visible = false
    this.marker.add(this.roar)
    scene.add(this.marker)
  }

  event(event: CombatEvent) {
    this.pilot.attack(event, this.role)
    if (event.type === 'impact' && !event.deflection) this.pilot.hurt(0.06, 0.8)
    if (event.type === 'hit' && event.target === this.id) this.pilot.hurt(event.killed ? 0.14 : event.titan ? 0.12 : event.melee ? event.heavy ? 0.1 : 0.06 : 0.035,
      MathUtils.clamp((event.strength ?? event.amount) / (event.titan ? 160 : event.heavy ? 100 : 75), 0.65, 1))
  }

  parried() { this.pilot.parried() }
  setAppearance(appearance: Appearance) { this.pilot.setAppearance(appearance) }
  holdContact(duration: number, pose: ContactPose, position?: Vec3) { this.pilot.holdContact(duration, pose, position) }

  shotOrigin(target: Vector3) { return this.pilot.shotOrigin(target) }

  update(operator: OperatorState & PilotViewState, tick: number, rotation: Quaternion, elapsed: number, groundAt: (position: Vec3) => Vec3 | undefined) {
    const { position, height, health, maxHealth, role } = operator
    this.role = role
    this.pilot.update(operator, tick, elapsed, groundAt)
    this.marker.visible = health > 0
    const markerScale = role === 'mech' ? 2 : 1
    this.marker.scale.setScalar(markerScale)
    this.marker.position.set(position.x, position.y + height + 0.33 * markerScale, position.z)
    this.marker.quaternion.copy(rotation)
    const fraction = health / maxHealth
    this.health.scale.x = fraction
    this.health.position.x = -0.24 * (1 - fraction)
    const titan = operator.titan
    this.roar.visible = Boolean(titan)
    if (titan) {
      const energy = titan.roar ? 1 : Math.min(1, titan.energy / 100)
      this.roarFill.scale.x = Math.max(0.001, energy)
      this.roarFill.position.x = -0.24 * (1 - energy)
      const ready = energy >= 1
      this.roarFill.material.color.setHex(ready && (titan.roar || Math.floor(performance.now() / 180) % 2) ? 0xff3b3b : 0xffa24a)
    }
  }

  dispose() {
    this.pilot.dispose()
    this.marker.removeFromParent()
    this.health.material.dispose()
    this.roarFill.material.dispose()
  }
}

export class OpponentViews {
  private readonly players = new Map<string, OpponentView>()

  constructor(private readonly scene: Scene, private readonly ragdollWorld: RagdollWorld,
    private readonly appearanceOf?: (id: string) => Appearance) {}

  event(id: string, event: CombatEvent) {
    this.players.get(id)?.event(event)
  }

  parried(id: string) { this.players.get(id)?.parried() }
  holdContact(id: string, duration: number, pose: ContactPose, position?: Vec3) {
    this.players.get(id)?.holdContact(duration, pose, position)
  }

  shotOrigin(id: string, target: Vector3) { return this.players.get(id)?.shotOrigin(target) }

  update(operators: readonly (OperatorState & PilotViewState)[], tick: number, rotation: Quaternion, elapsed: number,
    groundAt: (position: Vec3) => Vec3 | undefined) {
    for (const [id, view] of this.players) {
      if (operators.some(player => player.id === id)) continue
      view.dispose()
      this.players.delete(id)
    }
    for (const operator of operators) {
      let view = this.players.get(operator.id)
      const appearance = this.appearanceOf?.(operator.id)
      if (!view) {
        view = new OpponentView(operator.id, this.scene, pilots[operator.seat].color, this.ragdollWorld, appearance)
        this.players.set(operator.id, view)
      } else if (appearance) view.setAppearance(appearance)
      view.update(operator, tick, rotation, elapsed, groundAt)
    }
  }
}

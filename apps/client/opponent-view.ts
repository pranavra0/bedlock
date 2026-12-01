import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { CircleGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, type Quaternion, type Scene } from 'three'
import { facingOf } from '../../packages/shared/combat/aim'
import { vec, type Vec3 } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { pilots } from './pilots'
import { Runner } from './rendering'
import { MechView } from './mech-view'

const glyph = new CircleGeometry(0.105, 4)
const rail = new PlaneGeometry(0.48, 0.046)
const backing = new MeshBasicMaterial({ color: 0x303638, polygonOffset: true, polygonOffsetFactor: 1 })

class OpponentView {
  readonly runner: Runner
  private readonly marker = new Group()
  private readonly health: Mesh<PlaneGeometry, MeshBasicMaterial>
  private revision?: number
  mech?: MechView

  constructor(private readonly scene: Scene, color: number) {
    this.runner = new Runner(scene)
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

  update(operator: OperatorState, rotation: Quaternion, elapsed: number, ground?: Vec3) {
    const { position, aim, height, health, maxHealth, revision } = operator
    const alive = health > 0
    const face = facingOf(aim.yaw)
    const direction = vec(face.x * Math.cos(aim.pitch), Math.sin(aim.pitch), face.z * Math.cos(aim.pitch))
    if (this.revision !== revision) {
      this.revision = revision
      this.runner.resetCombatPose()
    }
    if (operator.role === 'mech') {
      this.runner.visible(false)
      this.mech ??= new MechView(this.scene)
      this.mech.update(operator, elapsed)
    } else {
      this.mech?.dispose()
      this.mech = undefined
      this.runner.visible(true)
      this.runner.setWeapon(operator.weapon)
      this.runner.update(position, operator, aim.yaw, direction, elapsed, alive, operator.reloading, operator.charging, ground)
    }
    this.marker.visible = alive
    this.marker.position.set(position.x, position.y + height + 0.33, position.z)
    this.marker.quaternion.copy(rotation)
    const fraction = health / maxHealth
    this.health.scale.x = fraction
    this.health.position.x = -0.24 * (1 - fraction)
  }

  dispose() {
    this.runner.dispose()
    this.mech?.dispose()
    this.marker.removeFromParent()
    this.health.material.dispose()
  }
}

export class OpponentViews {
  private readonly players = new Map<string, OpponentView>()

  constructor(private readonly scene: Scene) {}

  event(id: string, event: CombatEvent) {
    const view = this.players.get(id)
    const runner = view?.runner
    if (view?.mech && event.type === 'shot') view.mech.event('shot')
    if (view?.mech && event.type === 'melee') view.mech.event('melee')
    if (event.type === 'shot') runner?.fire()
    if (event.type === 'melee') runner?.melee(event.heavy)
    if (event.type === 'impact') runner?.hurt()
  }


  update(operators: readonly OperatorState[], rotation: Quaternion, elapsed: number,
    groundAt: (position: Vec3) => Vec3 | undefined) {
    for (const [id, view] of this.players) {
      if (operators.some(player => player.id === id)) continue
      view.dispose()
      this.players.delete(id)
    }
    for (const operator of operators) {
      let view = this.players.get(operator.id)
      if (!view) {
        view = new OpponentView(this.scene, pilots[operator.seat].color)
        this.players.set(operator.id, view)
      }
      view.update(operator, rotation, elapsed, operator.grounded ? operator.position : groundAt(operator.position))
    }
  }
}

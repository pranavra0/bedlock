import {
  CircleGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3,
  type Quaternion, type Scene,
} from 'three'
import { facingOf } from '../../packages/shared/combat/aim'
import type { CombatEvent } from '../../packages/shared/combat/arena'
import type { ItemDefinition } from '../../packages/shared/items/loadout'
import { vec } from '../../packages/shared/movement/math'
import { scrimSeats, type OperatorState } from '../../packages/shared/scrim/protocol'
import { factions } from './environment/vesper'
import { Runner } from './rendering'

const diamond = new CircleGeometry(0.11, 4)
const triangle = new CircleGeometry(0.127, 3, Math.PI / 2)
const seatGlyphs = [
  diamond, triangle, new CircleGeometry(0.124, 4, Math.PI / 4), new CircleGeometry(0.115, 8),
  new CircleGeometry(0.118, 5, Math.PI / 2), new CircleGeometry(0.127, 3, -Math.PI / 2),
  new CircleGeometry(0.119, 6), new CircleGeometry(0.113, 20),
]
const rail = new PlaneGeometry(0.47, 0.038)
const shell = new IcosahedronGeometry(1, 1)
const cylinder = new CylinderGeometry(1, 1, 1, 6)
const up = new Vector3(0, 1, 0)
const backing = new MeshBasicMaterial({ color: 0x303638, polygonOffset: true, polygonOffsetFactor: 1 })

class OpponentView {
  readonly runner: Runner
  private readonly marker = new Group()
  private readonly health: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly shield = new Mesh(shell, new MeshBasicMaterial({
    color: 0xa4deff, depthWrite: false, transparent: true, wireframe: true, opacity: 0.18,
  }))
  private readonly tether = new Mesh(cylinder, new MeshBasicMaterial({
    color: 0x9cecff, depthWrite: false, transparent: true, opacity: 0.7,
  }))
  private readonly delta = new Vector3()
  private build = ''
  private revision: number | undefined

  constructor(scene: Scene, color: number, glyph: CircleGeometry, relay: boolean, private readonly catalog: ReadonlyMap<string, ItemDefinition>) {
    this.runner = new Runner(scene, color, relay)
    const signal = new MeshBasicMaterial({ color })
    const border = new Mesh(glyph, backing)
    border.scale.setScalar(1.24)
    const track = new Mesh(rail, backing)
    track.position.set(0, -0.19, 0)
    this.health = new Mesh(rail, signal)
    this.health.position.z = 0.01
    this.health.position.y = -0.19
    this.marker.add(border, new Mesh(glyph, signal), track, this.health)
    scene.add(this.marker, this.tether, this.shield)
  }

  update(operator: OperatorState, rotation: Quaternion, elapsed: number) {
    const { position, aim, height, health, maxHealth, revision } = operator
    const alive = health > 0
    const face = facingOf(aim.yaw)
    const direction = vec(face.x * Math.cos(aim.pitch), Math.sin(aim.pitch), face.z * Math.cos(aim.pitch))
    const build = operator.equipment.join(',')
    if (this.build !== build) {
      this.build = build
      this.runner.equip(operator.equipment.map(id => this.catalog.get(id)!))
    }
    if (this.revision !== revision) {
      this.revision = revision
      this.runner.resetCombatPose()
    }
    this.runner.reload(operator.reloading)
    this.runner.pilotWeapon = operator.weapon
    this.runner.update(position, operator, direction, elapsed, Infinity, alive, operator.parrying, operator.charging)
    this.marker.visible = alive
    this.marker.position.set(position.x, position.y + height + 0.49, position.z)
    this.marker.quaternion.copy(rotation)
    const fraction = health / maxHealth
    this.health.scale.x = fraction
    this.health.position.x = -0.235 * (1 - fraction)
    this.shield.visible = alive && (operator.shield > 0 || operator.parrying)
    this.shield.position.set(position.x, position.y + height * 0.62, position.z)
    this.shield.scale.set(0.66, height * 0.68, 0.66)
    this.shield.material.opacity = operator.parrying ? 0.26 : 0.16
    this.tether.visible = alive && Boolean(operator.tether || operator.diving)
    if (this.tether.visible) {
      const from = vec(position.x, position.y + height * 0.7, position.z)
      const target = operator.tether ?? vec(position.x, position.y + height * 2, position.z)
      this.delta.copy(target).sub(from)
      this.tether.position.copy(from).addScaledVector(this.delta, 0.5)
      this.tether.scale.set(operator.diving ? 0.09 : 0.025, this.delta.length(), operator.diving ? 0.09 : 0.025)
      this.tether.quaternion.setFromUnitVectors(up, this.delta.normalize())
      this.tether.material.color.setHex(operator.diving ? 0xe787fe : 0x9cecff)
    }
  }

  dispose() {
    this.runner.dispose()
    this.marker.removeFromParent()
    this.health.material.dispose()
    this.shield.removeFromParent()
    this.shield.material.dispose()
    this.tether.removeFromParent()
    this.tether.material.dispose()
  }
}

export class OpponentViews {
  private readonly players = new Map<string, OpponentView>()

  constructor(private readonly scene: Scene, private readonly catalog: ReadonlyMap<string, ItemDefinition>,
    private readonly relay = false) {}

  event(id: string, event: CombatEvent) {
    const runner = this.players.get(id)?.runner
    if (event.type === 'shot') runner?.fire()
    if (event.type === 'melee') runner?.melee(event.heavy)
  }

  update(operators: readonly OperatorState[], rotation: Quaternion, elapsed: number) {
    for (const [id, view] of this.players) {
      if (operators.some(player => player.id === id)) continue
      view.dispose()
      this.players.delete(id)
    }
    for (const operator of operators) {
      let view = this.players.get(operator.id)
      if (!view) {
        const { seat } = operator
        const faction = (this.relay ? factions : scrimSeats)[seat]
        const glyph = this.relay ? seatGlyphs[seat] : seat ? triangle : diamond
        view = new OpponentView(this.scene, faction.color, glyph, this.relay, this.catalog)
        this.players.set(operator.id, view)
      }
      view.update(operator, rotation, elapsed)
    }
  }
}

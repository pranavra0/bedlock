import { BufferAttribute, BufferGeometry, DoubleSide, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, RingGeometry, type Scene } from 'three'
import { titanMovement, titanPounce } from '../../packages/content/mechs/titan'
import { pounceVelocity } from '../../packages/shared/combat/action-motion'
import type { PilotViewState } from '../../packages/shared/combat/presentation'

const samples = 24

/** One Titan's Pounce preview: the arc it will fly and a ring where it will land, scaled to the landing shockwave. */
class Arc {
  private readonly positions = new Float32Array(samples * 3)
  private readonly geometry = new BufferGeometry()
  private readonly line: Line
  private readonly ring: Mesh

  constructor(scene: Scene, color: number, opacity: number) {
    this.geometry.setAttribute('position', new BufferAttribute(this.positions, 3))
    this.line = new Line(this.geometry, new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }))
    this.ring = new Mesh(new RingGeometry(0.88, 1, 40), new MeshBasicMaterial({
      color, transparent: true, opacity, side: DoubleSide, depthWrite: false,
    }))
    this.ring.rotation.x = -Math.PI / 2
    this.line.frustumCulled = false
    this.line.renderOrder = this.ring.renderOrder = 3
    scene.add(this.line, this.ring)
  }

  show(state: PilotViewState, aim: NonNullable<NonNullable<PilotViewState['titan']>['pounce']['aim']>, hold: number) {
    const from = state.position
    const velocity = pounceVelocity(from, aim, titanMovement.gravity, titanPounce)
    const rise = velocity.y / titanMovement.gravity
    const time = rise + Math.sqrt(Math.max(0, 2 * (velocity.y * rise - 0.5 * titanMovement.gravity * rise * rise - (aim.y - from.y))
      / titanMovement.gravity))
    for (let index = 0; index < samples; index++) {
      const t = time * index / (samples - 1)
      this.positions.set([from.x + velocity.x * t, from.y + velocity.y * t - 0.5 * titanMovement.gravity * t * t, from.z + velocity.z * t], index * 3)
    }
    this.geometry.attributes.position.needsUpdate = true
    this.geometry.computeBoundingSphere()
    // The ring grows with the hold, from the tap range to the full reach.
    this.ring.position.set(aim.x, aim.y + 0.08, aim.z)
    this.ring.scale.setScalar(titanPounce.landing.radius * (0.6 + 0.4 * hold))
    this.line.visible = this.ring.visible = true
  }

  hide() { this.line.visible = this.ring.visible = false }

  dispose() {
    this.line.removeFromParent()
    this.ring.removeFromParent()
    this.geometry.dispose()
    this.ring.geometry.dispose()
    ;(this.line.material as LineBasicMaterial).dispose()
    ;(this.ring.material as MeshBasicMaterial).dispose()
  }
}

/** Pounce previews for every Titan in view: bright for your own aim, a red telegraph for anyone else's. */
export class PounceArcs {
  private readonly arcs = new Map<string, Arc>()

  constructor(private readonly scene: Scene) {}

  update(states: readonly (PilotViewState & { id: string })[], ownId: string) {
    const seen = new Set<string>()
    for (const state of states) {
      const pounce = state.titan?.pounce
      if (!pounce?.aim || state.health <= 0) continue
      seen.add(state.id)
      let arc = this.arcs.get(state.id)
      if (!arc) {
        const own = state.id === ownId
        arc = new Arc(this.scene, own ? 0xffd27a : 0xff5a4a, own ? 0.75 : 0.55)
        this.arcs.set(state.id, arc)
      }
      arc.show(state, pounce.aim, pounce.hold ?? 0)
    }
    for (const [id, arc] of this.arcs) if (!seen.has(id)) arc.hide()
  }

  dispose() {
    for (const arc of this.arcs.values()) arc.dispose()
    this.arcs.clear()
  }
}

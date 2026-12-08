import { AdditiveBlending, BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, MathUtils, Mesh, MeshBasicMaterial, MeshLambertMaterial, RingGeometry, SkinnedMesh, type Scene } from 'three'
import { liftDeck, liftDeckSolid } from '../../packages/content/maps/lift'
import type { LiftState } from '../../packages/shared/combat/lift'
import { TICK } from '../../packages/shared/movement/tuning'
import { model } from './assets/models'

/** Seconds the Lift takes to drop onto its pad and to clear it again. */
const descent = 3.2
const ascent = 4
/** The dropship hangs this far above the deck it lowers. */
const shipHeight = 7.5
const chipColor = 0x77cbe6
const deckMaterial = new MeshLambertMaterial({ color: 0x59646a, side: DoubleSide })
const edgeMaterial = new MeshBasicMaterial({ color: chipColor, transparent: true, opacity: 0.85 })
const cableMaterial = new LineBasicMaterial({ color: 0x2a3034 })
const beamMaterial = new MeshBasicMaterial({ color: chipColor, transparent: true, opacity: 0.16, depthWrite: false,
  blending: AdditiveBlending, side: DoubleSide })

function deckGeometry() {
  const { vertices, faces } = liftDeckSolid({ x: 0, y: 0, z: 0 })
  // Unshare vertices so each face lights flat.
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(faces.flatMap(index => {
    const { x, y, z } = vertices[index]
    return [x, y, z]
  }), 3))
  geometry.computeVertexNormals()
  return geometry
}

/** A dropship lowering the banking deck onto its pad, with a beacon column while it is due. */
class LiftView {
  readonly root = new Group()
  private readonly carrier = new Group()
  private readonly beacon: Mesh
  private readonly ring: Mesh
  private readonly owned: BufferGeometry[]

  constructor(readonly state: LiftState) {
    const { pad } = state
    this.root.position.set(pad.x, pad.y, pad.z)
    const deck = new Mesh(deckGeometry(), deckMaterial)
    const top = liftDeck.top
    // A square outline just inside the deck's top edge marks where banking counts.
    const corner = (top / 2 - 0.12) * Math.SQRT2
    const rim = new Mesh(new RingGeometry(corner - 0.4, corner, 4, 1, Math.PI / 4), edgeMaterial)
    rim.rotation.x = -Math.PI / 2
    rim.position.y = liftDeck.height + 0.02
    const ship = model('supply-dropship', true)
    ship.scale.setScalar(1.15)
    ship.position.y = shipHeight
    const half = top / 2 - 0.3
    const cables = new BufferGeometry()
    cables.setAttribute('position', new Float32BufferAttribute([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([x, z]) =>
      [x * half, liftDeck.height, z * half, x * 1.2, shipHeight + 0.4, z * 1.2]), 3))
    this.carrier.add(deck, rim, ship, new LineSegments(cables, cableMaterial))
    this.beacon = new Mesh(new CylinderGeometry(liftDeck.top * 0.45, liftDeck.top * 0.45, 140, 24, 1, true), beamMaterial)
    this.beacon.position.y = 70
    this.ring = new Mesh(new RingGeometry(liftDeck.base * 0.62, liftDeck.base * 0.68, 48), edgeMaterial)
    this.ring.rotation.x = -Math.PI / 2
    this.ring.position.y = 0.06
    this.root.add(this.carrier, this.beacon, this.ring)
    this.owned = [deck.geometry, rim.geometry, cables, this.beacon.geometry, this.ring.geometry]
  }

  update(tick: number, now: number) {
    const { beaconAt, landAt, departAt } = this.state
    const time = tick * TICK
    const toLand = landAt * TICK - time
    const sinceDepart = time - departAt * TICK
    const arriving = MathUtils.clamp(toLand / descent, 0, 1)
    const leaving = MathUtils.clamp(sinceDepart / ascent, 0, 1)
    const height = 95 * arriving ** 2 + 120 * leaving ** 1.6
    this.carrier.visible = toLand < descent && sinceDepart < ascent
    this.carrier.position.y = height + (toLand <= 0 && sinceDepart < 0 ? Math.sin(now * 0.002) * 0.02 : 0)
    const announced = tick >= beaconAt && tick < departAt
    this.beacon.visible = announced
    this.ring.visible = announced
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.006)
    beamMaterial.opacity = toLand > 0 ? 0.1 + 0.12 * pulse : 0.07
    this.ring.scale.setScalar(toLand > 0 ? 1 + 0.06 * pulse : 1)
  }

  dispose() {
    this.root.removeFromParent()
    this.root.traverse(node => { if (node instanceof SkinnedMesh) node.skeleton.dispose() })
    for (const geometry of this.owned) geometry.dispose()
  }
}

export class LiftViews {
  private view?: LiftView

  constructor(private readonly scene: Scene) {}

  update(state: LiftState | undefined, tick: number, now: number) {
    if (this.view && this.view.state.id !== state?.id) {
      this.view.dispose()
      this.view = undefined
    }
    if (!state) return
    if (!this.view) {
      this.view = new LiftView(state)
      this.scene.add(this.view.root)
    }
    this.view.update(tick, now)
  }
}

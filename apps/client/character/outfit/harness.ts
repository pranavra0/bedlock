import {
  BufferGeometry, CylinderGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, TorusGeometry, Vector3, BoxGeometry, type Object3D,
} from 'three'
import type { Anatomy, CoverGroup } from './anatomy'
import { cel, disposeTree, inked } from './paint'
import type { CelMaterial } from '../../environment/materials'

/**
 * The rig harness: two shoulder straps that run from the rig's back plate over the shoulders and down the chest,
 * joined by a sternum strap with a round buckle. The straps are fitted to the body by sampling its bind-space
 * surface, so they hug both bodies, and are lifted by `clearance` to sit over clothing. Built in the upper-spine frame.
 *
 * Patches show as small colored tiles riveted along the shoulder straps (`showTiles`), filled from the back over
 * the shoulders and down the chest, alternating sides, so a build reads at a glance. Presentation only.
 */

const strapColor = 0x2a2b5c
const metal = 0xffd23f
const skipped = new Set<CoverGroup | undefined>(['upperarm', 'lowerarm', 'hand', 'head'])

/** Where the rig mounts, below the spine_03 joint: the plate's top edge then meets the shoulder line. */
export const plateDrop = 0.05
/** Height of the plate's strap tabs above the mount, from scripts/rigs/build-rigs.py. */
const tabHeight = 0.158
const strapX = 0.08
const strapWidth = 0.036
const strapThickness = 0.009
const tileSize = 0.021
const tileSpacing = 0.027
const tileShape = new BoxGeometry(tileSize, tileSize, 0.006)

/** Where a tile can sit on a strap: its point, the surface normal and the strap's direction there. */
interface TileSlot { position: Vector3; normal: Vector3; along: Vector3 }

/** Points spaced `spacing` apart along a path, with normals interpolated. */
function resample(points: Vector3[], normals: Vector3[], spacing: number): TileSlot[] {
  const slots: TileSlot[] = []
  let carry = spacing / 2
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1]
    const span = points[index].clone().sub(from)
    const length = span.length()
    const along = span.clone().normalize()
    while (carry <= length) {
      const t = carry / length
      slots.push({ position: from.clone().addScaledVector(span, t),
        normal: normals[index - 1].clone().lerp(normals[index], t).normalize(), along })
      carry += spacing
    }
    carry -= length
  }
  return slots
}

/** Outermost body surface in the plane x = `x`, as a radius by angle about (cy, cz). Angle 0 is up, +π/2 is forward. */
function section(anatomy: Anatomy, x: number, cy: number, cz: number, bins: number) {
  const radius = new Float32Array(bins)
  const p = anatomy.positions
  for (let vertex = 0; vertex < p.length / 3; vertex++) {
    if (Math.abs(p[vertex * 3] - x) > 0.014) continue
    const dy = p[vertex * 3 + 1] - cy
    const dz = p[vertex * 3 + 2] - cz
    const r = Math.hypot(dy, dz)
    if (r > 0.32 || skipped.has(anatomy.dominant(vertex))) continue
    const bin = Math.round((Math.atan2(dz, dy) / (Math.PI * 2) + 1) * bins) % bins
    radius[bin] = Math.max(radius[bin], r)
  }
  for (let pass = 0; pass < bins; pass++) {
    for (let bin = 0; bin < bins; bin++) {
      if (!radius[bin]) radius[bin] = Math.max(radius[(bin + 1) % bins], radius[(bin + bins - 1) % bins])
    }
  }
  return (angle: number) => {
    const at = (angle / (Math.PI * 2) + 1) * bins
    const low = Math.floor(at)
    const t = at - low
    return radius[low % bins] * (1 - t) + radius[(low + 1) % bins] * t
  }
}

/** The body's front-most (or back-most) z near a point, ignoring arms. */
export function surfaceZ(anatomy: Anatomy, x: number, y: number, front: boolean, reach = 0.02) {
  const p = anatomy.positions
  let best = front ? -Infinity : Infinity
  for (let vertex = 0; vertex < p.length / 3; vertex++) {
    if (Math.abs(p[vertex * 3] - x) > reach || Math.abs(p[vertex * 3 + 1] - y) > 0.015) continue
    if (skipped.has(anatomy.dominant(vertex))) continue
    const z = p[vertex * 3 + 2]
    best = front ? Math.max(best, z) : Math.min(best, z)
  }
  return best
}

function smooth(points: Vector3[], passes: number) {
  for (let pass = 0; pass < passes; pass++) {
    const copy = points.map(point => point.clone())
    for (let index = 1; index < points.length - 1; index++) {
      points[index].copy(copy[index - 1]).add(copy[index + 1]).multiplyScalar(0.25).addScaledVector(copy[index], 0.5)
    }
  }
}

/** A flat strap swept along points; `outward` gives each point's surface normal. */
function strap(points: Vector3[], outward: Vector3[], width = strapWidth, thickness = strapThickness) {
  const positions: number[] = []
  const indices: number[] = []
  const tangent = new Vector3()
  const side = new Vector3()
  const corner = new Vector3()
  points.forEach((point, index) => {
    tangent.subVectors(points[Math.min(points.length - 1, index + 1)], points[Math.max(0, index - 1)]).normalize()
    side.crossVectors(tangent, outward[index]).normalize()
    for (const [s, n] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      corner.copy(point).addScaledVector(side, s * width / 2).addScaledVector(outward[index], n * thickness / 2)
      positions.push(corner.x, corner.y, corner.z)
    }
  })
  for (let ring = 0; ring < points.length - 1; ring++) {
    for (let k = 0; k < 4; k++) {
      const a = ring * 4 + k
      const b = ring * 4 + (k + 1) % 4
      indices.push(a, a + 4, b, b, a + 4, b + 4)
    }
  }
  const last = (points.length - 1) * 4
  indices.push(0, 2, 1, 0, 3, 2, last, last + 1, last + 2, last, last + 2, last + 3)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export class Harness {
  readonly root = new Group()
  /** Bind-space point where the rig's plate sits, relative to the spine frame origin. */
  readonly mount = new Vector3()
  private readonly accent = cel(0xffffff, 'gear')
  private readonly slots: TileSlot[] = []
  private readonly tiles: Mesh[] = []
  /** One material per tile color, this pilot's own so its glow is its own. */
  private readonly tileMaterials = new Map<number, CelMaterial>()
  private tileSignature = ''

  constructor(anatomy: Anatomy, frame: Object3D, origin: Vector3, clearance: number) {
    this.root.name = 'outfit:harness'
    const spine = anatomy.bindPosition('spine_03')
    const mountY = spine.y - plateDrop
    const back = surfaceZ(anatomy, origin.x, mountY, false, 0.06)
    this.mount.set(origin.x, mountY, back - clearance).sub(origin)
    const local = (point: Vector3) => point.clone().sub(origin)
    const strapMaterial = cel(strapColor, 'suit')
    const metalMaterial = cel(metal, 'gear')
    const add = (mesh: Mesh) => { this.root.add(inked(mesh)); return mesh }
    const lift = clearance + strapThickness / 2
    const ends: Vector3[] = []
    const strapSlots: TileSlot[][] = []

    for (const side of [-1, 1]) {
      const x = origin.x + side * strapX
      const cy = spine.y
      const cz = origin.z
      const radius = section(anatomy, x, cy, cz, 72)
      const points: Vector3[] = []
      const normals: Vector3[] = []
      // From the plate's tab, up over the shoulder.
      const tab = new Vector3(x, mountY + tabHeight - 0.01, back - clearance - 0.022)
      points.push(tab.clone().add(new Vector3(0, -0.02, 0)), tab)
      normals.push(new Vector3(0, 0, -1), new Vector3(0, 0, -1))
      for (let angle = -1.05; angle <= Math.PI / 2 + 0.25; angle += 0.07) {
        const out = new Vector3(0, Math.cos(angle), Math.sin(angle))
        const point = new Vector3(x, cy, cz).addScaledVector(out, radius(angle) + lift)
        if (point.y < tab.y && angle < 0) continue
        points.push(point)
        normals.push(out)
      }
      // Down the chest along the front surface.
      const last = points[points.length - 1]
      for (let y = last.y - 0.025; y > spine.y - 0.11; y -= 0.025) {
        points.push(new Vector3(x, y, Math.max(surfaceZ(anatomy, x, y, true, 0.012) + lift, last.z - 0.03)))
        normals.push(new Vector3(0, 0, 1))
      }
      smooth(points, 3)
      add(new Mesh(strap(points.map(local), normals), strapMaterial))
      strapSlots.push(resample(points.slice(1).map(local), normals.slice(1), tileSpacing))
      // A chunky pad over the shoulder in the rig's colour.
      let top = 1
      for (let index = 1; index < points.length; index++) if (points[index].y > points[top].y) top = index
      const pad = add(new Mesh(new BoxGeometry(strapWidth * 1.5, 0.022, 0.075), this.accent))
      pad.position.copy(local(points[top].clone().addScaledVector(normals[top], 0.008)))
      // A buckle where the strap ends on the chest.
      const end = points[points.length - 1].clone()
      const buckle = add(new Mesh(new BoxGeometry(strapWidth * 1.35, 0.03, 0.012), metalMaterial))
      buckle.position.copy(local(end.clone().add(new Vector3(0, 0.01, 0.006))))
      ends.push(points.find(point => point.z > cz && point.y < spine.y + 0.005) ?? end)
    }

    // The sternum strap: a straight band between the shoulder straps, bowed out over anything in its way.
    const [left, right] = ends
    const y = (left.y + right.y) / 2
    const across: Vector3[] = []
    let bow = 0
    for (let step = 0; step <= 12; step++) {
      const t = step / 12
      const x = left.x + (right.x - left.x) * t
      const line = left.z + (right.z - left.z) * t
      bow = Math.max(bow, surfaceZ(anatomy, x, y, true, 0.008) + lift - line)
      across.push(new Vector3(x, y, line))
    }
    across.forEach((point, step) => { point.z += Math.max(0, bow) * Math.sin(Math.PI * step / 12) })
    add(new Mesh(strap(across.map(point => local(point)), across.map(() => new Vector3(0, 0, 1)), strapWidth * 0.75), strapMaterial))
    const middle = across[6].clone()
    const clasp = add(new Mesh(new CylinderGeometry(0.03, 0.03, 0.014, 24).rotateX(Math.PI / 2), metalMaterial))
    clasp.position.copy(local(middle.clone().add(new Vector3(0, 0, 0.01))))
    const jewel = add(new Mesh(new CylinderGeometry(0.018, 0.018, 0.012, 20).rotateX(Math.PI / 2), this.accent))
    jewel.position.copy(local(middle.clone().add(new Vector3(0, 0, 0.018))))
    const ring = add(new Mesh(new TorusGeometry(0.03, 0.005, 8, 24), metalMaterial))
    ring.position.copy(clasp.position).add(new Vector3(0, 0, 0.004))
    // Tile slots alternate between the straps, from the back tabs over the shoulders and down the chest.
    const [leftSlots, rightSlots] = strapSlots
    for (let index = 0; index < Math.max(leftSlots.length, rightSlots.length); index++) {
      if (leftSlots[index]) this.slots.push(leftSlots[index])
      if (rightSlots[index]) this.slots.push(rightSlots[index])
    }
    for (const slot of this.slots) slot.position.addScaledVector(slot.normal, strapThickness / 2 + 0.003)
    frame.add(this.root)
  }

  setAccent(color: number) { this.accent.color.setHex(color) }

  /** How many tiles the straps can hold. */
  get tileCapacity() { return this.slots.length }

  /**
   * One tile per patch, in the given colors (in order). With `glow` the tiles and the accent shine faintly, for a
   * pilot carrying a big pile.
   */
  showTiles(colors: readonly number[], glow: boolean) {
    const signature = colors.join(',') + (glow ? '!' : '')
    if (signature === this.tileSignature) return
    this.tileSignature = signature
    const count = Math.min(colors.length, this.slots.length)
    while (this.tiles.length < count) {
      const slot = this.slots[this.tiles.length]
      const tile = new Mesh(tileShape)
      tile.name = 'outfit:tile'
      tile.position.copy(slot.position)
      // Face out along the normal, square to the strap.
      const side = new Vector3().crossVectors(slot.along, slot.normal).normalize()
      const along = new Vector3().crossVectors(slot.normal, side)
      tile.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(side, along, slot.normal))
      this.root.add(tile)
      this.tiles.push(tile)
    }
    this.tiles.forEach((tile, index) => {
      tile.visible = index < count
      if (index < count) tile.material = this.tileMaterial(colors[index])
    })
    for (const material of this.tileMaterials.values()) {
      material.emissive.setHex(glow ? material.color.getHex() : 0)
      material.emissiveIntensity = glow ? 0.55 : 0
    }
    this.accent.emissive.copy(this.accent.color)
    this.accent.emissiveIntensity = glow ? 0.35 : 0
  }

  get materials() {
    const list: CelMaterial[] = []
    this.root.traverse(node => {
      if (node instanceof Mesh && node.name !== 'outfit:ink' && node.name !== 'outfit:tile' && !list.includes(node.material)) list.push(node.material)
    })
    return list
  }

  private tileMaterial(color: number) {
    let material = this.tileMaterials.get(color)
    if (!material) this.tileMaterials.set(color, material = cel(color, 'gear'))
    return material
  }

  dispose() {
    for (const tile of this.tiles) tile.removeFromParent()
    for (const material of this.tileMaterials.values()) material.dispose()
    disposeTree(this.root)
    this.root.removeFromParent()
  }
}


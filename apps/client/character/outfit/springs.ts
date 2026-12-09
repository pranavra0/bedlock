import {
  BufferAttribute, BufferGeometry, Color, Matrix4, Mesh, Vector3, type Material, type Object3D,
} from 'three'

/**
 * Client-only secondary motion. A chain is pinned to a point on the rig and
 * pulled toward a rest shape authored in that point's frame; dashes, jets and
 * landings fling it around. It never reads or writes simulation state.
 */

const gravity = new Vector3(0, -9.8, 0)
const step = 1 / 120
const scratch = new Vector3()
const inverse = new Matrix4()

export interface ChainSpec {
  /** Rest points in the anchor's frame, starting at the root. */
  rest: Vector3[]
  /** Pull toward the rest shape at the root and at the tip, per step. */
  stiffness: [number, number]
  damping?: number
  /** How strongly gravity acts relative to the rest pull. */
  weight?: number
}

export class SpringChain {
  readonly points: Vector3[]
  private readonly previous: Vector3[]
  private readonly lengths: number[]
  private readonly target: Vector3[]
  private accumulator = 0
  private placed = false

  constructor(private readonly anchor: Object3D, private readonly spec: ChainSpec) {
    this.points = spec.rest.map(point => point.clone())
    this.previous = spec.rest.map(point => point.clone())
    this.target = spec.rest.map(point => point.clone())
    this.lengths = spec.rest.slice(1).map((point, index) => point.distanceTo(spec.rest[index]))
  }

  /** Steps the chain in world space after the rig has been posed. */
  update(elapsed: number) {
    this.anchor.updateWorldMatrix(true, false)
    const scale = scratch.setFromMatrixScale(this.anchor.matrixWorld).x
    this.spec.rest.forEach((point, index) => this.target[index].copy(point).applyMatrix4(this.anchor.matrixWorld))
    if (!this.placed || this.points[0].distanceToSquared(this.target[0]) > 4 * scale * scale) {
      this.reset()
      return
    }
    this.accumulator = Math.min(this.accumulator + elapsed, step * 6)
    const [rootStiffness, tipStiffness] = this.spec.stiffness
    const damping = this.spec.damping ?? 0.9
    const fall = gravity.clone().multiplyScalar((this.spec.weight ?? 0.35) * step * step * scale)
    while (this.accumulator >= step) {
      this.accumulator -= step
      this.points[0].copy(this.target[0])
      for (let index = 1; index < this.points.length; index++) {
        const point = this.points[index]
        const before = this.previous[index]
        scratch.subVectors(point, before).multiplyScalar(damping)
        before.copy(point)
        point.add(scratch).add(fall)
        const along = index / (this.points.length - 1)
        point.lerp(this.target[index], rootStiffness + (tipStiffness - rootStiffness) * along)
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let index = 1; index < this.points.length; index++) {
          const length = this.lengths[index - 1] * scale
          scratch.subVectors(this.points[index], this.points[index - 1])
          const distance = scratch.length() || 1
          this.points[index].copy(this.points[index - 1]).addScaledVector(scratch, length / distance)
        }
      }
    }
  }

  reset() {
    this.anchor.updateWorldMatrix(true, false)
    this.spec.rest.forEach((point, index) => {
      this.points[index].copy(point).applyMatrix4(this.anchor.matrixWorld)
      this.previous[index].copy(this.points[index])
    })
    this.placed = true
  }
}

/** A tapered tube drawn along a chain: tails, tassels, long locks. */
export class ChainTube extends Mesh<BufferGeometry, Material> {
  private readonly sides: number
  private readonly frameSide = new Vector3()
  private readonly frameUp = new Vector3()

  constructor(readonly chain: SpringChain, private readonly radii: number[], material: Material,
    private readonly flatten = 1, colors?: { root: Color; tip: Color }, sides = 7) {
    super(new BufferGeometry(), material)
    this.sides = sides
    const rings = chain.points.length
    const count = rings * sides + 1
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
    this.geometry.setAttribute('normal', new BufferAttribute(new Float32Array(count * 3), 3))
    if (colors) {
      const color = new Float32Array(count * 3)
      const mixed = new Color()
      for (let ring = 0; ring < rings; ring++) {
        const along = ring / (rings - 1)
        mixed.copy(colors.root).lerp(colors.tip, Math.min(1, Math.max(0, (along - 0.5) / 0.45)))
        for (let side = 0; side < sides; side++) mixed.toArray(color, (ring * sides + side) * 3)
      }
      mixed.copy(colors.tip).toArray(color, (count - 1) * 3)
      this.geometry.setAttribute('color', new BufferAttribute(color, 3))
    }
    const index: number[] = []
    for (let ring = 0; ring < rings - 1; ring++) {
      for (let side = 0; side < sides; side++) {
        const a = ring * sides + side
        const b = ring * sides + (side + 1) % sides
        index.push(a, a + sides, b, b, a + sides, b + sides)
      }
    }
    const tip = count - 1
    for (let side = 0; side < sides; side++) index.push((rings - 1) * sides + side, tip, (rings - 1) * sides + (side + 1) % sides)
    this.geometry.setIndex(index)
    this.frustumCulled = false
  }

  /** Rebuilds the tube in its parent's frame from the chain's world points. */
  refresh() {
    const parent = this.parent
    if (!parent) return
    parent.updateWorldMatrix(true, false)
    inverse.copy(parent.matrixWorld).invert()
    const scale = scratch.setFromMatrixScale(parent.matrixWorld).x || 1
    const position = this.geometry.getAttribute('position') as BufferAttribute
    const normal = this.geometry.getAttribute('normal') as BufferAttribute
    const points = this.chain.points.map(point => point.clone().applyMatrix4(inverse))
    const forward = new Vector3()
    const ring = new Vector3()
    for (let index = 0; index < points.length; index++) {
      const next = points[Math.min(points.length - 1, index + 1)]
      const before = points[Math.max(0, index - 1)]
      forward.subVectors(next, before).normalize()
      if (index === 0) {
        this.frameSide.set(1, 0, 0)
        if (Math.abs(forward.dot(this.frameSide)) > 0.9) this.frameSide.set(0, 0, 1)
      }
      // Parallel transport keeps the tube from twisting.
      this.frameUp.crossVectors(forward, this.frameSide).normalize()
      this.frameSide.crossVectors(this.frameUp, forward).normalize()
      const radius = this.radii[index] / scale
      for (let side = 0; side < this.sides; side++) {
        const angle = side / this.sides * Math.PI * 2
        ring.copy(this.frameSide).multiplyScalar(Math.cos(angle) * radius)
          .addScaledVector(this.frameUp, Math.sin(angle) * radius * this.flatten)
        const at = index * this.sides + side
        position.setXYZ(at, points[index].x + ring.x, points[index].y + ring.y, points[index].z + ring.z)
        ring.normalize()
        normal.setXYZ(at, ring.x, ring.y, ring.z)
      }
    }
    const last = points[points.length - 1]
    forward.subVectors(last, points[points.length - 2]).normalize()
    position.setXYZ(position.count - 1, last.x + forward.x * 0.01 / scale, last.y + forward.y * 0.01 / scale, last.z + forward.z * 0.01 / scale)
    normal.setXYZ(normal.count - 1, forward.x, forward.y, forward.z)
    position.needsUpdate = true
    normal.needsUpdate = true
    this.geometry.computeBoundingSphere()
  }
}

/** A flat strip along a chain: scarves, capes, ribbons. */
export class ChainRibbon extends Mesh<BufferGeometry, Material> {
  constructor(readonly chain: SpringChain, private readonly widths: number[], private readonly across: Vector3,
    private readonly anchor: Object3D, material: Material) {
    super(new BufferGeometry(), material)
    const rings = chain.points.length
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(rings * 2 * 3), 3))
    const index: number[] = []
    for (let ring = 0; ring < rings - 1; ring++) {
      const a = ring * 2
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
    this.geometry.setIndex(index)
    this.frustumCulled = false
  }

  refresh() {
    const parent = this.parent
    if (!parent) return
    parent.updateWorldMatrix(true, false)
    inverse.copy(parent.matrixWorld).invert()
    const side = this.across.clone().transformDirection(this.anchor.matrixWorld).transformDirection(inverse)
    const position = this.geometry.getAttribute('position') as BufferAttribute
    this.chain.points.forEach((world, index) => {
      const point = world.clone().applyMatrix4(inverse)
      const half = this.widths[index] / 2
      position.setXYZ(index * 2, point.x - side.x * half, point.y - side.y * half, point.z - side.z * half)
      position.setXYZ(index * 2 + 1, point.x + side.x * half, point.y + side.y * half, point.z + side.z * half)
    })
    position.needsUpdate = true
    this.geometry.computeVertexNormals()
    this.geometry.computeBoundingSphere()
  }
}

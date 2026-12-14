import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, Mesh, MeshDepthMaterial, Quaternion, ShapeUtils, Vector2, Vector3,
  type BufferAttribute, type InterleavedBufferAttribute, type Object3D,
} from 'three'
import type { StageHull } from '../../../packages/shared/physics/stage'
import { staticShadowLayer, surfaceAppearance, type EnvironmentMaterials, type Finish } from './materials'
import { architectureGeometry, type ArchitecturePart } from './index-architecture'
import { makeEnvironmentInk, type InkPoint, type InkStroke } from './ink'
import type { WaterMesh, WaterOptions, WaterShape } from './water'

const box = new BoxGeometry(1, 1, 1)
type XYZ = readonly [number, number, number]

// The static paint and finish attributes let unlike surfaces share a draw.
class ArchitectureBatch {
  private readonly parts: ArchitecturePart[] = []
  private count = 0

  add(finish: Finish, positions: readonly number[], normals?: number[], colors?: number[], kinds?: ArrayLike<number>) {
    const { color, kind, rim } = surfaceAppearance(finish)
    this.parts.push({ positions, normals, colors, kinds, paint: [color.r, color.g, color.b, kind, rim] })
    this.count += positions.length / 3
  }

  *cells(size: number) {
    if (!size) {
      if (this.count) yield architectureGeometry(this.parts, this.count)
      return
    }
    // Keep each part intact for its vertical paint gradient. Oversized parts
    // (e.g. terrain) must not expand the bounds of a neighborhood.
    const cells = new Map<string, ArchitectureBatch>()
    for (const part of this.parts) {
      const p = part.positions
      if (!p.length) continue
      let left = Infinity, right = -Infinity, front = Infinity, back = -Infinity
      for (let i = 0; i < p.length; i += 3) {
        left = Math.min(left, p[i])
        right = Math.max(right, p[i])
        front = Math.min(front, p[i + 2])
        back = Math.max(back, p[i + 2])
      }
      const key = Math.max(right - left, back - front) > size ? 'large'
        : Math.floor((left + right) / (2 * size)) + ',' + Math.floor((front + back) / (2 * size))
      let cell = cells.get(key)
      if (!cell) cells.set(key, cell = new ArchitectureBatch())
      cell.parts.push(part)
      cell.count += p.length / 3
    }
    for (const cell of cells.values()) yield architectureGeometry(cell.parts, cell.count)
  }

  geometry() {
    if (this.count) return architectureGeometry(this.parts, this.count)
    return undefined
  }
}

function placedTriangles(geometry: BufferGeometry, matrix: Matrix4) {
  const point = new Vector3()
  const position = geometry.getAttribute('position')
  const indices = geometry.getIndex()
  const count = indices?.count ?? position.count
  const placed: number[] = []
  for (let i = 0; i < count; i++) {
    point.fromBufferAttribute(position, indices?.getX(i) ?? i).applyMatrix4(matrix)
    placed.push(point.x, point.y, point.z)
  }
  return placed
}

export class EnvironmentKit {
  private transform = new Matrix4()
  readonly waterMeshes: WaterMesh[] = []

  withTransform(matrix: Matrix4, draw: () => void) {
    const previous = this.transform
    this.transform = previous.clone().multiply(matrix)
    try { draw() } finally { this.transform = previous }
  }

  updateMeadow?: (eye: Vector3) => void
  architectureCellSize = 0
  private readonly arena = new ArchitectureBatch()
  private readonly setting = new ArchitectureBatch()
  private readonly shadow: number[] = []
  private readonly strokes: InkStroke[] = []

  constructor(private readonly scene: Object3D, private readonly materials: EnvironmentMaterials) {}

  frame(x: number, y: number, z: number, rotation = new Quaternion()) {
    return new KitFrame(this, new Matrix4().compose(new Vector3(x, y, z), rotation, new Vector3(1, 1, 1)))
  }

  add(finish: Finish, matrix: Matrix4, cast: boolean) {
    matrix = this.transform.clone().multiply(matrix)
    if (finish === 'water') {
      const water = new Mesh(box, this.materials.get(finish))
      water.matrix.copy(matrix)
      water.matrixAutoUpdate = false
      water.renderOrder = 5
      this.scene.add(water)
      return
    }
    const positions = placedTriangles(box, matrix)
    this.arena.add(finish, positions)
    if (cast) this.shadow.push(...positions)
  }

  mesh(finish: Finish, mesh: Mesh, cast = false) {
    mesh.applyMatrix4(this.transform)
    mesh.material = this.materials.get(finish)
    if (finish === 'leaf') mesh.renderOrder = 2
    if (cast) mesh.layers.enable(staticShadowLayer)
    this.scene.add(mesh)
  }

  water(shape: WaterShape, options: WaterOptions = {}) {
    const mesh = this.materials.water(shape, options)
    mesh.applyMatrix4(this.transform)
    this.waterMeshes.push(mesh)
    this.scene.add(mesh)
  }

  model(root: Object3D, finishes: Readonly<Record<string, Finish>>) {
    root.updateMatrixWorld(true)
    root.traverse(object => {
      if (!(object instanceof Mesh) || Array.isArray(object.material)) return
      const finish = finishes[object.material.name] ?? 'concrete'
      this.setting.add(finish, placedTriangles(object.geometry, this.transform.clone().multiply(object.matrixWorld)))
    })
  }

  triangles(finish: Finish, vertices: readonly XYZ[], faces: readonly number[]) {
    const point = new Vector3()
    const positions = faces.flatMap(index => point.set(...vertices[index]).applyMatrix4(this.transform).toArray())
    if (finish === 'cascade') {
      const sheet = new BufferGeometry()
      sheet.setAttribute('position', new Float32BufferAttribute(positions, 3))
      sheet.computeVertexNormals()
      this.mesh(finish, new Mesh(sheet))
      return
    }
    this.setting.add(finish, positions)
    for (const position of positions) this.shadow.push(position)
  }

  hull(finish: Finish, { faces, vertices }: Pick<StageHull, 'faces' | 'vertices'>, transform?: Matrix4,
    normals?: BufferAttribute | InterleavedBufferAttribute, tints?: readonly (readonly [number, number, number])[]) {
    transform = this.transform.clone().multiply(transform ?? new Matrix4())
    const normalMatrix = new Matrix3().getNormalMatrix(transform)
    const point = new Vector3()
    const positions = faces.flatMap(index => {
      const { x, y, z } = vertices[index]
      return transform ? point.set(x, y, z).applyMatrix4(transform).toArray() : [x, y, z]
    })
    const placedNormals = normals && faces.flatMap(index => {
      point.fromBufferAttribute(normals, index)
      point.applyMatrix3(normalMatrix).normalize()
      return point.toArray()
    })
    this.arena.add(finish, positions, placedNormals, tints && faces.flatMap(index => tints[index]))
    // A terrain hull has hundreds of thousands of coordinates: too many to spread as arguments.
    for (const position of positions) this.shadow.push(position)
  }

  /**
   * A scenery model's triangles, placed by `transform`, keeping their own per-vertex colors. They cast the baked
   * shadow like the rest of the architecture.
   */
  colored(finish: Finish, positions: ArrayLike<number>, normals: ArrayLike<number>, colors: ArrayLike<number>,
    transform: Matrix4, kinds?: ArrayLike<number>) {
    transform = this.transform.clone().multiply(transform)
    const point = new Vector3()
    const normalMatrix = new Matrix3().getNormalMatrix(transform)
    const placed: number[] = new Array(positions.length)
    const turned: number[] = new Array(positions.length)
    for (let i = 0; i < positions.length; i += 3) {
      point.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(transform)
      placed[i] = point.x; placed[i + 1] = point.y; placed[i + 2] = point.z
      point.set(normals[i], normals[i + 1], normals[i + 2]).applyMatrix3(normalMatrix).normalize()
      turned[i] = point.x; turned[i + 1] = point.y; turned[i + 2] = point.z
    }
    this.arena.add(finish, placed, turned, Array.from(colors), kinds)
    for (const position of placed) this.shadow.push(position)
  }

  ink(from: InkPoint, to: InkPoint, weight: number) {
    const a = new Vector3(...from).applyMatrix4(this.transform).toArray() as InkPoint
    const b = new Vector3(...to).applyMatrix4(this.transform).toArray() as InkPoint
    this.strokes.push({ from:a, to:b, weight })
  }

  build({ bakeShadow = true, drawInk = true } = {}) {
    const material = this.materials.get('architecture')
    for (const arena of this.arena.cells(this.architectureCellSize)) {
      const mesh = new Mesh(arena, material)
      mesh.name = 'Static architecture'
      this.scene.add(mesh)
    }
    const setting = this.setting.geometry()
    if (setting) {
      const mesh = new Mesh(setting, material)
      mesh.name = 'Sluice breakwater and distant ruins'
      mesh.renderOrder = 3
      this.scene.add(mesh)
    }
    let shadowCaster: Mesh<BufferGeometry, MeshDepthMaterial> | undefined
    if (bakeShadow && this.shadow.length > 0) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(this.shadow, 3))
      shadowCaster = new Mesh(geometry, new MeshDepthMaterial())
      shadowCaster.layers.set(staticShadowLayer)
      this.scene.add(shadowCaster)
    }
    const ink = drawInk && this.strokes.length > 0 ? makeEnvironmentInk(this.strokes) : undefined
    if (ink) {
      this.strokes.length = 0
      this.scene.add(ink.mesh)
    }
    return { ink, shadowCaster }
  }
}

export class KitFrame {
  constructor(private readonly kit: EnvironmentKit, private readonly transform: Matrix4) {}

  hull(finish: Finish, hull: Pick<StageHull, 'faces' | 'vertices'>, normals?: BufferAttribute | InterleavedBufferAttribute) {
    this.kit.hull(finish, hull, this.transform, normals)
  }

  stroke(path: readonly XYZ[], weight: number) {
    const points = path.map(point => new Vector3(...point).applyMatrix4(this.transform).toArray() as XYZ)
    for (let i = 1; i < points.length; i++) this.kit.ink(points[i - 1], points[i], weight)
  }

  profile(finish: Finish, outline: readonly (readonly [number, number])[], front: number, back: number) {
    const points = outline.map(([x, y]) => new Vector2(x, y))
    if (ShapeUtils.isClockWise(points)) points.reverse()
    const count = points.length
    const vertices = [front, back].flatMap(z => points.map(({ x, y }) =>
      new Vector3(x, y, z).applyMatrix4(this.transform).toArray() as XYZ))
    const indices = ShapeUtils.triangulateShape(points, [])
      .flatMap(([a, b, c]) => [a, b, c, count + c, count + b, count + a])
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count
      indices.push(i, i + count, j, j, i + count, j + count)
    }
    this.kit.triangles(finish, vertices, indices)
  }

  part(finish: Finish, center: XYZ, size: XYZ, cast = false) {
    const pose = new Matrix4().makeScale(...size).setPosition(...center)
    this.kit.add(finish, this.transform.clone().multiply(pose), cast)
  }
}

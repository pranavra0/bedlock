import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, MeshDepthMaterial, Quaternion, ShapeUtils, Vector2, Vector3,
  type BufferAttribute, type InterleavedBufferAttribute, type Object3D,
} from 'three'
import type { StageHull } from '../../../packages/shared/physics/stage'
import { staticShadowLayer, surfaceAppearance, type EnvironmentMaterials, type Finish } from './materials'
import { makeEnvironmentInk, type InkPoint, type InkStroke } from './ink'

const box = new BoxGeometry(1, 1, 1)
type XYZ = readonly [number, number, number]

// The static paint and finish attributes let unlike surfaces share a draw.
class ArchitectureBatch {
  private readonly positions: number[] = []
  private readonly colors: number[] = []
  private readonly finishes: number[] = []
  private readonly smoothNormals: { offset: number; values: number[] }[] = []

  add(finish: Finish, positions: readonly number[], normals?: number[]) {
    const { color, kind, rim } = surfaceAppearance(finish)
    if (normals) this.smoothNormals.push({ offset: this.positions.length, values: normals })
    for (const position of positions) this.positions.push(position)
    for (let i = 0; i < positions.length; i += 3) {
      this.colors.push(color.r, color.g, color.b)
      this.finishes.push(kind, rim)
    }
  }

  geometry() {
    if (!this.positions.length) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    geometry.setAttribute('finishStyle', new Float32BufferAttribute(this.finishes, 2))
    geometry.computeVertexNormals()
    const normals = geometry.getAttribute('normal').array
    for (const { offset, values } of this.smoothNormals) normals.set(values, offset)
    return geometry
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
  private readonly arena = new ArchitectureBatch()
  private readonly setting = new ArchitectureBatch()
  private readonly shadow: number[] = []
  private readonly strokes: InkStroke[] = []

  constructor(private readonly scene: Object3D, private readonly materials: EnvironmentMaterials) {}

  frame(x: number, y: number, z: number, rotation = new Quaternion()) {
    return new KitFrame(this, new Matrix4().compose(new Vector3(x, y, z), rotation, new Vector3(1, 1, 1)))
  }

  add(finish: Finish, matrix: Matrix4, cast: boolean) {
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
    mesh.material = this.materials.get(finish)
    if (finish === 'leaf') mesh.renderOrder = 2
    if (cast) mesh.layers.enable(staticShadowLayer)
    this.scene.add(mesh)
  }

  model(root: Object3D, finishes: Readonly<Record<string, Finish>>) {
    root.updateMatrixWorld(true)
    root.traverse(object => {
      if (!(object instanceof Mesh) || Array.isArray(object.material)) return
      const finish = finishes[object.material.name] ?? 'concrete'
      this.setting.add(finish, placedTriangles(object.geometry, object.matrixWorld))
    })
  }

  triangles(finish: Finish, vertices: readonly XYZ[], faces: readonly number[]) {
    const positions = faces.flatMap(index => vertices[index])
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
    normals?: BufferAttribute | InterleavedBufferAttribute) {
    const point = new Vector3()
    const positions = faces.flatMap(index => {
      const { x, y, z } = vertices[index]
      return transform ? point.set(x, y, z).applyMatrix4(transform).toArray() : [x, y, z]
    })
    const placedNormals = normals && faces.flatMap(index => {
      point.fromBufferAttribute(normals, index)
      if (transform) point.transformDirection(transform)
      return point.toArray()
    })
    this.arena.add(finish, positions, placedNormals)
    this.shadow.push(...positions)
  }

  ink(from: InkPoint, to: InkPoint, weight: number) {
    this.strokes.push({ from, to, weight })
  }

  build({ bakeShadow = true, drawInk = true } = {}) {
    const material = this.materials.get('architecture')
    const arena = this.arena.geometry()
    if (arena) {
      const mesh = new Mesh(arena, material)
      mesh.name = 'Sluice platform and transfer works'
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

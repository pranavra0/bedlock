import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3,
  type Object3D,
} from 'three'
import type { StageHull } from '../../../packages/shared/physics/stage'
import { staticShadowLayer, type EnvironmentMaterials, type Finish } from './materials'

const box = new BoxGeometry(1, 1, 1)
type XYZ = readonly [number, number, number]

export class EnvironmentKit {
  private readonly batches = new Map<string, { finish: Finish; cast: boolean; matrices: Matrix4[] }>()
  private readonly panels = new Map<Finish, number[]>()

  constructor(private readonly scene: Object3D, private readonly materials: EnvironmentMaterials) {}

  frame(x: number, y: number, z: number, rotation = new Quaternion()) {
    return new KitFrame(this, new Matrix4().compose(new Vector3(x, y, z), rotation, new Vector3(1, 1, 1)))
  }

  add(finish: Finish, matrix: Matrix4, cast: boolean) {
    const key = finish + (cast ? '/shadow' : '/detail')
    const batch = this.batches.get(key)
    if (batch) batch.matrices.push(matrix)
    else this.batches.set(key, { finish, cast, matrices: [matrix] })
  }

  hull(finish: Finish, { faces, vertices }: StageHull) {
    const positions = this.panels.get(finish) ?? []
    for (const index of faces) {
      const { x, y, z } = vertices[index]
      positions.push(x, y, z)
    }
    this.panels.set(finish, positions)
  }

  build() {
    for (const [name, { finish, cast, matrices }] of this.batches) {
      const batch = new InstancedMesh(box, this.materials.get(finish), matrices.length)
      matrices.forEach((matrix, index) => batch.setMatrixAt(index, matrix))
      batch.instanceMatrix.needsUpdate = true
      batch.computeBoundingSphere()
      batch.name = name
      if (cast) batch.layers.enable(staticShadowLayer)
      this.scene.add(batch)
    }
    this.batches.clear()
    for (const [finish, positions] of this.panels) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
      geometry.computeVertexNormals()
      const mesh = new Mesh(geometry, this.materials.get(finish))
      mesh.name = finish + '/terrain'
      mesh.layers.enable(staticShadowLayer)
      this.scene.add(mesh)
    }
    this.panels.clear()
  }
}

export class KitFrame {
  constructor(private readonly kit: EnvironmentKit, private readonly transform: Matrix4) {}

  part(finish: Finish, center: XYZ, size: XYZ, cast = false) {
    const pose = new Matrix4().makeScale(...size).setPosition(...center)
    this.kit.add(finish, this.transform.clone().multiply(pose), cast)
  }
}

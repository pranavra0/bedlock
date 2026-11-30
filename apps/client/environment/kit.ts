import {
  BoxGeometry, CylinderGeometry, Euler, ExtrudeGeometry, InstancedMesh, Matrix4, Quaternion, Shape, Vector3,
  type Object3D,
} from 'three'
import { staticShadowLayer, type EnvironmentMaterials, type Finish } from './materials'

// Cut faces read at range without putting small debris in the flight lanes.
const brokenSection = new Shape()
brokenSection.moveTo(-0.5, -0.5)
brokenSection.lineTo(0.44, -0.5)
brokenSection.lineTo(0.5, -0.12)
brokenSection.lineTo(0.37, 0.03)
brokenSection.lineTo(0.5, 0.31)
brokenSection.lineTo(0.26, 0.5)
brokenSection.lineTo(-0.5, 0.5)
brokenSection.closePath()

const forms = {
  fracture: new ExtrudeGeometry(brokenSection, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5),
  box: new BoxGeometry(1, 1, 1),
  duct: new CylinderGeometry(0.5, 0.5, 1, 8),
}

type Form = keyof typeof forms
type XYZ = readonly [number, number, number]

export class EnvironmentKit {
  private readonly batches = new Map<string, { finish: Finish; form: Form; cast: boolean; matrices: Matrix4[] }>()

  constructor(private readonly scene: Object3D, private readonly materials: EnvironmentMaterials) {}

  frame(x: number, y: number, z: number, rotation = new Quaternion()) {
    return new KitFrame(this, new Matrix4().compose(new Vector3(x, y, z), rotation, new Vector3(1, 1, 1)))
  }

  add(finish: Finish, form: Form, matrix: Matrix4, cast: boolean) {
    const key = [finish, form, cast ? 'shadow' : 'detail'].join('/')
    const batch = this.batches.get(key)
    if (batch) batch.matrices.push(matrix)
    else this.batches.set(key, { finish, form, cast, matrices: [matrix] })
  }

  build() {
    for (const [name, { finish, form, cast, matrices }] of this.batches) {
      const batch = new InstancedMesh(forms[form], this.materials.get(finish), matrices.length)
      matrices.forEach((matrix, index) => batch.setMatrixAt(index, matrix))
      batch.instanceMatrix.needsUpdate = true
      batch.computeBoundingSphere()
      batch.name = name
      if (cast) batch.layers.enable(staticShadowLayer)
      this.scene.add(batch)
    }
    this.batches.clear()
  }
}

export class KitFrame {
  constructor(private readonly kit: EnvironmentKit, private readonly transform: Matrix4) {}

  part(finish: Finish, center: XYZ, size: XYZ, form: Form = 'box', rotation?: XYZ, cast = false) {
    const quaternion = rotation ? new Quaternion().setFromEuler(new Euler(...rotation)) : new Quaternion()
    this.place(finish, form, new Vector3(...center), new Vector3(...size), quaternion, cast)
  }

  private place(finish: Finish, form: Form, center: Vector3, size: Vector3, rotation: Quaternion, cast: boolean) {
    const pose = new Matrix4().compose(center, rotation, size)
    this.kit.add(finish, form, this.transform.clone().multiply(pose), cast)
  }
}

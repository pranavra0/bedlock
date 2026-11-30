import {
  BoxGeometry, CanvasTexture, CylinderGeometry, Euler, InstancedMesh, Matrix4,
  Mesh, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3,
  type Object3D,
} from 'three'
import { staticShadowLayer, type EnvironmentMaterials, type Finish } from './materials'
import { palette } from './palette'

const forms = {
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

  addSign(matrix: Matrix4, title: string, width: number, accent: number) {
    const canvas = document.createElement('canvas')
    canvas.width = 768
    canvas.height = 180
    const context = canvas.getContext('2d')!
    const color = '#' + accent.toString(16).padStart(6, '0')
    context.fillStyle = '#' + palette.recess.toString(16).padStart(6, '0')
    context.fillRect(0, 0, 768, 180)
    context.fillStyle = color
    context.fillRect(13, 14, 742, 4)
    context.fillRect(13, 160, 742, 4)
    context.fillRect(30, 42, 11, 96)
    context.font = 'bold 84px monospace'
    context.textBaseline = 'middle'
    context.fillStyle = '#' + palette.signInk.toString(16).padStart(6, '0')
    context.fillText(title, 76, 96, 642)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = 4

    const sign = new Mesh(new PlaneGeometry(width, width * 180 / 768), this.materials.sign(texture))
    sign.matrix.copy(matrix)
    sign.matrixAutoUpdate = false
    this.scene.add(sign)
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

const one = new Vector3(1, 1, 1)

export class KitFrame {
  constructor(private readonly kit: EnvironmentKit, private readonly transform: Matrix4) {}

  part(finish: Finish, center: XYZ, size: XYZ, form: Form = 'box', rotation?: XYZ, cast = false) {
    const quaternion = rotation ? new Quaternion().setFromEuler(new Euler(...rotation)) : new Quaternion()
    this.place(finish, form, new Vector3(...center), new Vector3(...size), quaternion, cast)
  }

  sign(text: string, center: XYZ, width: number, accent: number, rotation: XYZ = [0, 0, 0]) {
    const quaternion = new Quaternion().setFromEuler(new Euler(...rotation))
    const pose = new Matrix4().compose(new Vector3(...center), quaternion, one)
    this.kit.addSign(this.transform.clone().multiply(pose), text, width, accent)
  }

  private place(finish: Finish, form: Form, center: Vector3, size: Vector3, rotation: Quaternion, cast: boolean) {
    const pose = new Matrix4().compose(center, rotation, size)
    this.kit.add(finish, form, this.transform.clone().multiply(pose), cast)
  }
}

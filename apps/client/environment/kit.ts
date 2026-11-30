import {
  BoxGeometry, CanvasTexture, CylinderGeometry, Euler, IcosahedronGeometry, InstancedMesh, Matrix4,
  Mesh, OctahedronGeometry, PlaneGeometry, Quaternion, SRGBColorSpace, TorusGeometry, Vector3,
  type Object3D,
} from 'three'
import { emissionLayer, staticShadowLayer, type EnvironmentMaterials, type Finish } from './materials'
import { palette } from './palette'

const forms = {
  box: new BoxGeometry(1, 1, 1),
  duct: new CylinderGeometry(0.5, 0.5, 1, 8),
  crystal: new OctahedronGeometry(0.5),
  ring: new TorusGeometry(0.5, 0.026, 5, 12),
  cloud: makeCloudForm(),
}
// One broad, irregular lobe repeated at different scales by the sky kit.
function makeCloudForm() {
  const geometry = new IcosahedronGeometry(1, 3)
  const vertices = geometry.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i)
    const y = vertices.getY(i)
    const z = vertices.getZ(i)
    const profile = 1 + 0.06 * Math.cos(x * 5.6 + z * 2.5) * Math.sin(y * 4.8 - z * 3.2)
    vertices.setXYZ(i, x * profile, Math.max(-0.67, y) * profile, z * profile)
  }
  return geometry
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
      if (this.materials.emits(finish)) batch.layers.enable(emissionLayer)
      this.scene.add(batch)
    }
    this.batches.clear()
  }
}

const up = new Vector3(0, 1, 0)
const one = new Vector3(1, 1, 1)

export class KitFrame {
  constructor(private readonly kit: EnvironmentKit, private readonly transform: Matrix4) {}

  part(finish: Finish, center: XYZ, size: XYZ, form: Form = 'box', rotation?: XYZ, cast = false) {
    const quaternion = rotation ? new Quaternion().setFromEuler(new Euler(...rotation)) : new Quaternion()
    this.place(finish, form, new Vector3(...center), new Vector3(...size), quaternion, cast)
  }

  pipe(finish: Finish, start: XYZ, end: XYZ, diameter: number) {
    const middle = new Vector3(...start).lerp(new Vector3(...end), 0.5)
    const axis = new Vector3(...end).sub(new Vector3(...start))
    const size = new Vector3(diameter, axis.length() * 1.002, diameter)
    this.place(finish, 'duct', middle, size, new Quaternion().setFromUnitVectors(up, axis.normalize()), false)
  }

  cable(start: XYZ, end: XYZ, sag: number, diameter = 0.065) {
    const from = new Vector3(...start)
    const to = new Vector3(...end)
    let previous = start
    for (let i = 1; i <= 9; i++) {
      const fraction = i / 9
      const point = from.clone().lerp(to, fraction)
      point.y -= sag * 4 * fraction * (1 - fraction)
      const next: XYZ = [point.x, point.y, point.z]
      this.pipe('recess', previous, next, diameter)
      previous = next
    }
  }

  fixture(x: number, y: number, z: number, width: number, yaw = 0) {
    const body = new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(up, yaw), one)
    const mount = new KitFrame(this.kit, this.transform.clone().multiply(body))
    mount.part('recess', [0, 0, 0], [width + 0.22, 0.29, 0.092])
    mount.part('hazard', [0, -0.086, 0.036], [width + 0.03, 0.047, 0.045])
    mount.part('amber', [0, 0, 0.053], [width, 0.114, 0.024])
    mount.part('lamp', [0, 0.015, 0.067], [width * 0.86, 0.037, 0.01])
  }

  vent(x: number, y: number, z: number, width: number, height: number) {
    this.part('recess', [x, y, z], [width, height, 0.026])
    for (let i = 1; i <= 4; i++) {
      this.part('trim', [x, y + (i / 5 - 0.5) * height, z + 0.018], [width * 0.82, height * 0.055, 0.025])
    }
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

import { InstancedMesh, Mesh, Object3D } from 'three'
import { model } from '../assets/models'

type Placement = readonly [x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw?: number, tilt?: number]

export function placeModules(scene: Object3D, name: string, placements: readonly Placement[]) {
  const source = model(name)
  source.updateMatrixWorld(true)
  const transform = new Object3D()
  source.traverse(object => {
    if (!(object instanceof Mesh)) return
    const batch = new InstancedMesh(object.geometry, object.material, placements.length)
    for (const [index, [x, y, z, sx, sy, sz, yaw = 0, tilt = 0]] of placements.entries()) {
      transform.position.set(x, y, z)
      transform.rotation.set(0, yaw, tilt)
      transform.scale.set(sx, sy, sz)
      transform.updateMatrix()
      batch.setMatrixAt(index, transform.matrix.multiply(object.matrixWorld))
    }
    batch.computeBoundingSphere()
    scene.add(batch)
  })
}

import { InstancedMesh, Mesh, Object3D, type Scene } from 'three'
import { model } from '../assets/models'
import { yardBoxes } from '../../../packages/content/maps/yard'
import { addStageBox } from './architecture'
import type { EnvironmentKit } from './kit'

export function buildFlightYard(kit: EnvironmentKit) {
  for (const box of yardBoxes) addStageBox(kit, box)

  const basin = kit.frame(0, 0, 0)
  basin.part('distance', [0, -26, -38], [490, 4, 465])
  for (const side of [-1, 1]) {
    // Exposed retaining courses under the suspended yard, below the fall boundary.
    basin.part('facade', [side * 47, -8, 0], [9, 15, 103])
    basin.part('steel', [side * 42, -4.5, 0], [3, 4, 99])
    basin.part('facade', [0, -9, side * 48], [87, 17, 7])
    for (const x of [-37, -25, 25, 37]) {
      basin.part('concrete', [x, -12, side * 46], [4.8, 22, 8], 'box', [side * 0.12, 0, 0])
    }
  }

  // A severed transfer station. The two halves still point across the missing span.
  const station = kit.frame(-25, 0, -105)
  station.part('facade', [-12, -9, 0], [105, 28, 27], 'fracture')
  station.part('concrete', [-27, 20, 0], [18, 79, 22], 'fracture', [0.06, 0, -0.15])
  station.part('distance', [37, 10, -9], [15, 67, 17], 'fracture', [0, -0.09, 0.16])
  station.part('concrete', [-12, 45, -2], [45, 9, 14], 'fracture', [0, 0, -0.065])
  station.part('steel', [-15, 39, -4], [34, 4.8, 11], 'fracture', [0, 0, -0.075])
  station.part('distance', [32, 37, -8], [30, 8, 13], 'fracture', [0, Math.PI, 0.18])
  station.part('hazard', [-27, 30, 11], [9, 22, 2.6], 'box', [0, 0, -0.15])
  station.part('recess', [-28, 29, 13], [5.5, 17, 1.8], 'box', [0, 0, -0.15])
  station.part('steel', [5, 30, -3], [3.2, 27, 5], 'box', [0.17, 0, 0.49])
  station.part('steel', [12, 7, 6], [14, 39, 8], 'fracture', [-0.24, 0, 0.59])

  // Feed pipes emerging from a buried pump house, with two exposed cut ends.
  const pump = kit.frame(82, 0, -68)
  pump.part('facade', [18, -3, -12], [41, 46, 36], 'fracture', [0, -0.18, 0])
  for (const [x, height, length] of [[0, 15, 36], [15, 9, 52]]) {
    pump.part('steel', [x, height, -5], [13, length, 13], 'duct', [Math.PI / 2, 0, 0])
    pump.part('hazard', [x, height, length / 2 - 5], [14.6, 2.4, 14.6], 'duct', [Math.PI / 2, 0, 0])
    pump.part('recess', [x, height, length / 2 - 3.72], [11.8, 0.17, 11.8], 'duct', [Math.PI / 2, 0, 0])
    pump.part('steel', [x, -5, length / 2 - 13], [5.3, 30, 6], 'box', [0, 0, -0.12])
  }

  // The outer viaduct falls away from the playable yard towards the old basin.
  const viaduct = kit.frame(-93, 0, -6)
  for (const [height, z] of [[3, 60], [10, 28], [17, -4], [21, -71], [20, -104]]) {
    viaduct.part('distance', [0, height - 17, z], [8, 40, 8])
    viaduct.part('facade', [0, height + 3, z], [33, 5, 15], 'fracture', [0.12, Math.PI / 2, 0])
  }
  viaduct.part('concrete', [5, 5, -37], [12, 8, 34], 'fracture', [-0.56, 0, 0.14])
  basin.part('distance', [56, -10, -204], [165, 43, 34], 'fracture', [0, -0.09, 0])
  basin.part('distance', [-98, -11, -191], [102, 36, 23], 'fracture')
  basin.part('distance', [111, 4, 92], [58, 45, 32], 'fracture', [0, 0.37, -0.1])
  basin.part('distance', [-7, -3, 128], [145, 37, 29], 'fracture', [0, 0.16, 0.04])
}

type Placement = readonly [x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw?: number, tilt?: number]

export function addYardModules(scene: Scene) {
  placeModules(scene, 'support', [-18, -11, 0, 11, 18].flatMap(x => [-3.98, 3.98]
    .map(z => [x, 5.35, z, 0.8, 1.1, 0.8, 0, -Math.PI / 2] as const)))
  placeModules(scene, 'chimney', [
    [-112, -18, -170, 34, 62, 34, 0, 0.09], [-97, -15, -185, 29, 46, 29],
    [57, -15, -158, 34, 64, 34, 0, -0.13], [77, -13, -174, 30, 51, 30], [102, -15, -184, 30, 42, 30],
    [97, -20, 130, 43, 69, 43, 0, 0.17], [-71, -21, 106, 42, 67, 42, 0, -0.09],
  ])
  placeModules(scene, 'switchhouse', [
    [22, -16, -141, 37, 34, 39, 0.4], [-77, -12, -112, 39, 39, 38, -0.25],
    [92, -20, -114, 53, 43, 47, -0.3], [141, -18, -61, 52, 38, 52, 0.3],
    [-113, -18, 53, 50, 42, 50, -0.25], [31, -19, 113, 48, 40, 41, 0.8],
  ])
}

function placeModules(scene: Scene, name: string, placements: readonly Placement[]) {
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

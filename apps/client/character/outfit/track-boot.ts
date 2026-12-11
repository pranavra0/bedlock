import { Box3, BufferGeometry, Color, Float32BufferAttribute, MathUtils, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three'
import type { Anatomy } from './anatomy'
import { cel, inked } from './paint'

// Each ring runs clockwise from the inboard edge of the squared toe.
// The proportions of the last are independent of the toes and instep.
const last = [
  [-0.56, 1], [0.56, 1], [0.92, 0.91], [1, 0.72], [0.85, 0.40],
  [0.82, 0.10], [0.56, 0], [-0.56, 0], [-0.82, 0.10], [-0.85, 0.40],
  [-1, 0.72], [-0.92, 0.91],
] as const

/** A beveled, articulated last with a closed sole and turned-in cuff. */
export function buildTrackBoots(anatomy: Anatomy, [upper, rubber, accent]: number[]) {
  const inverseBind = anatomy.body.bindMatrix.clone().invert()
  const point = new Vector3()
  const positions: number[] = []
  const joints: number[] = []
  const weights: number[] = []
  const faces: number[] = []
  const colors: number[] = []
  const swatch = new Color()

  for (const side of ['l', 'r']) {
    const ankle = anatomy.bindPosition(`foot_${side}`)
    const knee = anatomy.bindPosition(`calf_${side}`)
    const toeJoint = anatomy.bindPosition(`ball_${side}`)
    const bones = [`foot_${side}`, `calf_${side}`, `ball_${side}`].map(name =>
      anatomy.body.skeleton.bones.indexOf(anatomy.bones.get(name)!))
    const foot = new Box3()
    for (let vertex = 0; vertex < anatomy.positions.length / 3; vertex++) {
      point.fromArray(anatomy.positions, vertex * 3)
      const group = anatomy.dominant(vertex)
      if ((group !== 'foot' && group !== 'ball') || (point.x > 0) !== (ankle.x > 0)) continue
      foot.expandByPoint(point)
    }
    const width = Math.max(foot.max.x - ankle.x, ankle.x - foot.min.x)
    const heel = foot.min.z - 0.013
    const toe = foot.max.z + 0.023
    const ground = foot.min.y - 0.013
    const cuff = ankle.clone().lerp(knee, 0.28)
    const ringStart = positions.length / 3
    const heelShaft = ankle.z - 0.069
    const frontShaft = ankle.z + 0.071

    // y, half-width, heel, toe, colour on the band above this station.
    const profile = [
      [ground, width + 0.008, heel + 0.006, toe - 0.005, rubber],
      [ground + 0.007, width + 0.013, heel, toe, rubber],
      [ground + 0.021, width + 0.013, heel, toe, accent],
      [ground + 0.028, width + 0.012, heel, toe - 0.001, upper],
      [ankle.y - 0.021, width + 0.010, heel + 0.002, toe - 0.007, upper],
      [ankle.y + 0.025, width + 0.007, heelShaft, frontShaft, rubber],
      [ankle.y + 0.061, width + 0.010, heelShaft - 0.004, frontShaft, upper],
      [cuff.y - 0.041, width + 0.011, cuff.z - 0.077, cuff.z + 0.068, upper],
      [cuff.y - 0.014, width + 0.013, cuff.z - 0.079, cuff.z + 0.070, accent],
      [cuff.y, width + 0.012, cuff.z - 0.078, cuff.z + 0.068, rubber],
      [cuff.y - 0.002, width + 0.005, cuff.z - 0.069, cuff.z + 0.059, rubber],
      [cuff.y - 0.031, width + 0.007, cuff.z - 0.063, cuff.z + 0.056, rubber],
    ] as const

    const triangle = (a: number, b: number, c: number, tint: number) => {
      faces.push(a, b, c)
      swatch.set(tint)
      for (let corner = 0; corner < 3; corner++) colors.push(swatch.r, swatch.g, swatch.b)
    }
    profile.forEach(([y, halfWidth, back, front, tint], ring) => {
      last.forEach(([across, along], column) => {
        const z = MathUtils.lerp(back, front, along)
        const lip = Math.max(0, ring - 6) / 5 * (1 - along * 2) * 0.024
        point.set(ankle.x + across * halfWidth, y + lip, z).applyMatrix4(inverseBind)
        positions.push(point.x, point.y, point.z)
        const calf = MathUtils.smoothstep(y, ankle.y - 0.016, ankle.y + 0.087)
        const ball = MathUtils.smoothstep(z, toeJoint.z - 0.032, toeJoint.z + 0.022) * (1 - calf)
        joints.push(...bones, bones[0])
        weights.push(1 - calf - ball, calf, ball, 0)

        if (ring === profile.length - 1) return
        const a = ringStart + ring * last.length + column
        const b = ringStart + ring * last.length + (column + 1) % last.length
        // Cut a racing slash into the outer quarter of each boot.
        const outerQuarter = side === 'l' ? column === 2 || column === 3 : column === 9 || column === 10
        const color = ring === 4 && outerQuarter ? accent : tint
        triangle(a, b, a + last.length, color)
        triangle(b, b + last.length, a + last.length, color)
      })
    })
    for (let column = 1; column < last.length - 1; column++) {
      triangle(ringStart, ringStart + column + 1, ringStart + column, rubber)
    }
  }
  const loft = new BufferGeometry()
  loft.setAttribute('position', new Float32BufferAttribute(positions, 3))
  loft.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4))
  loft.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  loft.setIndex(faces)
  loft.computeVertexNormals()
  const geometry = loft.toNonIndexed()
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  loft.dispose()
  const mesh = new SkinnedMesh(geometry, cel(rubber, 'gear', { vertexColors: true }))
  mesh.bind(anatomy.body.skeleton, anatomy.body.bindMatrix)
  // Vertex colours carry the dyes. Keep the ink tinted like the outsole.
  inked(mesh)
  mesh.material.color.set(0xffffff)
  mesh.name = 'outfit:relay-boots'
  mesh.frustumCulled = false
  return mesh
}

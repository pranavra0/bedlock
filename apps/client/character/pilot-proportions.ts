import { MathUtils, Matrix4, Vector3, type Object3D } from 'three'
import type { BodyId } from '../../../packages/content/cosmetics/catalog'
import { pilotBody } from './outfit/anatomy'

interface Proportions {
  hipLift: number
  kneeLift: number
  hip: [width: number, depth: number]
  waist: [width: number, depth: number]
  chest: [width: number, depth: number]
  shoulders: number
  thigh: number
  calf: number
  upperArm: number
  forearm: number
  armLength: number
  head: number
}

const shapes: Record<BodyId, Proportions> = {
  a: {
    hipLift: 0.047, kneeLift: 0.024, hip: [1.05, 1.04], waist: [0.93, 0.96], chest: [1.07, 1.05],
    shoulders: 1.07, thigh: 1.13, calf: 0.97, upperArm: 1, forearm: 0.97, armLength: 1.015, head: 0.98,
  },
  b: {
    hipLift: 0.079, kneeLift: 0.033, hip: [0.98, 0.99], waist: [0.90, 0.95], chest: [1.14, 1.035],
    shoulders: 1.17, thigh: 1.015, calf: 0.96, upperArm: 1.05, forearm: 0.99, armLength: 1.02, head: 0.98,
  },
}

type Knot = readonly [at: number, value: number]
const { lerp, smoothstep } = MathUtils

function profile(knots: readonly Knot[], at: number) {
  for (let i = 1; i < knots.length; i++) {
    const [end, to] = knots[i]
    if (at > end) continue
    const [start, from] = knots[i - 1]
    return lerp(from, to, smoothstep(at, start, end))
  }
  return knots[knots.length - 1][1]
}

/** Flattens the diagonals of an oval while keeping its four axis landmarks. */
function plane(x: number, y: number, strength: number) {
  const radius = Math.hypot(x, y)
  return radius > 1e-6 ? lerp(1, radius / Math.hypot(x * x, y * y) ** 0.5, strength) : 1
}

/** Fits the loaded source before any pilot instances or outlines are made. */
export function applyPilotProportions(pilot: Object3D, body: BodyId) {
  const mesh = pilotBody(pilot)
  const shape = shapes[body]
  const { skeleton } = mesh
  pilot.updateMatrixWorld(true)
  const bind = (name: string) => pilot.getObjectByName(name)!.getWorldPosition(new Vector3())
  const head = bind('Head'), neck = bind('neck_01')
  const shoulder = bind('upperarm_l'), elbow = bind('lowerarm_l'), wrist = bind('hand_l')
  const hip = bind('thigh_l'), knee = bind('calf_l'), ankle = bind('foot_l')
  const geometry = mesh.geometry
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  geometry.computeBoundingBox()
  const crown = geometry.boundingBox!.max.y
  const waist = lerp(hip.y, shoulder.y, body === 'a' ? 0.48 : 0.49)
  const ribsStart = lerp(waist, shoulder.y, 0.30)
  const chest = lerp(waist, shoulder.y, 0.66)
  const seat = hip.y - 0.035
  const shoulderLift = shape.hipLift * 0.12
  const lift: Knot[] = [
    [ankle.y, 0], [knee.y, shape.kneeLift], [hip.y, shape.hipLift],
    [waist, shape.hipLift * 0.58], [ribsStart, shape.hipLift * 0.34],
    [chest, shape.hipLift * 0.29], [shoulder.y, shoulderLift], [neck.y + 0.022, 0],
  ]
  const width: Knot[] = [
    [seat - 0.13, 1], [seat, shape.hip[0]], [hip.y + 0.045, shape.hip[0]],
    [waist, shape.waist[0]], [chest, shape.chest[0]], [shoulder.y, shape.shoulders],
    [neck.y + 0.012, 0.94], [head.y, 1],
  ]
  const depth: Knot[] = [
    [seat - 0.14, 1], [seat, shape.hip[1]], [hip.y + 0.045, shape.hip[1]],
    [waist, shape.waist[1]], [chest, shape.chest[1]], [neck.y, 0.96], [head.y, 1],
  ]
  const legWidth: Knot[] = [
    [ankle.y, 1], [lerp(ankle.y, knee.y, 0.39), shape.calf * 0.95],
    [lerp(ankle.y, knee.y, 0.74), shape.calf], [knee.y, 0.93],
    [lerp(knee.y, hip.y, 0.32), shape.thigh * 0.95], [hip.y, shape.thigh],
  ]
  const armWidth: Knot[] = [
    [shoulder.x, shape.upperArm], [lerp(shoulder.x, elbow.x, 0.36), shape.upperArm],
    [elbow.x, 0.94], [lerp(elbow.x, wrist.x, 0.27), shape.forearm], [wrist.x, 1],
  ]
  const centerX = head.x
  const shoulderX = shoulder.x - centerX
  const wristX = wrist.x - centerX

  // One continuous field for the skin and the joints. Each region uses the
  // old bind measurements so a given recipe keeps working across the two rigs.
  function deform(x: number, y: number, z: number, out: Vector3) {
    const side = Math.sign(x - centerX)
    const across = Math.abs(x - centerX)
    const offsetZ = z - hip.z
    const torsoWidth = profile(width, y)
    const torsoDepth = profile(depth, y)
    const ribPlane = plane(across / 0.13, offsetZ / 0.09, 0.45)
    const ribs = smoothstep(y, waist, chest) * (1 - smoothstep(y, shoulder.y - 0.025, neck.y))
    const torsoPlane = lerp(1, ribPlane, ribs)
    let nx = across * torsoWidth * torsoPlane
    let ny = y + profile(lift, y)
    let nz = hip.z + offsetZ * torsoDepth * torsoPlane

    const leg = 1 - smoothstep(y, lerp(knee.y, hip.y, 0.57), lerp(knee.y, hip.y, 0.89))
    if (leg > 0) {
      const center = hip.x - centerX
      const shinZ = lerp(ankle.z, knee.z, smoothstep(y, ankle.y, knee.y))
      const legZ = lerp(shinZ, hip.z, smoothstep(y, knee.y, hip.y))
      const taper = profile(legWidth, y)
      const calfPlane = 0.55 * smoothstep(y, ankle.y, ankle.y + 0.12) * (1 - smoothstep(y, hip.y - 0.09, hip.y))
      const section = taper * plane((across - center) / 0.047, (z - legZ) / 0.057, calfPlane)
      // Fade the local leg frame out at the center seam and keep the soles fixed vertically.
      const weight = leg * smoothstep(across, 0, center * 0.55)
      nx = lerp(nx, center * lerp(1, shape.hip[0], 0.32) + (across - center) * section, weight)
      nz = lerp(nz, legZ + (z - legZ) * section, weight)
    }

    const arm = smoothstep(across, shoulderX - 0.026, shoulderX + 0.084)
      * smoothstep(y, chest - 0.05, shoulder.y - 0.042)
    if (arm > 0) {
      const armZ = lerp(lerp(shoulder.z, elbow.z, smoothstep(across, shoulderX, elbow.x - centerX)),
        wrist.z, smoothstep(across, elbow.x - centerX, wristX))
      const taper = profile(armWidth, across + centerX)
      const armPlane = 0.52 * (1 - smoothstep(across, wristX - 0.045, wristX))
      const section = taper * plane((y - shoulder.y) / 0.042, (z - armZ) / 0.042, armPlane)
      const span = Math.min(across, wristX) - shoulderX
      nx = lerp(nx, shoulderX * shape.shoulders + span * shape.armLength + Math.max(0, across - wristX), arm)
      ny = lerp(ny, shoulder.y + shoulderLift + (y - shoulder.y) * section, arm)
      nz = lerp(nz, armZ + (z - armZ) * section, arm)
    }

    const skull = smoothstep(y, neck.y - 0.005, neck.y + 0.036)
    return out.set(
      centerX + side * lerp(nx, across * shape.head, skull),
      lerp(ny, crown + (y - crown) * shape.head, skull),
      lerp(nz, head.z + (z - head.z) * shape.head, skull),
    )
  }

  // Transform the existing smooth normals by the inverse transpose of the
  // local deformation. UV seams and authored shading survive the shape edit.
  const dx = new Vector3(), dy = new Vector3(), dz = new Vector3(), sample = new Vector3()
  const point = new Vector3(), result = new Vector3(), cross = new Vector3()
  const h = 0.0001
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    deform(x + h, y, z, dx).sub(deform(x - h, y, z, sample))
    deform(x, y + h, z, dy).sub(deform(x, y - h, z, sample))
    deform(x, y, z + h, dz).sub(deform(x, y, z - h, sample))
    result.crossVectors(dy, dz).multiplyScalar(normal.getX(i))
      .addScaledVector(cross.crossVectors(dz, dx), normal.getY(i))
      .addScaledVector(cross.crossVectors(dx, dy), normal.getZ(i)).normalize()
    deform(x, y, z, point)
    position.setXYZ(i, point.x, point.y, point.z)
    normal.setXYZ(i, result.x, result.y, result.z)
  }
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()

  // The joint hierarchy and local rest rotations stay intact. Update child
  // offsets and bind matrices together before the original clips are applied.
  const moved = new Map<Object3D, Matrix4>(skeleton.bones.map(bone => {
    point.setFromMatrixPosition(bone.matrixWorld)
    return [bone, bone.matrixWorld.clone().setPosition(deform(point.x, point.y, point.z, result))]
  }))
  const inverse = new Matrix4()
  for (const bone of skeleton.bones) {
    const parent = bone.parent!
    inverse.copy(moved.get(parent) ?? parent.matrixWorld).invert()
    bone.position.setFromMatrixPosition(inverse.multiply(moved.get(bone)!))
  }
  pilot.updateMatrixWorld(true)
  skeleton.calculateInverses()

  const { animeFace, faceWidth } = mesh.userData
  const eyeX = centerX + (animeFace.eyeX - centerX) * shape.head
  const eyeY = crown + (animeFace.eyeY - crown) * shape.head
  mesh.userData = {
    ...mesh.userData, faceWidth: faceWidth * shape.head,
    animeFace: { eyeX, eyeY, eyeSize: animeFace.eyeSize * shape.head },
  }
}

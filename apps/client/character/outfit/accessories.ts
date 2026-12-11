import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DoubleSide, ExtrudeGeometry,
  Float32BufferAttribute, Group, LatheGeometry, MathUtils, Mesh, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3, type Object3D,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { HeadShape } from './anatomy'
import type { HairCrown } from './hair'
import { cel, inked } from './paint'
import { ChainRibbon, ChainTube, SpringChain } from './springs'

/**
 * Rigid props built from primitives. Head pieces are authored in the head
 * frame (+Y up, +Z toward the face, origin at the skull centre); back pieces
 * in the upper-spine frame; gunbot hats on top of the gunbot.
 */

export interface PropBuild { root: Group; chains: { chain: SpringChain; mesh: ChainTube | ChainRibbon }[]; spinners: Object3D[] }

const piece = (geometry: BufferGeometry, color: number | Color, finish: 'suit' | 'gear' | 'hair' | 'cloth' = 'suit', ink = true) => {
  const mesh = new Mesh(geometry, cel(color, finish))
  return ink ? inked(mesh, false, finish === 'cloth') : mesh
}

function at<T extends Object3D>(object: T, position: Vector3, rotation: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]) {
  object.position.copy(position)
  object.rotation.set(...rotation, 'YXZ')
  object.scale.set(...scale)
  return object
}

/** A tapered tube swept along points, closed at the tip. */
export function sweep(points: Vector3[], radii: number[], sides = 8) {
  const positions: number[] = []
  const indices: number[] = []
  let side = new Vector3(1, 0, 0)
  const forward = new Vector3()
  const upward = new Vector3()
  points.forEach((point, index) => {
    forward.subVectors(points[Math.min(points.length - 1, index + 1)], points[Math.max(0, index - 1)]).normalize()
    if (index === 0 && Math.abs(forward.dot(side)) > 0.9) side = new Vector3(0, 0, 1)
    upward.crossVectors(forward, side).normalize()
    side = new Vector3().crossVectors(upward, forward).normalize()
    for (let corner = 0; corner < sides; corner++) {
      const angle = corner / sides * Math.PI * 2
      positions.push(
        point.x + (side.x * Math.cos(angle) + upward.x * Math.sin(angle)) * radii[index],
        point.y + (side.y * Math.cos(angle) + upward.y * Math.sin(angle)) * radii[index],
        point.z + (side.z * Math.cos(angle) + upward.z * Math.sin(angle)) * radii[index])
    }
  })
  for (let ring = 0; ring < points.length - 1; ring++) {
    for (let corner = 0; corner < sides; corner++) {
      const a = ring * sides + corner
      const b = ring * sides + (corner + 1) % sides
      indices.push(a, a + sides, b, b, a + sides, b + sides)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function starShape(outer: number, inner: number, points = 5) {
  const shape = new Shape()
  for (let point = 0; point < points * 2; point++) {
    const radius = point % 2 ? inner : outer
    const angle = point / (points * 2) * Math.PI * 2 + Math.PI / 2
    if (point) shape.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
    else shape.moveTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  return shape
}

const extrude = (shape: Shape, depth: number) =>
  new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: depth * 0.4, bevelSize: depth * 0.4, bevelSegments: 2 }).center()

/** A bow: two puffy loops and a knot, facing +Z. */
function bow(size: number, color: number, knot = color) {
  const group = new Group()
  for (const side of [-1, 1]) {
    const loop = piece(new SphereGeometry(size, 12, 8), color, 'cloth')
    at(loop, new Vector3(side * size * 0.95, 0, 0), [0, 0, side * -0.35], [1.05, 0.7, 0.38])
    group.add(loop)
  }
  group.add(at(piece(new SphereGeometry(size * 0.36, 10, 8), knot, 'cloth'), new Vector3(), [0, 0, 0], [1, 1, 0.7]))
  return group
}

function ear(height: number, radius: number, outer: number, inner: number) {
  const group = new Group()
  group.add(at(piece(new ConeGeometry(radius, height, 4, 1), outer), new Vector3(0, height / 2, 0), [Math.PI / 4, 0, 0], [1, 1, 0.55]))
  group.add(at(piece(new ConeGeometry(radius * 0.6, height * 0.7, 4, 1), inner, 'suit', false), new Vector3(0, height * 0.38, radius * 0.22), [Math.PI / 4, 0, 0], [1, 1, 0.4]))
  return group
}

/** A curved triangular ear with a single, inset front panel. */
function crownEar(width: number, height: number, outer: number, inner: number) {
  const shape = new Shape()
  shape.moveTo(-width * 0.5, 0)
  shape.quadraticCurveTo(-width * 0.58, height * 0.46, -width * 0.27, height * 0.96)
  shape.quadraticCurveTo(-width * 0.21, height * 1.04, -width * 0.12, height * 0.95)
  shape.quadraticCurveTo(width * 0.38, height * 0.5, width * 0.5, 0)
  shape.quadraticCurveTo(0, -height * 0.14, -width * 0.5, 0)
  const root = new Group()
  root.add(at(piece(extrude(shape, 0.015), outer, 'cloth'), new Vector3(0, height * 0.45, 0)))
  root.add(at(piece(extrude(shape, 0.003), inner, 'cloth', false), new Vector3(width * -0.018, height * 0.47, 0.011),
    [0, 0, 0], [0.67, 0.72, 1]))
  return root
}

/** Cloth loops pinched in the middle. */
function ribbonBow(size: number, color: number, knot = color) {
  const root = new Group()
  const loop = new Shape()
  loop.moveTo(-0.56, 0)
  loop.quadraticCurveTo(0.08, 0.29, 0.44, 0.65)
  loop.quadraticCurveTo(0.66, 0.62, 0.62, 0.07)
  loop.quadraticCurveTo(0.78, -0.36, 0.47, -0.57)
  loop.quadraticCurveTo(-0.03, -0.40, -0.56, 0)
  for (const side of [-1, 1]) {
    root.add(at(piece(extrude(loop, 0.14), color, 'cloth'), new Vector3(side * size * 0.5, 0, 0), [0, side * -0.24, 0],
      [side * size, size, size]))
  }
  root.add(at(piece(new SphereGeometry(size * 0.19, 12, 8), knot, 'cloth', false), new Vector3(0, 0, size * 0.08),
    [0, 0, 0], [0.83, 1.15, 0.66]))
  return root
}

function headwearMount(head: HeadShape, hair: HairCrown, x: number, z: number) {
  const y = hair.topAt(x, z, 0.026)
  const { radius } = head
  const skull = radius.y * 0.74 * Math.sqrt(Math.max(0, 1 - (x / radius.x) ** 2 - (z / radius.z) ** 2))
  return new Vector3(x, Math.max(skull, Math.min(y, skull + 0.055)) - 0.012, z)
}

export function buildHeadwear(frame: Object3D, head: HeadShape, hair: HairCrown, id: string, colors: number[]): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const { radius } = head
  if (id === 'cat-ears' || id === 'fox-ears' || id === 'bunny-ears') {
    hair.tuck(0.024, radius.y * 0.86, radius.x * 1.04, radius.z * 1.16, 0)
  }
  switch (id) {
    case 'relay-clip': {
      const mount = headwearMount(head, hair, -radius.x * 0.79, radius.z * 0.31)
      const parts: BufferGeometry[] = []
      // Two rear-swept fins share the same beveled radio housing.
      const fin = (points: [number, number][], color: number, depth: number) => {
        const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)))
        const geometry = new ExtrudeGeometry(shape, {
          depth, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1,
        })
        const swatch = new Color(color)
        const rgb = new Float32Array(geometry.getAttribute('position').count * 3)
        for (let i = 0; i < rgb.length; i += 3) swatch.toArray(rgb, i)
        geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3))
        parts.push(geometry)
      }
      const housing = colors[2] ?? primary
      fin([[0.023, -0.024], [-0.015, -0.026], [-0.068, 0.069], [-0.037, 0.067], [0.034, -0.006]], housing, 0.016)
      fin([[0.017, -0.012], [-0.011, -0.014], [-0.081, 0.090], [-0.060, 0.086]], primary, 0.021)
      fin([[0.012, -0.016], [-0.005, -0.020], [-0.048, 0.028], [-0.032, 0.024]], second, 0.025)
      const clip = new Mesh(mergeGeometries(parts), cel(housing, 'gear', { vertexColors: true }))
      for (const part of parts) part.dispose()
      inked(clip)
      clip.material.color.set(0xffffff)
      root.add(at(clip, mount.add(new Vector3(-0.015, -0.016, 0.005)), [-0.20, -0.77, 0.07]))
      break
    }
    case 'cat-ears':
    case 'fox-ears': {
      const fox = id === 'fox-ears'
      for (const side of [-1, 1]) {
        const mount = headwearMount(head, hair, side * radius.x * (fox ? 0.66 : 0.56), radius.z * 0.15)
        const e = crownEar(radius.x * (fox ? 0.56 : 0.58), radius.y * (fox ? 0.95 : 0.69), primary, second)
        if (side > 0) e.scale.x = -1
        root.add(at(e, mount, [-0.10, side * -0.16, side * -0.28], [e.scale.x, 1, 1]))
      }
      break
    }
    case 'bunny-ears':
      for (const side of [-1, 1]) {
        const e = new Group()
        const length = radius.y * (side > 0 ? 1.38 : 1.72)
        e.add(at(piece(new SphereGeometry(1, 20, 14), primary, 'cloth'), new Vector3(0, length * 0.42, 0),
          [0, 0, 0], [0.026, length * 0.58, 0.014]))
        e.add(at(piece(new SphereGeometry(1, 16, 12), second, 'cloth', false), new Vector3(0, length * 0.48, 0.011),
          [0, 0, 0], [0.017, length * 0.42, 0.0045]))
        root.add(at(e, headwearMount(head, hair, side * radius.x * 0.34, 0.005), [0.07, side * -0.19, side * -0.32]))
      }
      break
    case 'big-bow':
      root.add(at(ribbonBow(radius.x * 0.74, primary), headwearMount(head, hair, -radius.x * 0.60, radius.z * 0.19)
        .add(new Vector3(0, 0.019, 0.023)), [-0.18, -0.35, 0.30]))
      break
    case 'beanie':
    case 'cap': {
      const knit = id === 'beanie'
      const bandY = -radius.y * (knit ? 0.04 : 0.12)
      const crown = hair.bounds(bandY, radius.x * 1.25)
      const width = MathUtils.clamp(Math.max(-crown.min.x, crown.max.x) + 0.008, radius.x * 1.05, radius.x * 1.28)
      const front = MathUtils.clamp(crown.max.z + 0.009, radius.z * 1.01, radius.z * 1.26)
      const back = MathUtils.clamp(-crown.min.z + 0.009, radius.z * 1.01, radius.z * 1.26)
      const depth = (front + back) / 2
      const centerZ = (front - back) / 2
      const height = MathUtils.clamp(crown.max.y - bandY + (knit ? 0.024 : 0.009), radius.y * 0.82, radius.y * 1.38)
      hair.tuck(bandY, height, width, depth, centerZ)
      const panels = new LatheGeometry([
        new Vector2(1, 0), new Vector2(1.015, 0.19), new Vector2(knit ? 0.99 : 0.94, 0.47),
        new Vector2(0.82, 0.72), new Vector2(0.54, 0.92), new Vector2(0.24, 0.99), new Vector2(0, 1),
      ], 36)
      const band = new LatheGeometry([
        new Vector2(0.96, 0), new Vector2(1.016, 0), new Vector2(1.035, 0.12), new Vector2(1.035, 0.91),
        new Vector2(1.018, 1), new Vector2(0.96, 1),
      ], 36)
      root.add(at(piece(panels, primary, 'cloth'), new Vector3(0, bandY, centerZ), [0, 0, 0], [width, height, depth]))
      root.add(at(piece(band, second, 'cloth', false), new Vector3(0, bandY - 0.005, centerZ),
        [0, 0, 0], [width, knit ? 0.026 : 0.013, depth]))
      if (!knit) {
        const peak = new Shape()
        peak.moveTo(-width * 0.75, depth * 0.50)
        peak.quadraticCurveTo(0, depth * 0.88, width * 0.75, depth * 0.50)
        peak.bezierCurveTo(width * 0.79, depth * 1.17, width * 0.56, depth * 1.57, 0, depth * 1.61)
        peak.bezierCurveTo(-width * 0.56, depth * 1.57, -width * 0.79, depth * 1.17, -width * 0.75, depth * 0.50)
        const bill = new ExtrudeGeometry(peak, { depth: 0.004, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 })
        root.add(at(piece(bill, second, 'cloth'), new Vector3(0, bandY + 0.005, centerZ), [-Math.PI / 2 + 0.13, 0, 0]))
        root.add(at(piece(new SphereGeometry(0.009, 12, 8), second, 'cloth', false),
          new Vector3(0, bandY + height, centerZ), [0, 0, 0], [1, 0.46, 1]))
      }
      break
    }
    case 'horns':
      for (const side of [-1, 1]) {
        const points = new CatmullRomCurve3([[0, 0, 0], [0.010, 0.031, 0], [0.028, 0.060, -0.012], [0.045, 0.077, -0.030]]
          .map(([x, y, z]) => new Vector3(side * x, y, z))).getPoints(12)
        const radii = points.map((_, index) => 0.022 * (1 - index / 12.1) ** 0.83)
        const mount = headwearMount(head, hair, side * radius.x * 0.61, radius.z * 0.21)
        root.add(at(piece(sweep(points, radii, 12), primary), mount))
        root.add(at(piece(new TorusGeometry(0.020, 0.004, 8, 20), second, 'suit', false),
          mount.clone().add(new Vector3(0, 0.009, 0)), [Math.PI / 2, 0, side * -0.15]))
      }
      break
    case 'headband': {
      const crown = hair.bounds(0, radius.x * 1.22)
      const width = Math.max(radius.x, Math.max(-crown.min.x, crown.max.x)) + 0.002
      const peak = hair.topAt(0, radius.z * 0.45, 0.029)
      const height = MathUtils.clamp(peak, radius.y * 0.65, radius.y * 1.20)
      const points = Array.from({ length: 29 }, (_, step) => {
        const angle = -1.7 + step * 3.4 / 28
        return new Vector3(width * Math.sin(angle), height * Math.cos(angle),
          radius.z * (0.17 + 0.29 * Math.cos(angle)))
      })
      const positions: number[] = []
      const indices: number[] = []
      points.forEach((point, index) => {
        const edge = point.clone().add(new Vector3(point.x / width, Math.max(0, point.y / height), 0).multiplyScalar(0.005))
        positions.push(point.x, point.y, point.z - 0.012, point.x, point.y, point.z + 0.012,
          edge.x, edge.y, point.z + 0.012, edge.x, edge.y, point.z - 0.012)
        if (index > 0) {
          for (let edge = 0; edge < 4; edge++) {
            const a = (index - 1) * 4 + edge
            const b = (index - 1) * 4 + (edge + 1) % 4
            indices.push(a, a + 4, b, b, a + 4, b + 4)
          }
        }
      })
      const ribbon = new BufferGeometry()
      ribbon.setAttribute('position', new Float32BufferAttribute(positions, 3))
      ribbon.setIndex(indices)
      ribbon.computeVertexNormals()
      root.add(new Mesh(ribbon, cel(primary, 'cloth', { side: DoubleSide })))
      root.add(at(ribbonBow(radius.x * 0.36, primary, second), points[6].clone().add(new Vector3(-0.004, 0.005, 0.01)),
        [-0.10, -0.30, 0.39]))
      break
    }
  }
  frame.add(root)
  return { root, chains: [], spinners: [] }
}

function lensShape(width: number, height: number) {
  const shape = new Shape()
  shape.moveTo(-width * 0.94, height * 0.49)
  shape.quadraticCurveTo(-width * 1.04, height * 0.86, -width * 0.62, height * 0.93)
  shape.quadraticCurveTo(width * 0.09, height * 1.06, width * 0.85, height)
  shape.quadraticCurveTo(width * 1.05, height * 1.00, width * 0.98, height * 0.59)
  shape.lineTo(width * 0.80, -height * 0.44)
  shape.quadraticCurveTo(width * 0.67, -height * 0.96, width * 0.14, -height * 0.97)
  shape.quadraticCurveTo(-width * 0.63, -height * 1.04, -width * 0.78, -height * 0.45)
  shape.closePath()
  return shape
}

function eyewear(head: HeadShape, root: Group, eyes: Vector3[], round: boolean, primary: number, tint: number) {
  const span = eyes[1].x - eyes[0].x
  const width = span * (round ? 0.38 : 0.46)
  const height = width * (round ? 1 : 0.69)
  const y = (eyes[0].y + eyes[1].y) / 2 + 0.003
  const bridgeWidth = span / 2 - width * 0.94
  const wrap = round ? 0.19 : 0.39
  // Place the whole lens in front of the brow and cheek. Its outer edge bends
  // back toward the temple, so it can't use the same setback as its inner edge.
  let lensZ = Math.max(eyes[0].z, eyes[1].z)
  eyes.forEach((eye, index) => {
    const side = index ? 1 : -1
    for (let row = -3; row <= 3; row++) {
      for (let column = -4; column <= 4; column++) {
        const x = width * column / 4
        const yAt = head.center.y + y + height * row / 3
        const zAt = head.frontAt(head.center.x + eye.x + side * x * Math.cos(wrap), yAt)
        if (zAt !== undefined) lensZ = Math.max(lensZ, zAt - head.center.z + x * Math.sin(wrap))
      }
    }
  })
  const z = lensZ + (round ? 0.006 : 0.007)
  const bridgeY = y + height * 0.52
  const bridgeZ = (head.frontAt(head.center.x, head.center.y + bridgeY) ?? head.front) - head.center.z + 0.006
  const endZ = z + width * Math.sin(wrap) * 0.85
  const temple = (points: Vector3[], thickness: number) => {
    const path = new CatmullRomCurve3(points).getPoints(12)
    root.add(piece(sweep(path, path.map(() => thickness), 8), primary, 'gear', false))
  }
  temple([new Vector3(-bridgeWidth - 0.004, y + height * 0.36, endZ),
    new Vector3(0, bridgeY, Math.max(endZ, bridgeZ)),
    new Vector3(bridgeWidth + 0.004, y + height * 0.36, endZ)], round ? 0.002 : 0.0032)
  eyes.forEach((eye, index) => {
    const side = index ? 1 : -1
    const frame = at(new Group(), new Vector3(eye.x, y, z), [0, side * wrap, 0], [side, 1, 1])
    if (round) {
      frame.add(piece(new TorusGeometry(width, 0.0024, 8, 32), primary, 'gear', false))
    } else {
      frame.add(piece(extrude(lensShape(width + 0.0028, height + 0.0026), 0.004), primary, 'gear', false))
      const glass = extrude(lensShape(width, height), 0.002)
      const colors: number[] = []
      const glassColor = new Color(primary).lerp(new Color(tint), 0.24).multiplyScalar(0.5)
      const reflection = new Color(tint)
      const position = glass.getAttribute('position')
      const color = new Color()
      for (let vertex = 0; vertex < position.count; vertex++) {
        const sky = MathUtils.smoothstep(position.getY(vertex), -height * 0.48, height)
        color.copy(glassColor).lerp(reflection, sky * 0.25)
        colors.push(color.r, color.g, color.b)
      }
      glass.setAttribute('color', new Float32BufferAttribute(colors, 3))
      frame.add(at(new Mesh(glass, cel(0xffffff, 'gear', { vertexColors: true })), new Vector3(0, 0, 0.003)))
    }
    root.add(frame)
    frame.updateMatrix()
    const hinge = new Vector3(width * 0.98, height * 0.49, -0.001).applyMatrix4(frame.matrix)
    temple([hinge, new Vector3(side * head.radius.x * 0.99, hinge.y, z - 0.020),
      new Vector3(side * head.radius.x * 1.02, y + 0.003, -head.radius.z * 0.04),
      new Vector3(side * head.radius.x * 0.93, y - 0.014, -head.radius.z * 0.25)], round ? 0.0024 : 0.0042)
  })
}

export function buildFaceGear(frame: Object3D, head: HeadShape, id: string, colors: number[]): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const { radius } = head
  const eyes = head.eyes.map(eye => eye.center.clone().sub(head.center))
  const eyeY = (eyes[0].y + eyes[1].y) / 2
  const front = head.front - head.center.z
  switch (id) {
    case 'goggles': {
      const strap = new LatheGeometry([new Vector2(1.00, 0), new Vector2(1.025, 0), new Vector2(1.025, 1), new Vector2(1.00, 1)], 32)
      root.add(at(piece(strap, primary, 'gear', false), new Vector3(0, radius.y * 0.33, -0.004),
        [0.20, 0, 0], [radius.x * 1.06, 0.015, radius.z * 1.06]))
      for (const side of [-1, 1]) {
        const lens = new Group()
        const cup = radius.x * 0.31
        lens.add(at(piece(new CylinderGeometry(cup, cup * 1.06, 0.014, 24), primary), new Vector3(), [Math.PI / 2, 0, 0]))
        lens.add(at(piece(new CylinderGeometry(cup * 0.78, cup * 0.82, 0.004, 24), second, 'gear', false),
          new Vector3(0, 0, 0.008), [Math.PI / 2, 0, 0]))
        root.add(at(lens, new Vector3(side * radius.x * 0.33, radius.y * 0.22, front + 0.004), [-0.23, side * 0.24, 0]))
      }
      break
    }
    case 'visor':
    case 'round-glasses':
      eyewear(head, root, eyes, id === 'round-glasses', primary, second)
      break
    case 'mask': {
      const points: number[] = []
      const indices: number[] = []
      const columns = 24
      for (let column = 0; column <= columns; column++) {
        const t = (2 * column / columns) - 1
        const face = 1 - t * t
        const x = radius.x * t * 0.84
        const z = MathUtils.lerp(radius.z * 0.35, front + 0.008, face)
        const top = eyeY - 0.027 - 0.008 * Math.abs(t)
        const middle = eyeY - 0.040 - 0.012 * face
        const bottom = eyeY - 0.041 - 0.044 * face
        for (const [y, offset] of [[top, 0.006], [middle, 0.014], [bottom, 0.006]]) {
          const surface = head.frontAt(head.center.x + x, head.center.y + y)
          points.push(x, y, surface === undefined ? z : surface - head.center.z + offset * face + 0.003)
        }
        if (column > 0) {
          const a = (column - 1) * 3
          for (let row = a; row <= a + 1; row++) indices.push(row, row + 1, row + 3, row + 1, row + 4, row + 3)
        }
      }
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
      geometry.setIndex(indices)
      geometry.computeVertexNormals()
      root.add(new Mesh(geometry, cel(primary, 'cloth', { side: DoubleSide })))
      for (const side of [-1, 1]) {
        const points = [new Vector3(side * radius.x * 0.83, eyeY - 0.037, radius.z * 0.36),
          new Vector3(side * radius.x * 0.96, eyeY - 0.016, radius.z * 0.05)]
        root.add(piece(sweep(points, [0.003, 0.0026]), second, 'cloth', false))
      }
      break
    }
    case 'kitsune': {
      const mask = new Group()
      const shape = new Shape()
      shape.moveTo(0, -0.066)
      shape.bezierCurveTo(-0.022, -0.054, -0.063, -0.024, -0.058, 0.012)
      shape.lineTo(-0.050, 0.071)
      shape.quadraticCurveTo(-0.045, 0.078, -0.018, 0.038)
      shape.quadraticCurveTo(0, 0.044, 0.018, 0.038)
      shape.quadraticCurveTo(0.045, 0.078, 0.050, 0.071)
      shape.lineTo(0.058, 0.012)
      shape.bezierCurveTo(0.063, -0.024, 0.022, -0.054, 0, -0.066)
      mask.add(piece(extrude(shape, 0.008), primary))
      for (const side of [-1, 1]) {
        mask.add(at(piece(new SphereGeometry(0.021, 16, 8), second, 'suit', false), new Vector3(side * 0.026, 0.01, 0.006),
          [0, 0, side * 0.40], [1, 0.19, 0.12]))
        mask.add(at(piece(new ConeGeometry(0.010, 0.028, 3), second, 'suit', false), new Vector3(side * 0.042, 0.047, 0.004),
          [0, 0, side * 0.21], [1, 1, 0.15]))
      }
      mask.add(at(piece(new SphereGeometry(0.008, 12, 8), second, 'suit', false), new Vector3(0, -0.046, 0.006),
        [0, 0, 0], [1, 0.53, 0.35]))
      root.add(at(mask, new Vector3(-radius.x * 0.83, radius.y * 0.30, front * 0.66), [-0.20, -0.62, -0.31]))
      break
    }
  }
  frame.add(root)
  return { root, chains: [], spinners: [] }
}

/** Items carried on the upper back, in the spine frame. `width` is the shoulder span. */
export function buildBackItem(frame: Object3D, id: string, colors: number[], width: number, depth: number): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const chains: PropBuild['chains'] = []
  switch (id) {
    case 'scarf': {
      root.add(at(piece(new TorusGeometry(1, 0.32, 8, 24), primary, 'cloth'), new Vector3(0, 0.1, 0.01), [Math.PI / 2 - 0.12, 0, 0], [width * 0.33, depth * 0.62, 0.11]))
      for (const side of [-1, 1]) {
        const rest = [0, 1, 2, 3, 4, 5, 6].map(step => new Vector3(side * 0.04 + side * step * 0.015, 0.08 - step * 0.07, -depth * 0.55 - step * 0.05))
        const chain = new SpringChain(frame, { rest, stiffness: [0.12, 0.02], damping: 0.88, weight: 0.45 })
        const mesh = new ChainRibbon(chain, rest.map((_, index) => 0.075 - index * 0.004), new Vector3(1, 0, 0), frame, cel(primary, 'cloth', { side: DoubleSide }))
        chains.push({ chain, mesh })
      }
      break
    }
    case 'back-bow': {
      const b = bow(0.1, primary)
      at(b, new Vector3(0, -0.32, -depth * 0.62), [0, Math.PI, 0])
      root.add(b)
      for (const side of [-1, 1]) {
        const rest = [0, 1, 2, 3, 4, 5].map(step => new Vector3(side * (0.03 + step * 0.02), -0.33 - step * 0.075, -depth * 0.66 - step * 0.02))
        const chain = new SpringChain(frame, { rest, stiffness: [0.14, 0.03], damping: 0.88, weight: 0.4 })
        const mesh = new ChainRibbon(chain, rest.map(() => 0.06), new Vector3(1, 0, 0), frame, cel(primary, 'cloth', { side: DoubleSide }))
        chains.push({ chain, mesh })
      }
      break
    }
    case 'wings':
      for (const side of [-1, 1]) {
        const wing = new Group()
        for (let blade = 0; blade < 3; blade++) {
          wing.add(at(piece(new BoxGeometry(0.26 - blade * 0.05, 0.045, 0.012), blade === 0 ? second : primary, 'gear'),
            new Vector3(side * (0.13 - blade * 0.02), -blade * 0.055, 0), [0, 0, side * (0.35 + blade * 0.22)]))
        }
        root.add(at(wing, new Vector3(side * 0.08, 0.02, -depth * 0.62)))
      }
      root.add(at(piece(new BoxGeometry(0.09, 0.12, 0.05), primary, 'gear'), new Vector3(0, -0.02, -depth * 0.6)))
      break
    case 'cape': {
      const rest = [0, 1, 2, 3, 4, 5, 6, 7].map(step => new Vector3(0, 0.1 - step * 0.1, -depth * 0.62 - step * 0.02))
      const chain = new SpringChain(frame, { rest, stiffness: [0.2, 0.025], damping: 0.9, weight: 0.5 })
      const mesh = new ChainRibbon(chain, rest.map((_, index) => width * (0.82 + index * 0.06)), new Vector3(1, 0, 0), frame,
        cel(primary, 'cloth', { side: DoubleSide }))
      chains.push({ chain, mesh })
      root.add(at(piece(new SphereGeometry(0.02, 10, 8), second, 'gear'), new Vector3(-width * 0.32, 0.12, depth * 0.3)))
      root.add(at(piece(new SphereGeometry(0.02, 10, 8), second, 'gear'), new Vector3(width * 0.32, 0.12, depth * 0.3)))
      break
    }
  }
  frame.add(root)
  return { root, chains, spinners: [] }
}

/** The hood, collars and bows that come with some tops and outerwear, in the spine frame. */
export function buildGarmentExtras(frame: Object3D, id: string, colors: number[], width: number, depth: number): PropBuild {
  const [primary, second = primary, accent = second] = colors
  const root = new Group()
  root.name = `outfit:${id}:extras`
  const chains: PropBuild['chains'] = []
  switch (id) {
    case 'hoodie': {
      const geometry = new BufferGeometry()
      const positions: number[] = []
      const contact: number[] = []
      const indices: number[] = []
      const steps = 32
      for (let step = 0; step <= steps; step++) {
        const angle = step / steps * Math.PI * 2
        const forward = Math.cos(angle)
        const back = (1 - forward) * 0.5
        const x = Math.sin(angle) * width * 0.34
        const z = (forward * 0.48 - 0.34) * depth
        const y = 0.102 - back * 0.064
        positions.push(x * 0.84, y - 0.009, z + back * 0.010,
          x, y, z - back * 0.012, x * 1.06, y - 0.015 - back * 0.018, z - back * 0.031,
          x * 0.94, y - 0.030 - back * 0.047, z - back * 0.022)
        for (const shade of [0.58, 1, 1, 0.72]) contact.push(shade, shade, shade)
        if (step > 0) {
          const at = (step - 1) * 4
          for (let row = at; row < at + 3; row++) indices.push(row, row + 4, row + 1, row + 1, row + 4, row + 5)
        }
      }
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
      geometry.setAttribute('color', new Float32BufferAttribute(contact, 3))
      geometry.setIndex(indices)
      geometry.computeVertexNormals()
      root.add(new Mesh(geometry, cel(primary, 'cloth', { side: DoubleSide, vertexColors: true })))
      for (const side of [-1, 1]) {
        const rest = [[0.049, 0.091, 0.29], [0.043, 0.063, 0.43], [0.040, 0.033, 0.60],
          [0.041, -0.006, 0.67], [0.046, -0.041, 0.69]].map(([x, y, z]) => new Vector3(side * x, y, depth * z))
        const chain = new SpringChain(frame, { rest, stiffness: [0.3, 0.08], damping: 0.85, weight: 0.4 })
        const mesh = new ChainTube(chain, rest.map((_, index) => index === 4 ? 0.004 : 0.0025), cel(second, 'cloth'), 1, undefined, 6)
        chains.push({ chain, mesh })
      }
      break
    }
    case 'sailor': {
      const collar = new BoxGeometry(width * 0.62, 0.17, 0.01)
      root.add(at(piece(collar, second, 'cloth'), new Vector3(0, 0.04, -depth * 0.56), [0.18, 0, 0]))
      const b = bow(0.035, accent)
      root.add(at(b, new Vector3(0, -0.04, depth * 0.6)))
      break
    }
    case 'bomber':
      // A narrow rib-knit collar standing around the neck.
      root.add(at(piece(new TorusGeometry(1, 0.2, 8, 24), second, 'cloth'), new Vector3(0, 0.135, -0.01), [Math.PI / 2 - 0.18, 0, 0], [width * 0.24, depth * 0.48, 0.07]))
      break
  }
  frame.add(root)
  return { root, chains, spinners: [] }
}

/** Cargo pockets and jet-boot pods, in thigh and calf frames. */
export function buildLimbExtras(frames: { thigh: { frame: Object3D; side: number }[]; calf: { frame: Object3D; side: number }[] },
  id: string, colors: number[]): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  if (id === 'cargo') {
    for (const { frame, side } of frames.thigh) {
      frame.add(at(piece(new BoxGeometry(0.03, 0.11, 0.085), primary, 'cloth'), new Vector3(side * 0.085, -0.2, 0.0), [0, 0, side * 0.05]))
    }
  }
  if (id === 'jet-boots') {
    for (const { frame } of frames.calf) {
      const pod = new Group()
      pod.add(piece(new CylinderGeometry(0.03, 0.038, 0.13, 10), primary, 'gear'))
      pod.add(at(piece(new CylinderGeometry(0.026, 0.03, 0.02, 10), second, 'gear'), new Vector3(0, -0.07, 0)))
      frame.add(at(pod, new Vector3(0, -0.2, -0.075)))
    }
  }
  return { root, chains: [], spinners: [] }
}

/** A hat or bow for the gunbot. `top` is the top of the gunbot in its own frame; `size` its width. */
export function buildGunbotGear(id: string, colors: number[], size: number): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const spinners: Object3D[] = []
  const s = size
  switch (id) {
    case 'propeller': {
      const dome = new SphereGeometry(s * 0.32, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2)
      root.add(piece(dome, primary))
      const blades = new Group()
      blades.add(at(piece(new BoxGeometry(s * 0.7, s * 0.02, s * 0.09), second, 'gear'), new Vector3()))
      blades.add(at(piece(new BoxGeometry(s * 0.09, s * 0.02, s * 0.7), second, 'gear'), new Vector3()))
      blades.position.y = s * 0.38
      root.add(blades, at(piece(new CylinderGeometry(s * 0.02, s * 0.02, s * 0.08, 6), second, 'gear'), new Vector3(0, s * 0.33, 0)))
      spinners.push(blades)
      break
    }
    case 'crown': {
      root.add(piece(new CylinderGeometry(s * 0.27, s * 0.27, s * 0.1, 14, 1, true), primary, 'gear'))
      for (let point = 0; point < 5; point++) {
        const angle = point / 5 * Math.PI * 2
        root.add(at(piece(new ConeGeometry(s * 0.06, s * 0.16, 4), primary, 'gear'), new Vector3(Math.sin(angle) * s * 0.25, s * 0.12, Math.cos(angle) * s * 0.25)))
      }
      break
    }
    case 'gunbot-ears':
      for (const side of [-1, 1]) root.add(at(ear(s * 0.3, s * 0.15, primary, second), new Vector3(side * s * 0.22, -s * 0.04, 0), [0, 0, side * -0.35]))
      break
    case 'tophat':
      root.add(at(piece(new CylinderGeometry(s * 0.2, s * 0.22, s * 0.34, 14), primary), new Vector3(0, s * 0.19, 0)))
      root.add(at(piece(new CylinderGeometry(s * 0.34, s * 0.34, s * 0.025, 16), primary), new Vector3(0, s * 0.02, 0)))
      root.add(at(piece(new CylinderGeometry(s * 0.215, s * 0.215, s * 0.06, 14), second, 'suit', false), new Vector3(0, s * 0.07, 0)))
      root.rotation.z = 0.2
      break
    case 'bowtie': {
      const b = bow(s * 0.12, primary)
      root.add(b)
      root.userData.underneath = true
      break
    }
  }
  return { root, chains: [], spinners }
}

/** A charm hanging from the katana's pommel on a short cord. */
export function buildCharm(anchor: Object3D, id: string, colors: number[]): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const rest = [0, 1, 2, 3, 4].map(step => new Vector3(0, -0.16 - step * 0.03, 0))
  const chain = new SpringChain(anchor, { rest, stiffness: [0.1, 0.01], damping: 0.92, weight: 0.8 })
  const cord = new ChainTube(chain, rest.map(() => 0.0035), cel(second, 'suit'), 1, undefined, 4)
  let ornament: Mesh
  switch (id) {
    case 'bell':
      ornament = piece(new SphereGeometry(0.022, 12, 10), primary, 'gear')
      break
    case 'tassel':
      ornament = piece(new ConeGeometry(0.018, 0.06, 8), primary)
      ornament.rotation.x = Math.PI
      break
    default:
      ornament = piece(extrude(starShape(0.026, 0.011), 0.008), primary, 'gear')
  }
  root.add(ornament)
  return { root, chains: [{ chain, mesh: cord }], spinners: [], ornament } as PropBuild & { ornament: Mesh }
}

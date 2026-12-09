import {
  BoxGeometry, BufferGeometry, DoubleSide, ConeGeometry, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, Mesh, Shape,
  SphereGeometry, TorusGeometry, Vector3, type Object3D,
} from 'three'
import type { HeadShape } from './anatomy'
import { cel, inked } from './paint'
import { ChainRibbon, ChainTube, SpringChain } from './springs'

/**
 * Rigid props built from primitives. Head pieces are authored in the head
 * frame (+Y up, +Z toward the face, origin at the skull centre); back pieces
 * in the upper-spine frame; gunbot hats on top of the gunbot.
 */

export interface PropBuild { root: Group; chains: { chain: SpringChain; mesh: ChainTube | ChainRibbon }[]; spinners: Object3D[] }

const piece = (geometry: BufferGeometry, color: number, finish: 'suit' | 'gear' | 'hair' = 'suit', ink = true) => {
  const mesh = new Mesh(geometry, cel(color, finish))
  return ink ? inked(mesh) : mesh
}

function at<T extends Object3D>(object: T, position: Vector3, rotation: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]) {
  object.position.copy(position)
  object.rotation.set(...rotation, 'YXZ')
  object.scale.set(...scale)
  return object
}

function scalp(head: HeadShape, theta: number, phi: number, lift = 1.1) {
  const { radius } = head
  return new Vector3(Math.sin(theta) * Math.cos(phi) * radius.x * lift, Math.sin(phi) * radius.y * lift, Math.cos(theta) * Math.cos(phi) * radius.z * lift)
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

function heartShape(size: number) {
  const shape = new Shape()
  shape.moveTo(0, -size * 0.6)
  shape.bezierCurveTo(-size * 1.2, size * 0.2, -size * 0.5, size * 1.1, 0, size * 0.45)
  shape.bezierCurveTo(size * 0.5, size * 1.1, size * 1.2, size * 0.2, 0, -size * 0.6)
  return shape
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
    const loop = piece(new SphereGeometry(size, 12, 8), color)
    at(loop, new Vector3(side * size * 0.95, 0, 0), [0, 0, side * -0.35], [1.05, 0.7, 0.38])
    group.add(loop)
  }
  group.add(at(piece(new SphereGeometry(size * 0.36, 10, 8), knot), new Vector3(), [0, 0, 0], [1, 1, 0.7]))
  return group
}

function ear(height: number, radius: number, outer: number, inner: number) {
  const group = new Group()
  group.add(at(piece(new ConeGeometry(radius, height, 4, 1), outer), new Vector3(0, height / 2, 0), [Math.PI / 4, 0, 0], [1, 1, 0.55]))
  group.add(at(piece(new ConeGeometry(radius * 0.6, height * 0.7, 4, 1), inner, 'suit', false), new Vector3(0, height * 0.38, radius * 0.22), [Math.PI / 4, 0, 0], [1, 1, 0.4]))
  return group
}

export function buildHeadwear(frame: Object3D, head: HeadShape, id: string, colors: number[]): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const chains: PropBuild['chains'] = []
  const { radius } = head
  switch (id) {
    case 'cat-ears':
    case 'fox-ears':
      for (const side of [-1, 1]) {
        const fox = id === 'fox-ears'
        const e = ear(fox ? 0.13 : 0.095, fox ? 0.055 : 0.05, primary, second)
        at(e, scalp(head, side * 0.82, 0.98, 1.0), [side * -0.15, -0.1, side * -0.5])
        root.add(e)
      }
      break
    case 'bunny-ears':
      for (const side of [-1, 1]) {
        const e = new Group()
        e.add(at(piece(new SphereGeometry(0.04, 12, 10), primary), new Vector3(0, 0.11, 0), [0, 0, 0], [0.75, 2.9, 0.38]))
        e.add(at(piece(new SphereGeometry(0.026, 10, 8), second, 'suit', false), new Vector3(0, 0.11, 0.012), [0, 0, 0], [0.7, 3.2, 0.3]))
        at(e, scalp(head, side * 0.45, 1.2, 0.96), side > 0 ? [0, -0.2, -0.95] : [0, 0.2, 0.25])
        root.add(e)
      }
      break
    case 'big-bow': {
      const b = bow(0.06, primary)
      at(b, scalp(head, -0.75, 1.05, 1.08), [-0.75, -0.3, 0.35])
      root.add(b)
      break
    }
    case 'beanie': {
      const dome = new SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52)
      root.add(at(piece(dome, primary), new Vector3(0, radius.y * 0.12, -radius.z * 0.05), [-0.18, 0, 0], [radius.x * 1.2, radius.y * 1.18, radius.z * 1.16]))
      root.add(at(piece(new TorusGeometry(1, 0.13, 8, 28), second), new Vector3(0, radius.y * 0.2, -radius.z * 0.05), [Math.PI / 2 - 0.18, 0, 0], [radius.x * 1.18, radius.z * 1.15, 0.12]))
      root.add(at(piece(new SphereGeometry(0.04, 12, 10), second), new Vector3(0, radius.y * 1.42, -radius.z * 0.32)))
      break
    }
    case 'cap': {
      const dome = new SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5)
      root.add(at(piece(dome, primary), new Vector3(0, radius.y * 0.2, 0), [-0.12, 0, 0], [radius.x * 1.15, radius.y * 1.1, radius.z * 1.12]))
      const brim = new CylinderGeometry(0.075, 0.075, 0.008, 18, 1, false, -Math.PI / 2, Math.PI)
      root.add(at(piece(brim, second), new Vector3(0, radius.y * 0.33, -radius.z * 1.0), [0.15, Math.PI, 0], [1.1, 1, 1]))
      root.add(at(piece(new SphereGeometry(0.012, 8, 6), second), new Vector3(0, radius.y * 1.28, -radius.z * 0.1)))
      break
    }
    case 'horns':
      for (const side of [-1, 1]) {
        const points = [0, 1, 2, 3, 4, 5].map(step => new Vector3(side * (0.02 * step), 0.03 * step - 0.0025 * step * step, -0.012 * step * step / 3))
        const radii = points.map((_, index) => 0.028 * (1 - index / 5.2))
        const horn = piece(sweep(points, radii), primary)
        at(horn, scalp(head, side * 0.62, 1.0, 0.98))
        root.add(horn)
        root.add(at(piece(new TorusGeometry(0.026, 0.008, 6, 14), second), scalp(head, side * 0.62, 1.0, 1.02), [Math.PI / 2, 0, 0]))
      }
      break
    case 'headband': {
      root.add(at(piece(new TorusGeometry(1, 0.1, 6, 32), primary), new Vector3(0, radius.y * 0.38, radius.z * 0.08), [Math.PI / 2 - 0.42, 0, 0], [radius.x * 1.12, radius.z * 1.1, 0.12]))
      const b = bow(0.04, primary, second)
      at(b, scalp(head, -1.45, 0.62, 1.1), [-1.45, 0, 0.2])
      root.add(b)
      break
    }
  }
  frame.add(root)
  return { root, chains, spinners: [] }
}

export function buildFaceGear(frame: Object3D, head: HeadShape, id: string, colors: number[]): PropBuild {
  const [primary, second = primary] = colors
  const root = new Group()
  root.name = `outfit:${id}`
  const { radius } = head
  const eyes = head.eyes.length === 2 ? head.eyes.map(eye => eye.center.clone().sub(head.center)) : [
    new Vector3(-radius.x * 0.45, -radius.y * 0.5, radius.z), new Vector3(radius.x * 0.45, -radius.y * 0.5, radius.z)]
  const eyeY = (eyes[0].y + eyes[1].y) / 2
  const front = head.front - head.center.z
  switch (id) {
    case 'goggles': {
      root.add(at(piece(new TorusGeometry(1, 0.09, 6, 30), primary), new Vector3(0, radius.y * 0.45, 0), [Math.PI / 2 - 0.3, 0, 0], [radius.x * 1.14, radius.z * 1.1, 0.1]))
      for (const side of [-1, 1]) {
        const lens = new Group()
        lens.add(at(piece(new CylinderGeometry(0.028, 0.03, 0.022, 16), primary), new Vector3(), [Math.PI / 2, 0, 0]))
        lens.add(at(piece(new CylinderGeometry(0.022, 0.022, 0.006, 16), second, 'gear', false), new Vector3(0, 0, 0.011), [Math.PI / 2, 0, 0]))
        at(lens, scalp(head, side * 0.33, 0.52, 1.13), [side * 0.33, -0.45, 0])
        root.add(lens)
      }
      break
    }
    case 'visor': {
      const band = new CylinderGeometry(1, 1, 1, 24, 1, true, -1.15, 2.3)
      root.add(at(piece(band, primary, 'gear'), new Vector3(0, eyeY + 0.004, 0), [0, 0, 0], [radius.x * 1.18, 0.038, front * 1.1]))
      for (const side of [-1, 1]) {
        const h = piece(extrude(heartShape(0.018), 0.003), second, 'gear', false)
        at(h, new Vector3(eyes[side < 0 ? 0 : 1].x * 1.05, eyeY + 0.004, front * 1.12))
        root.add(h)
      }
      break
    }
    case 'round-glasses':
      for (const eye of eyes) {
        root.add(at(piece(new TorusGeometry(0.026, 0.0035, 6, 20), primary, 'gear'), new Vector3(eye.x * 1.05, eyeY + 0.004, front + 0.012)))
      }
      root.add(at(piece(new CylinderGeometry(0.003, 0.003, Math.abs(eyes[1].x - eyes[0].x) * 0.35, 6), primary, 'gear'), new Vector3(0, eyeY + 0.01, front + 0.014), [0, 0, Math.PI / 2]))
      break
    case 'mask': {
      const cloth = new SphereGeometry(1, 18, 10, -1.3, 2.6, Math.PI * 0.5, Math.PI * 0.35)
      root.add(at(piece(cloth, primary), new Vector3(0, eyeY - 0.004, -0.01), [0, Math.PI / 2 - Math.PI / 2, 0], [radius.x * 1.12, radius.y * 1.05, front * 1.08]))
      break
    }
    case 'kitsune': {
      const mask = new Group()
      mask.add(at(piece(new SphereGeometry(0.06, 14, 10), primary), new Vector3(), [0, 0, 0], [0.85, 1, 0.45]))
      mask.add(at(piece(new ConeGeometry(0.025, 0.05, 6), primary), new Vector3(0, -0.02, 0.03), [Math.PI / 2, 0, 0], [1, 1, 0.8]))
      for (const side of [-1, 1]) {
        mask.add(at(piece(new ConeGeometry(0.02, 0.05, 4), primary), new Vector3(side * 0.035, 0.06, -0.005), [0, 0, side * -0.3]))
        mask.add(at(piece(new BoxGeometry(0.018, 0.004, 0.004), second, 'suit', false), new Vector3(side * 0.022, 0.008, 0.028), [0, 0, side * 0.4]))
      }
      at(mask, scalp(head, -1.25, 0.35, 1.18), [-1.25, 0, 0.15])
      root.add(mask)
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
      root.add(at(piece(new TorusGeometry(1, 0.32, 8, 24), primary), new Vector3(0, 0.1, 0.01), [Math.PI / 2 - 0.12, 0, 0], [width * 0.33, depth * 0.62, 0.11]))
      for (const side of [-1, 1]) {
        const rest = [0, 1, 2, 3, 4, 5, 6].map(step => new Vector3(side * 0.04 + side * step * 0.015, 0.08 - step * 0.07, -depth * 0.55 - step * 0.05))
        const chain = new SpringChain(frame, { rest, stiffness: [0.12, 0.02], damping: 0.88, weight: 0.45 })
        const mesh = new ChainRibbon(chain, rest.map((_, index) => 0.075 - index * 0.004), new Vector3(1, 0, 0), frame, cel(primary, 'suit', { side: DoubleSide }))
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
        const mesh = new ChainRibbon(chain, rest.map(() => 0.06), new Vector3(1, 0, 0), frame, cel(primary, 'suit', { side: DoubleSide }))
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
        cel(primary, 'suit', { side: DoubleSide }))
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
      root.add(at(piece(new TorusGeometry(1, 0.42, 10, 24), primary), new Vector3(0, 0.12, -depth * 0.2), [Math.PI / 2 + 0.5, 0, 0], [width * 0.3, depth * 0.62, 0.16]))
      for (const side of [-1, 1]) {
        const rest = [0, 1, 2, 3].map(step => new Vector3(side * 0.035, 0.08 - step * 0.045, depth * 0.62 + 0.012))
        const chain = new SpringChain(frame, { rest, stiffness: [0.3, 0.08], damping: 0.85, weight: 0.4 })
        const mesh = new ChainTube(chain, rest.map((_, index) => index === 3 ? 0.008 : 0.004), cel(second, 'suit'), 1, undefined, 5)
        chains.push({ chain, mesh })
      }
      break
    }
    case 'sailor': {
      const collar = new BoxGeometry(width * 0.62, 0.17, 0.01)
      root.add(at(piece(collar, second), new Vector3(0, 0.04, -depth * 0.56), [0.18, 0, 0]))
      const b = bow(0.035, accent)
      root.add(at(b, new Vector3(0, -0.04, depth * 0.6)))
      break
    }
    case 'bomber':
      // A narrow rib-knit collar standing around the neck.
      root.add(at(piece(new TorusGeometry(1, 0.2, 8, 24), second), new Vector3(0, 0.135, -0.01), [Math.PI / 2 - 0.18, 0, 0], [width * 0.24, depth * 0.48, 0.07]))
      break
    case 'oversized':
    case 'longcoat':
      // A turned-down collar, open at the throat.
      root.add(at(piece(new TorusGeometry(1, 0.22, 8, 24, Math.PI * 1.55), primary), new Vector3(0, 0.125, -0.012), [Math.PI / 2 - 0.3, 0, Math.PI * 0.5 + Math.PI * 0.225], [width * 0.26, depth * 0.52, 0.09]))
      break
    case 'dress': {
      const b = bow(0.03, second)
      root.add(at(b, new Vector3(0, -0.02, depth * 0.62)))
      break
    }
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
      frame.add(at(piece(new BoxGeometry(0.03, 0.11, 0.085), primary), new Vector3(side * 0.085, -0.2, 0.0), [0, 0, side * 0.05]))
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

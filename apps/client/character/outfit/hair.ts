import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, SphereGeometry, Vector3, type Object3D } from 'three'
import type { HairStyle } from '../../../../packages/content/cosmetics/catalog'
import type { HeadShape } from './anatomy'
import { cel, inked } from './paint'
import { ChainTube, SpringChain } from './springs'

/**
 * Procedural anime hair, built in the head frame (+Y up, +Z toward the face,
 * origin at the skull centre). A style is a scalp cap plus chunky tapered
 * locks; tails and ponytails are spring chains so they whip on dashes.
 */

interface Lock {
  /** Azimuth from the face (0) toward the character's left (+), and elevation from the equator. */
  theta: number
  phi: number
  length: number
  width: number
  /** Initial direction in the head frame; normalised. */
  direction: [number, number, number]
  /** Bend added per metre, in the head frame. */
  bend?: [number, number, number]
  thickness?: number
}

export interface HairBuild {
  root: Group
  chains: { chain: SpringChain; tube: ChainTube }[]
}

const up = new Vector3(0, 1, 0)

function scalp(head: HeadShape, theta: number, phi: number, lift = 1.04) {
  const { radius } = head
  return new Vector3(
    Math.sin(theta) * Math.cos(phi) * radius.x * lift,
    Math.sin(phi) * radius.y * lift,
    Math.cos(theta) * Math.cos(phi) * radius.z * lift,
  )
}

/** Hairline: low at the nape, high at the forehead. */
const hairline = (theta: number, front = 0.42) => front + (-0.78 - front) * (1 - Math.cos(theta)) / 2

function capGeometry(head: HeadShape, color: Color, shine: Color, front: number, capped: boolean) {
  const columns = 28
  const rows = 12
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const mixed = new Color()
  for (let column = 0; column <= columns; column++) {
    const theta = column / columns * Math.PI * 2
    const bottom = hairline(theta, front)
    for (let row = 0; row <= rows; row++) {
      const phi = Math.PI / 2 - (Math.PI / 2 - bottom) * row / rows
      scalp(head, theta, phi, capped ? 1.03 : 1.075).toArray(positions, positions.length)
      // The anime "angel ring": a bright band across the crown, toward the face.
      const band = Math.max(0, 1 - Math.abs(phi - 0.95) / 0.12) * Math.max(0, Math.cos(theta) * 0.7 + 0.45)
      mixed.copy(color).lerp(shine, Math.min(1, band) * 0.75)
      colors.push(mixed.r, mixed.g, mixed.b)
    }
  }
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < rows; row++) {
      const a = column * (rows + 1) + row
      const b = a + rows + 1
      indices.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** One tapered, slightly flattened lock with a lens-shaped cross-section. */
function lockGeometry(head: HeadShape, locks: Lock[], color: Color, tip: Color) {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const segments = 6
  const mixed = new Color()
  for (const lock of locks) {
    const start = scalp(head, lock.theta, lock.phi, 1.0)
    const outward = start.clone().normalize()
    let direction = new Vector3(...lock.direction).normalize()
    const bend = new Vector3(...(lock.bend ?? [0, 0, 0]))
    const step = lock.length / segments
    const thickness = lock.thickness ?? lock.width * 0.42
    const base = positions.length / 3
    const point = start.clone()
    for (let ring = 0; ring <= segments; ring++) {
      const along = ring / segments
      const taper = Math.pow(1 - along, 1.15)
      // Widest a little below the root, like a brush stroke.
      const swell = Math.sin(Math.min(1, along * 3 + 0.35) * Math.PI / 2)
      const side = new Vector3().crossVectors(direction, outward)
      if (side.lengthSq() < 1e-6) side.crossVectors(direction, up)
      side.normalize()
      const normal = new Vector3().crossVectors(side, direction).normalize()
      const width = lock.width * taper * swell / 2
      const depth = thickness * taper * swell / 2
      for (const [s, n] of [[-1, 0], [0, 1], [1, 0], [0, -1]] as const) {
        point.clone().addScaledVector(side, s * width).addScaledVector(normal, n * depth).toArray(positions, positions.length)
        mixed.copy(color).lerp(tip, Math.min(1, Math.max(0, (along - 0.45) / 0.5)))
        colors.push(mixed.r, mixed.g, mixed.b)
      }
      point.addScaledVector(direction, step)
      direction = direction.addScaledVector(bend, step).normalize()
    }
    for (let ring = 0; ring < segments; ring++) {
      for (let corner = 0; corner < 4; corner++) {
        const a = base + ring * 4 + corner
        const b = base + ring * 4 + (corner + 1) % 4
        indices.push(a, b, a + 4, b, b + 4, a + 4)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

const range = (count: number, from: number, to: number) =>
  Array.from({ length: count }, (_, index) => count === 1 ? (from + to) / 2 : from + (to - from) * index / (count - 1))

/** Bangs: jagged locks falling from the front of the crown over the forehead. */
function bangs(count: number, spread: number, length: number, sweep = 0): Lock[] {
  return range(count, -spread, spread).map((theta, index) => ({
    theta, phi: 0.98,
    length: length * (index % 2 ? 0.86 : 1.04) * (1 - Math.abs(theta) * 0.14),
    width: 0.062,
    direction: [Math.sin(theta) * 0.35 + sweep, -0.25, 1],
    bend: [sweep * 3.5, -15, -2.5],
  }))
}

function sides(length: number, theta = 1.38, width = 0.05, flare = 0): Lock[] {
  return [-1, 1].flatMap(side => [
    { theta: side * theta, phi: 0.5, length, width, direction: [side * 0.42, -1, 0.42], bend: [side * flare, 0, 1.2] },
    { theta: side * (theta + 0.32), phi: 0.42, length: length * 0.88, width, direction: [side * 0.55, -1, 0.05], bend: [side * flare, 0, 0] },
  ] satisfies Lock[])
}

function back(count: number, length: number, flare = 0, width = 0.075): Lock[] {
  return range(count, Math.PI * 0.58, Math.PI * 1.42).map((theta, index) => ({
    theta, phi: 0.52 + (index % 2) * 0.12,
    length: length * (index % 2 ? 0.92 : 1),
    width,
    direction: [Math.sin(theta) * 0.45, -1, Math.cos(theta) * 0.45],
    bend: [Math.sin(theta) * flare, 0, Math.cos(theta) * flare],
  }))
}

function crown(count: number, length: number, rise = 0.2): Lock[] {
  return range(count, Math.PI * 0.35, Math.PI * 1.65).map(theta => ({
    theta, phi: 1.25, length, width: 0.085,
    direction: [Math.sin(theta), rise, Math.cos(theta)],
    bend: [0, -9, 0],
  }))
}

function spikes(): Lock[] {
  const result: Lock[] = []
  const angles = [0.5, 1.15, 1.8, 2.45, 3.14, 3.83, 4.48, 5.13, 5.78]
  angles.forEach((theta, index) => {
    const phi = 0.75 + (index % 3) * 0.22
    const outward = scalp({ radius: new Vector3(1, 1, 1) } as HeadShape, theta, phi).normalize()
    result.push({
      theta, phi, length: 0.15 + (index % 2) * 0.06, width: 0.085,
      direction: [outward.x * 1.1, outward.y * 0.85 + 0.25, outward.z * 1.1 - 0.25], bend: [0, 2, -3],
    })
  })
  result.push({ theta: 0, phi: 1.45, length: 0.2, width: 0.08, direction: [0, 1, 0.55], bend: [0, -4, -7] })
  return result
}

const ahoge: Lock = { theta: 0.3, phi: 1.5, length: 0.14, width: 0.028, thickness: 0.012, direction: [0.1, 1, 0.5], bend: [0, -6, -22] }

function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

function messy(): Lock[] {
  const random = seeded(7)
  return Array.from({ length: 22 }, () => {
    const theta = Math.PI * (0.35 + random() * 1.3)
    const phi = 0.3 + random() * 1.1
    const outward = new Vector3(Math.sin(theta), 0.2 + random() * 0.6, Math.cos(theta))
    return { theta, phi, length: 0.09 + random() * 0.08, width: 0.06, direction: [outward.x, outward.y - 0.5, outward.z] as [number, number, number],
      bend: [(random() - 0.5) * 8, -6, (random() - 0.5) * 8] as [number, number, number] }
  })
}

interface Tail { theta: number; phi: number; direction: Vector3; length: number; radius: number; curl?: number }

interface StyleRecipe { front: number; locks: Lock[]; tails: Tail[]; buns?: { theta: number; phi: number; radius: number }[]; crown: Lock[] }

function recipe(style: HairStyle): StyleRecipe {
  switch (style) {
    case 'spiky':
      return { front: 0.5, locks: [...bangs(5, 0.75, 0.13), ...sides(0.12, 1.4, 0.055), ...back(7, 0.13, -4)], tails: [], crown: spikes() }
    case 'bob':
      return { front: 0.42, locks: [...bangs(7, 0.85, 0.12), ...sides(0.2, 1.3, 0.06, -2.5), ...back(9, 0.2, -3.5, 0.09)], tails: [], crown: crown(6, 0.11) }
    case 'twintails':
      return {
        front: 0.42, locks: [...bangs(7, 0.85, 0.12), ...sides(0.19), ...back(7, 0.12, -1)], crown: crown(6, 0.1),
        tails: [-1, 1].map(side => ({ theta: side * 1.85, phi: 0.78, direction: new Vector3(side * 0.42, -1, -0.12), length: 0.6, radius: 0.06, curl: side })),
      }
    case 'ponytail':
      return {
        front: 0.45, locks: [...bangs(6, 0.8, 0.12), ...sides(0.17, 1.42, 0.045)], crown: crown(7, 0.1, 0.1),
        tails: [{ theta: Math.PI, phi: 0.75, direction: new Vector3(0, -0.55, -1), length: 0.58, radius: 0.065 }],
      }
    case 'long':
      return { front: 0.42, locks: [...bangs(7, 0.85, 0.13), ...sides(0.36, 1.3, 0.06), ...back(11, 0.46, -0.6, 0.085)], tails: [], crown: crown(6, 0.11) }
    case 'messy':
      return { front: 0.48, locks: [...bangs(6, 0.8, 0.12), ...sides(0.14), ...messy()], tails: [], crown: crown(5, 0.13, 0.5) }
    case 'sidecut':
      return {
        front: 0.4,
        locks: [...bangs(7, 0.7, 0.15, 0.55), { theta: -1.25, phi: 0.55, length: 0.3, width: 0.07, direction: [-0.35, -1, 0.5], bend: [0, 0, 1] },
          ...back(7, 0.14, -2)],
        tails: [], crown: [...crown(6, 0.11), ahoge],
      }
    case 'buns':
      return {
        front: 0.42, locks: [...bangs(7, 0.85, 0.12), ...sides(0.16), ...back(7, 0.11, -1)], tails: [], crown: crown(5, 0.1),
        buns: [-1, 1].map(side => ({ theta: side * 1.05, phi: 1.02, radius: 0.058 })),
      }
  }
}

export function buildHair(frame: Object3D, head: HeadShape, style: HairStyle, hairColor: number, tipColor: number, capped: boolean): HairBuild {
  const color = new Color(hairColor)
  const tip = new Color(tipColor)
  const shine = color.clone().lerp(new Color(0xffffff), 0.45)
  const material = cel(0xffffff, 'hair', { vertexColors: true })
  const style_ = recipe(style)
  const root = new Group()
  root.name = 'outfit:hair'
  frame.add(root)
  const locks = [...style_.locks, ...(capped ? [] : style_.crown)]
  const cap = new Mesh(capGeometry(head, color, shine, style_.front, capped), material)
  const strands = new Mesh(lockGeometry(head, locks, color, tip), material)
  // Ink takes its colour from the material; give it the hair colour.
  const inkSource = cel(hairColor, 'hair')
  for (const mesh of [cap, strands]) {
    mesh.material = inkSource
    inked(mesh)
    mesh.material = material
    root.add(mesh)
  }
  inkSource.dispose()
  for (const bun of style_.buns ?? []) {
    const ball = new Mesh(new SphereGeometry(bun.radius, 14, 10), cel(hairColor, 'hair'))
    ball.position.copy(scalp(head, bun.theta, bun.phi, 1.1))
    ball.scale.set(1, 0.92, 1)
    inked(ball)
    const ring = new Mesh(new SphereGeometry(bun.radius * 0.55, 10, 6), cel(tipColor, 'hair'))
    ring.position.copy(scalp(head, bun.theta, bun.phi, 0.98))
    root.add(ball, ring)
  }
  const chains: HairBuild['chains'] = []
  for (const tail of style_.tails) {
    const origin = scalp(head, tail.theta, tail.phi, 1.08)
    const segments = 8
    const direction = tail.direction.clone().normalize()
    const curl = new Vector3((tail.curl ?? 0) * -0.6, 0, 0.8)
    const rest: Vector3[] = []
    const point = origin.clone()
    const heading = direction.clone()
    for (let index = 0; index <= segments; index++) {
      rest.push(point.clone())
      point.addScaledVector(heading, tail.length / segments)
      if (index > segments * 0.55) heading.addScaledVector(curl, 0.22).normalize()
    }
    const chain = new SpringChain(frame, { rest, stiffness: [0.16, 0.035], damping: 0.9, weight: 0.5 })
    // Thick near the tie, swelling, then tapering to a point: the classic anime tail.
    const radii = rest.map((_, index) => {
      const along = index / segments
      return tail.radius * (0.65 + Math.sin(Math.min(1, along * 2.4) * Math.PI / 2) * 0.55) * Math.pow(1 - along, 0.85) + 0.004
    })
    const tube = new ChainTube(chain, radii, cel(0xffffff, 'hair', { vertexColors: true }), 0.8, { root: color, tip })
    const tie = new Mesh(new SphereGeometry(tail.radius * 0.7, 10, 8), cel(tipColor, 'gear'))
    tie.position.copy(origin)
    root.add(tie)
    chains.push({ chain, tube })
  }
  return { root, chains }
}

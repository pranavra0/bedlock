import { vec, type Vec3 } from '../../shared/movement/math'
import type { StageBox, StageHull, StageSolid, StageSweep, StageTone } from '../../shared/physics/stage'
import { block, curvedRoad, trestle, type SweepOptions } from './architecture'
import { snapYaw, yawBasis, type Footprint, type Pad } from './landforms'
import type { Move } from './navigation'

/** Waypoints on a fixture and the moves between them, for the navigation graph. */
export interface FixtureLinks {
  points: Vec3[]
  /** Run and ramp moves go both ways. Drops and launches go from the first point to the second. */
  moves: [from: number, to: number, move: Move][]
  /** Points that join the walkable ground around the fixture. */
  ground: number[]
}

export interface Fixture {
  solids: StageSolid[]
  /** Flat footings, blended into the terrain last. */
  pads: Pad[]
  /** Ground the fixture's walls and legs stand on. Ground navigation keeps out. */
  blockers: Footprint[]
  links: FixtureLinks
}

/**
 * A horizontal basis for a yaw from the 1/64-turn table: `forward` is the fixture's facing and
 * `right` is 90° clockwise seen from above. Table sines keep solids identical on every engine.
 */
function basis(yaw: number) {
  const { cos, sin } = yawBasis(yaw)
  const forward = { x: -sin, z: -cos }
  return { forward, right: { x: cos, z: -sin } }
}

/** The quaternion for a table yaw about +y, from half-angle identities. */
function yawRotation(yaw: number) {
  const { cos, sin } = yawBasis(yaw)
  const w = Math.sqrt(Math.max(0, (1 + cos) / 2)), y = Math.sqrt(Math.max(0, (1 - cos) / 2))
  return { x: 0, y: sin < 0 ? -y : y, z: 0, w }
}

/** A box placed in a fixture's frame: `along` toward its facing, `across` to its right. */
function part(origin: Vec3, yaw: number, along: number, across: number, y: number,
  width: number, height: number, depth: number, tone: StageTone): StageBox {
  const { forward, right } = basis(yaw)
  return {
    ...block(origin.x + forward.x * along + right.x * across, origin.y + y, origin.z + forward.z * along + right.z * across,
      width, height, depth, tone),
    rotation: yawRotation(yaw),
  }
}

function local(origin: Vec3, yaw: number, along: number, across: number, y = 0) {
  const { forward, right } = basis(yaw)
  return vec(origin.x + forward.x * along + right.x * across, origin.y + y, origin.z + forward.z * along + right.z * across)
}

/**
 * A convex outline in a vertical plane, given as (along, up) pairs, extruded `width` across.
 * Faces wind outward so the client can draw the hull as authored.
 */
function prism(origin: Vec3, yaw: number, outline: readonly (readonly [number, number])[], width: number, tone: StageTone): StageHull {
  const count = outline.length
  const vertices = [-1, 1].flatMap(side => outline.map(([along, up]) => local(origin, yaw, along, side * width / 2, up)))
  const faces: number[] = []
  for (let i = 1; i < count - 1; i++) faces.push(0, i, i + 1, count, count + i + 1, count + i)
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    faces.push(i, i + count, next, next, i + count, next + count)
  }
  // Flip any face that points inward, so the outline may be given in either direction.
  const centroid = vertices.reduce((sum, v) => vec(sum.x + v.x / vertices.length, sum.y + v.y / vertices.length, sum.z + v.z / vertices.length), vec())
  for (let f = 0; f < faces.length; f += 3) {
    const a = vertices[faces[f]], b = vertices[faces[f + 1]], c = vertices[faces[f + 2]]
    const u = vec(c.x - b.x, c.y - b.y, c.z - b.z), w = vec(a.x - b.x, a.y - b.y, a.z - b.z)
    const normal = vec(u.y * w.z - u.z * w.y, u.z * w.x - u.x * w.z, u.x * w.y - u.y * w.x)
    const center = vec((a.x + b.x + c.x) / 3 - centroid.x, (a.y + b.y + c.y) / 3 - centroid.y, (a.z + b.z + c.z) / 3 - centroid.z)
    if (normal.x * center.x + normal.y * center.y + normal.z * center.z < 0) [faces[f + 1], faces[f + 2]] = [faces[f + 2], faces[f + 1]]
  }
  return { vertices, faces, tone }
}

const sink = 1.2

/**
 * A tilted concrete slab: a rideable top rising `rise` over `length` toward `yaw`, and a sheer
 * back face for cover. Pitch is rise over length, 0.47 to 0.84 for 25° to 40°.
 */
export function slab(base: Vec3, length: number, width: number, rise: number, yaw: number): Fixture {
  const solids = [prism(base, yaw, [[0, -sink], [0, 0], [length, rise], [length, -sink]], width, 'facade')]
  const foot = local(base, yaw, -1.5, 0), lip = local(base, yaw, length - 0.6, 0, rise * (length - 0.6) / length)
  const behind = local(base, yaw, length + 2.5, 0)
  return {
    solids,
    pads: [{ footprint: { center: local(base, yaw, length / 2 - 1, 0), half: { x: width / 2 + 1, z: length / 2 + 2.5 }, yaw }, height: base.y, blend: 5 }],
    // Ground navigation may cross only the low toe of the slab.
    blockers: [{ center: local(base, yaw, length / 2 + 1, 0), half: { x: width / 2, z: length / 2 - 1 }, yaw }],
    links: { points: [foot, lip, behind], moves: [[0, 1, 'ramp'], [1, 2, 'drop']], ground: [0, 2] },
  }
}

/** A small house with a front and back doorway and a pitched roof. Its door faces `yaw`. */
export function shed(base: Vec3, yaw: number, width = 7, depth = 6, height = 3.4): Fixture {
  const wall = 0.4, door = 2.2, hw = width / 2, hd = depth / 2
  const side = (hw - door / 2) / 2 + door / 2
  const solids: StageSolid[] = [
    part(base, yaw, 0, -hw + wall / 2, height / 2, wall, height, depth, 'facade'),
    part(base, yaw, 0, hw - wall / 2, height / 2, wall, height, depth, 'facade'),
    // Front and back walls, each split by a doorway.
    ...[-1, 1].flatMap(end => [-1, 1].map(across =>
      part(base, yaw, end * (hd - wall / 2), across * side, height / 2, hw - door / 2, height, wall, 'facade'))),
    ...[-1, 1].map(end => part(base, yaw, end * (hd - wall / 2), 0, height - 0.35, door, 0.7, wall, 'facade')),
    // The roof ridge runs front to back.
    prism(local(base, yaw, 0, 0, height), yaw + Math.PI / 2, [[-hw - 0.5, 0], [0, 1.8], [hw + 0.5, 0], [hw + 0.5, -0.25], [-hw - 0.5, -0.25]],
      depth + 0.8, 'oxide'),
  ]
  const front = local(base, yaw, hd + 2, 0), inside = local(base, yaw, 0, 0), back = local(base, yaw, -hd - 2, 0)
  return {
    solids,
    pads: [{ footprint: { center: base, half: { x: hw + 2.5, z: hd + 3 }, yaw }, height: base.y, blend: 5 }],
    blockers: [-1, 1].map(across => ({ center: local(base, yaw, 0, across * (hw - 0.2)), half: { x: 0.4, z: hd }, yaw })),
    links: { points: [front, inside, back], moves: [[0, 1, 'run'], [1, 2, 'run']], ground: [0, 2] },
  }
}

/** A concrete pillbox with firing slits on three sides and a rear door. It looks toward `yaw`. */
export function bunker(base: Vec3, yaw: number, width = 8, depth = 5.5, height = 3): Fixture {
  const wall = 0.6, slitBottom = 1.25, slitTop = 1.75, door = 2.2, hw = width / 2, hd = depth / 2
  const band = (y0: number, y1: number) => ({ y: (y0 + y1) / 2, h: y1 - y0 })
  const low = band(0, slitBottom), high = band(slitTop, height)
  const solids: StageSolid[] = []
  for (const { y, h } of [low, high]) {
    solids.push(part(base, yaw, hd - wall / 2, 0, y, width, h, wall, 'facade'))
    for (const across of [-1, 1]) solids.push(part(base, yaw, 0, across * (hw - wall / 2), y, wall, h, depth, 'facade'))
  }
  // Slit mullions keep the front from reading as one long gap.
  for (const across of [-1, 1]) solids.push(part(base, yaw, hd - wall / 2, across * hw * 0.3, 1.5, 0.5, slitTop - slitBottom, wall, 'facade'))
  const sideWidth = (width - door) / 2
  for (const across of [-1, 1]) solids.push(part(base, yaw, -hd + wall / 2, across * (door / 2 + sideWidth / 2), height / 2, sideWidth, height, wall, 'facade'))
  solids.push(part(base, yaw, -hd + wall / 2, 0, height - 0.3, door, 0.6, wall, 'facade'))
  solids.push(part(base, yaw, 0, 0, height + 0.3, width + 0.6, 0.6, depth + 0.6, 'ledge'))
  const inside = local(base, yaw, 0, 0), rear = local(base, yaw, -hd - 2.2, 0), roof = local(base, yaw, 0, 0, height + 0.6)
  return {
    solids,
    pads: [{ footprint: { center: base, half: { x: hw + 2, z: hd + 3 }, yaw }, height: base.y, blend: 4 }],
    blockers: [{ center: local(base, yaw, hd - 0.3, 0), half: { x: hw, z: 0.4 }, yaw },
      ...[-1, 1].map(across => ({ center: local(base, yaw, 0, across * (hw - 0.3)), half: { x: 0.4, z: hd }, yaw }))],
    links: { points: [rear, inside, roof], moves: [[0, 1, 'run'], [2, 0, 'drop']], ground: [0] },
  }
}

/**
 * A steel lattice landmark: four legs, cross bracing, a landing halfway up and a railed top deck.
 * Pilots reach it with the jet or by wall jumping between the legs.
 */
export function tower(base: Vec3, height: number, span = 6, deck = 9): Fixture {
  const leg = 0.9, half = span / 2
  const solids: StageSolid[] = []
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    solids.push(block(base.x + x * half, base.y + (height - sink) / 2, base.z + z * half, leg, height + sink, leg, 'steel'))
  }
  for (let level = 5; level < height - 2; level += 5) {
    for (const side of [-1, 1]) {
      solids.push(block(base.x, base.y + level, base.z + side * half, span, 0.35, 0.35, 'steel'))
      solids.push(block(base.x + side * half, base.y + level, base.z, 0.35, 0.35, span, 'steel'))
    }
  }
  const landing = Math.round(height / 2)
  solids.push(block(base.x, base.y + landing - 0.3, base.z, span + 1.2, 0.6, span + 1.2, 'deck'))
  solids.push(block(base.x, base.y + height - 0.4, base.z, deck, 0.8, deck, 'deck'))
  for (const side of [-1, 1]) {
    solids.push(block(base.x, base.y + height + 0.45, base.z + side * (deck / 2 - 0.15), deck, 0.9, 0.3, 'oxide'))
    solids.push(block(base.x + side * (deck / 2 - 0.15), base.y + height + 0.45, base.z, 0.3, 0.9, deck - 0.6, 'oxide'))
  }
  const foot = vec(base.x, base.y, base.z + half + 3), top = vec(base.x, base.y + height, base.z), mid = vec(base.x, base.y + landing, base.z)
  return {
    solids,
    pads: [{ footprint: { center: base, half: { x: half + 3 } }, height: base.y, blend: 6 }],
    blockers: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => ({ center: { x: base.x + x * half, z: base.z + z * half }, half: { x: 0.7 } })),
    links: { points: [foot, mid, top], moves: [[1, 0, 'drop'], [2, 0, 'drop']], ground: [0] },
  }
}

/**
 * A narrow deck on trestle legs through `points`. `groundAt` places the legs. Moves run along
 * the deck between control points, and drop off it at every point clear of an end.
 */
export function overpass(points: readonly Vec3[], width: number, groundAt: (x: number, z: number) => number,
  options: SweepOptions & { legSpacing?: number } = {}): Fixture & { deck: StageSweep } {
  const deck = curvedRoad(points, width, options)
  const legs = trestle(deck, options.legSpacing ?? 9, groundAt)
  const moves: FixtureLinks['moves'] = []
  for (let i = 1; i < points.length; i++) moves.push([i - 1, i, points[i].y - points[i - 1].y > 1.5 ? 'ramp' : 'run'])
  return {
    deck, solids: [deck, ...legs], pads: [],
    blockers: legs.map(leg => ({ center: { x: leg.center.x, z: leg.center.z }, half: { x: 0.7 } })),
    links: { points: [...points], moves, ground: [] },
  }
}

/**
 * A battered concrete wall along `path` that holds back higher ground. The face leans back
 * `batter` units over its height: steep enough to wall jump and too steep to walk.
 */
export function damFace(path: readonly Vec3[], height: number, { batter = 1.8, crest = 3, tone = 'wall' as StageTone } = {}): Fixture {
  const solids: StageSolid[] = []
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]
    const dx = b.x - a.x, dz = b.z - a.z
    const span = Math.sqrt(dx * dx + dz * dz)
    // The face looks toward the segment's left. Its crest runs at the higher base plus the height.
    const yaw = snapYaw(Math.atan2(-dz, dx))
    const base = vec((a.x + b.x) / 2, Math.min(a.y, b.y), (a.z + b.z) / 2)
    const top = Math.max(a.y, b.y) + height - base.y
    solids.push(prism(base, yaw, [[0, -sink], [0, 0], [-batter, top], [-batter - crest, top], [-batter - crest - 2, -sink]], span + 0.6, tone))
  }
  return { solids, pads: [], blockers: [], links: { points: [], moves: [], ground: [] } }
}

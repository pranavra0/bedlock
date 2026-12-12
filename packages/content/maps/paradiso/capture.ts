import type { Vec3 } from '../../../shared/movement/math'
import { sampleHeightfield } from '../../../shared/physics/heightfield'
import type { StageHeightfield, StageSolid } from '../../../shared/physics/stage'
import {
  clone, collisionSolid, encodeSolid, identity, solidPivot,
  type CollisionGeometry, type HullData, type SolidData, type WorldDocument, type WorldObject,
} from '../world-document'
import { islandRim, paradisoUnderside, rooms, tunnels, type ParadisoBuild } from './island'

/**
 * Capture once; saved IDs and geometry are never reconstructed from procedural array positions. The capture is tidied
 * into editable pieces (see `tidyParadiso`) before it is saved.
 */
export function captureParadiso(build: ParadisoBuild): WorldDocument {
  const objects: WorldObject[] = []
  const ids = new Set<string>()
  const named = (prefix: string) => { let id = prefix, i = 2; while (ids.has(id)) id = `${prefix}-${i++}`; ids.add(id); return id }
  const solidIds = new Map<StageSolid, WorldObject>()
  for (const solid of build.map.solids) {
    const data = encodeSolid(solid), pivot = solidPivot(data), region = build.regionOf.get(solid) ?? 'island'
    const kind = 'heights' in solid ? 'terrain' : 'path' in solid ? 'surface' : 'vertices' in solid ? 'hull' : solid.tone
    const id = named(`${region}/${kind}-${Math.round(pivot.x)}-${Math.round(pivot.y)}-${Math.round(pivot.z)}`)
    const o: WorldObject = { id, name: `${kind} · ${region}`, region, pivot, transform: identity(pivot),
      visual: build.dressed.has(solid) ? undefined : { solid: data, style: build.cityStyles.get(solid) ?? ('heights' in solid ? 'ground' : build.groundCover.has(solid) ? 'cover' : 'plain'), smooth: build.smooth.has(solid) },
      collisions: [{ id: `${id}/collision`, solid: data, transform: identity(pivot), order:objects.length, followsVisual:!build.dressed.has(solid) }] }
    objects.push(o); solidIds.set(solid, o)
  }
  for (const model of build.dressing) {
    const id = named(`scenery/${model.model}-${Math.round(model.at.x)}-${Math.round(model.at.z)}`)
    const linked = build.dressingCollisions.get(model) ?? []
    const collisions = linked.flatMap(solid => {
      const o = solidIds.get(solid)!
      objects.splice(objects.indexOf(o), 1)
      return o.collisions.map(c => ({ ...c, transform: identity(model.at), followsVisual:false }))
    })
    objects.push({ id, name: model.model, region: linked.length ? build.regionOf.get(linked[0]) ?? 'island' : 'island',
      pivot: { ...model.at }, transform: identity(model.at), visual: { model: clone(model) }, collisions })
  }
  for (const road of build.roads) {
    const solid: SolidData = { path: road.samples.map(p => ({ x:p.x, y:p.y + .08, z:p.z })), bank: road.samples.map(p => -p.bank),
      width: road.half*2, profile:'road', curl:.04, thickness:.5, openEnd:'both', tone:'deck' }
    const pivot = solidPivot(solid)
    objects.push({ id:`road/${road.id}`, name:road.id, region:'roads', pivot, transform:identity(pivot), visual:{ solid, style:'standard' }, collisions:[] })
  }
  for (const rail of build.map.traversal?.rails ?? []) {
    const pivot = { ...rail.path[0] }
    const { id, kind, path, loop } = rail
    objects.push({ id, name:id, region:'rails', pivot, transform:identity(pivot), collisions:[], rail:clone({ id, kind, path, loop }) })
  }
  for (const gadget of build.map.traversal?.gadgets ?? []) {
    const pivot = { ...(gadget.kind === 'stream' ? gadget.from : gadget.position) }
    objects.push({ id:gadget.id, name:gadget.id, region:'traversal', pivot, transform:identity(pivot), collisions:[], gadget:clone(gadget) })
  }
  const document: WorldDocument = { version:1, mapId:'paradiso', objects, landscape: {
    surface:encodeSolid(build.surface), rimBand:clone(build.rimBand) as Vec3[][], outline:clone(islandRim) as {x:number;z:number}[],
  } }
  return tidyParadiso(document, { lake: build.water.lake })
}

/** Still water to place as objects. The Flume's water follows the trough already in the document. */
export interface WaterLayout {
  lake: { x: number; z: number; radius: number; water: number }
}

/**
 * One authoring migration from the generator's construction pieces to editable ones:
 *
 * - The ground over tunnels and caverns, captured as hundreds of roof slabs and fill strips, becomes one draped sheet
 *   per tunnel or cavern, cut from the terrain grid. Its top is the ground, so the terrain brush raises and lowers it
 *   with the ground around it.
 * - Closed rooms' roof slabs merge into one object per room; the cliff skirt into one object.
 * - Water becomes ordinary objects, so everything drawn can be selected. The waterfall that cut through the Flume and
 *   the Canal, a strip of water with no ground of its own that read as a road into the north portal, go.
 * - Every road ribbon has collision, and the crystals' shards belong to their crystals.
 */
export function tidyParadiso(document: WorldDocument, water: WaterLayout): WorldDocument {
  const doc = clone(document)
  shelveGround(doc)
  mergeCliffs(doc)
  attachCrystals(doc)
  groundRoads(doc)
  doc.objects.push(...waterObjects(doc, water))
  return doc
}

// --- Ground sheets. -----------------------------------------------------------------------------------------------
type Grid = Omit<StageHeightfield, 'heights'> & { heights: number[] }
const untransformed = (o: WorldObject) => o.transform.position.x === o.pivot.x && o.transform.position.y === o.pivot.y
  && o.transform.position.z === o.pivot.z && Object.values(o.transform.rotation).every(v => v === 0)
  && Object.values(o.transform.scale).every(v => v === 1)
export const groundOf = (doc: WorldDocument) => doc.objects.find(o => o.visual && 'solid' in o.visual && o.visual.style === 'ground'
  && 'heights' in o.visual.solid)

/** World-space triangles of a box or hull, for vertical spans. */
function triangles(solid: StageSolid): Vec3[][] {
  if ('vertices' in solid) {
    const out: Vec3[][] = []
    for (let i = 0; i < solid.faces.length; i += 3) out.push([solid.vertices[solid.faces[i]], solid.vertices[solid.faces[i + 1]], solid.vertices[solid.faces[i + 2]]])
    return out
  }
  if (!('size' in solid) || 'heights' in solid || 'edgeRise' in solid) throw new Error('Ground cover must be a box or a hull')
  const q = solid.rotation ?? { x: 0, y: 0, z: 0, w: 1 }
  const corner = (sx: number, sy: number, sz: number) => {
    const v = { x: sx * solid.size.x / 2, y: sy * solid.size.y / 2, z: sz * solid.size.z / 2 }
    const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x)
    return { x: v.x + q.w * tx + q.y * tz - q.z * ty + solid.center.x, y: v.y + q.w * ty + q.z * tx - q.x * tz + solid.center.y,
      z: v.z + q.w * tz + q.x * ty - q.y * tx + solid.center.z }
  }
  const c = [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => corner(x, y, z))))
  return [[0,1,3],[0,3,2],[4,6,7],[4,7,5],[0,4,5],[0,5,1],[2,3,7],[2,7,6],[0,2,6],[0,6,4],[1,5,7],[1,7,3]].map(t => t.map(i => c[i]))
}
/** Where a vertical line at (x, z) passes through a convex solid: its bottom and top. */
function span(faces: readonly Vec3[][], x: number, z: number, slack: number): [number, number] | undefined {
  let low = Infinity, high = -Infinity
  for (const [a, b, c] of faces) {
    const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z)
    if (Math.abs(d) < 1e-9) continue
    const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / d
    const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / d
    const w = 1 - u - v
    const tolerance = slack / Math.sqrt(Math.abs(d))
    if (u < -tolerance || v < -tolerance || w < -tolerance) continue
    const y = u * a.y + v * b.y + w * c.y
    low = Math.min(low, y); high = Math.max(high, y)
  }
  return high >= low ? [low, high] : undefined
}
const closedRooms = rooms.filter(room => !room.open)
const roomOf = (x: number, z: number, list = rooms) => list.find(r => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1)
const tunnelOf = (x: number, z: number) => {
  let best: { id: string; distance: number } | undefined
  for (const tunnel of tunnels) {
    if (tunnel.trough) continue
    for (let i = 0; i < tunnel.path.length - 1; i++) {
      const a = tunnel.path[i], b = tunnel.path[i + 1], dx = b.x - a.x, dz = b.z - a.z, span = dx * dx + dz * dz
      const t = span > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / span)) : 0
      const distance = Math.hypot(a.x + dx * t - x, a.z + dz * t - z)
      if (!best || distance < best.distance) best = { id: tunnel.id, distance }
    }
  }
  return best!.id
}
const title = (id: string) => id.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')

/** Joined slabs: one object, a merged visual, the original collisions kept apart in world space. */
function merge(id: string, name: string, region: string, parts: readonly WorldObject[], style: 'cover' | 'plain', tone: HullData['tone']): WorldObject {
  const vertices: Vec3[] = [], faces: number[] = []
  const collisions: CollisionGeometry[] = []
  for (const part of parts) for (const c of part.collisions) {
    const solid = collisionSolid(part, c)
    for (const triangle of triangles(solid)) {
      faces.push(vertices.length, vertices.length + 1, vertices.length + 2)
      vertices.push(...triangle.map(p => ({ ...p })))
    }
    collisions.push({ id: c.id, solid: encodeSolid(solid), transform: identity(), order: c.order, followsVisual: false })
  }
  // Welded, so smoothing and bevel tools see shared corners.
  const welded: Vec3[] = [], at = new Map<string, number>()
  const remap = vertices.map(p => {
    const key = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`
    if (!at.has(key)) { at.set(key, welded.length); welded.push(p) }
    return at.get(key)!
  })
  const solid: HullData = { mesh: true, vertices: welded, faces: faces.map(i => remap[i]), tone }
  const pivot = solidPivot(solid)
  for (const c of collisions) c.transform = identity(pivot)
  return { id, name, region, pivot, transform: identity(pivot), visual: { solid, style }, collisions }
}

function shelveGround(doc: WorldDocument) {
  const groundObject = groundOf(doc)!
  const field = (groundObject.visual as { solid: Grid }).solid
  const surface = doc.landscape.surface as Grid
  if (!untransformed(groundObject) || surface.rows !== field.rows || surface.cols !== field.cols) throw new Error('Ground and surface must share one grid')
  const { rows, cols } = field
  const index = (row: number, col: number) => row + col * (rows + 1)
  const xAt = (col: number) => field.center.x + (col / cols - 0.5) * field.size.x
  const zAt = (row: number) => field.center.z + (row / rows - 0.5) * field.size.z
  const ground = field.heights, before = surface.heights.slice()

  const covers = doc.objects.filter(o => o.visual && 'solid' in o.visual && o.visual.style === 'cover')
  const isClosedRoof = (o: WorldObject) => {
    const c = solidPivot(encodeSolid(collisionSolid(o, o.collisions[0])))
    return closedRooms.find(room => c.x > room.x0 - 2 && c.x < room.x1 + 2 && c.z > room.z0 - 2 && c.z < room.z1 + 2 && Math.abs(c.y - (room.roof - 1)) < 0.75)
  }
  const roofs = new Map<string, WorldObject[]>()
  const sheets: WorldObject[] = []
  for (const o of covers) {
    const room = isClosedRoof(o)
    if (room) roofs.set(room.id, [...roofs.get(room.id) ?? [], o])
    else sheets.push(o)
  }

  /** Per grid vertex: the cover's bottom and top over it. Per triangle: the cover object over its middle. */
  const top = new Map<number, number>(), bottom = new Map<number, number>(), roofTop = new Map<number, number>()
  const owner = new Map<number, WorldObject>()
  const sweep = (solid: StageSolid, vertex: (i: number, s: [number, number]) => void, middle?: (t: number) => void) => {
    const faces = triangles(solid)
    const xs = faces.flat().map(p => p.x), zs = faces.flat().map(p => p.z)
    const c0 = Math.max(0, Math.floor(((Math.min(...xs) - field.center.x) / field.size.x + 0.5) * cols) - 1)
    const c1 = Math.min(cols, Math.ceil(((Math.max(...xs) - field.center.x) / field.size.x + 0.5) * cols) + 1)
    const r0 = Math.max(0, Math.floor(((Math.min(...zs) - field.center.z) / field.size.z + 0.5) * rows) - 1)
    const r1 = Math.min(rows, Math.ceil(((Math.max(...zs) - field.center.z) / field.size.z + 0.5) * rows) + 1)
    for (let col = c0; col <= c1; col++) for (let row = r0; row <= r1; row++) {
      const s = span(faces, xAt(col), zAt(row), 0.02)
      if (s) vertex(index(row, col), s)
      if (!middle || col >= cols || row >= rows) continue
      // Cell triangles as the heightfield splits them: (r,c) (r+1,c) (r,c+1), then (r+1,c+1) (r,c+1) (r+1,c).
      const x0 = xAt(col), x1 = xAt(col + 1), z0 = zAt(row), z1 = zAt(row + 1)
      // A middle can fall on a slab's own diagonal: a hair of slack keeps it inside one of the two halves.
      if (span(faces, (2 * x0 + x1) / 3, (2 * z0 + z1) / 3, 1e-6)) middle((row * cols + col) * 2)
      if (span(faces, (x0 + 2 * x1) / 3, (z0 + 2 * z1) / 3, 1e-6)) middle((row * cols + col) * 2 + 1)
    }
  }
  for (const o of sheets) for (const c of o.collisions) {
    sweep(collisionSolid(o, c), (i, [low, high]) => {
      top.set(i, Math.max(top.get(i) ?? -Infinity, high))
      bottom.set(i, Math.min(bottom.get(i) ?? Infinity, low))
    }, t => { if (!owner.has(t)) owner.set(t, o) })
  }
  for (const list of roofs.values()) for (const o of list) for (const c of o.collisions) {
    sweep(collisionSolid(o, c), (i, [, high]) => roofTop.set(i, Math.max(roofTop.get(i) ?? -Infinity, high)))
  }

  const cornersOf = (t: number) => {
    const cell = t >> 1, row = Math.floor(cell / cols), col = cell % cols
    return t & 1 ? [index(row + 1, col + 1), index(row, col + 1), index(row + 1, col)] : [index(row, col), index(row + 1, col), index(row, col + 1)]
  }
  // Where fill strips failed to meet on a bend, the surface still runs over the tunnel: the sheet closes the wedge there.
  // Caverns' roofs follow the grid, so this is only ever a tunnel's bend: a cavern's missing roof was taken away on purpose.
  const pointOf = (i: number) => ({ x: xAt(Math.floor(i / (rows + 1))), z: zAt(i % (rows + 1)) })
  const wedge = new Set<number>()
  for (const t of owner.keys()) for (const i of cornersOf(t)) {
    const { x, z } = pointOf(i)
    if (!top.has(i) && !roofTop.has(i) && before[i] > ground[i] + 0.3 && !roomOf(x, z, rooms.filter(r => r.open))) { top.set(i, before[i]); wedge.add(i) }
  }
  /** A covered vertex whose ground is cut away beneath the cover. */
  const cut = (i: number) => top.has(i) && ground[i] < top.get(i)! - 0.3
  /**
   * Open ground the sheet can meet: not cut under anything, and above the ceiling beside it. Ground below the ceiling
   * is a way in, not ground to slope the roof down to: a tunnel's trench, the silo, a cavern's chasm.
   */
  const open = (i: number, ceiling: number) => top.has(i) ? !cut(i)
    : ground[i] >= before[i] - 0.05 && ground[i] > paradisoUnderside && ground[i] > ceiling + 0.3
  /** A triangle the sheet can take: something is cut beneath it, and each corner is cut under a cover or open ground. */
  const fits = (corners: readonly number[]) => {
    const under = corners.filter(cut)
    const ceiling = Math.max(-Infinity, ...under.filter(i => bottom.has(i)).map(i => bottom.get(i)!))
    return under.length > 0 && corners.every(i => cut(i) || open(i, ceiling))
  }
  // A triangle only partly under a cover joins the sheet beside it, so no sliver stays open between a sheet's edge and
  // the ground. Its owner is a neighbor's. A skylight's cells are covered all round: a sliver must reach open ground or
  // a closed bend.
  const nearOwner = new Map<number, WorldObject>()
  for (const [t, o] of owner) for (const i of cornersOf(t)) if (!nearOwner.has(i)) nearOwner.set(i, o)
  for (const i of [...nearOwner.keys()]) {
    const row = i % (rows + 1), col = Math.floor(i / (rows + 1))
    for (const [r, c] of [[row, col], [row - 1, col], [row, col - 1], [row - 1, col - 1]]) {
      if (r < 0 || c < 0 || r >= rows || c >= cols) continue
      for (const t of [(r * cols + c) * 2, (r * cols + c) * 2 + 1]) {
        const corners = cornersOf(t)
        if (!owner.has(t) && fits(corners) && corners.some(k => !cut(k) || wedge.has(k))) owner.set(t, nearOwner.get(i)!)
      }
    }
  }
  const groups = new Map<string, { triangles: number[]; owners: Set<WorldObject> }>()
  let gaps = 0
  for (const [t, o] of owner) {
    const corners = cornersOf(t)
    if (!corners.some(cut)) continue
    if (!fits(corners)) {
      // Under a closed room's roof: the roof covers it. At a way in (a trench, the silo, a chasm): left open.
      if (!corners.every(i => cut(i) || roofTop.has(i) || ground[i] >= before[i] - 0.05)) gaps++
      continue
    }
    const cell = t >> 1, row = Math.floor(cell / cols), col = cell % cols
    const x = xAt(col) + (t & 1 ? 2 : 1) * field.size.x / cols / 3, z = zAt(row) + (t & 1 ? 2 : 1) * field.size.z / rows / 3
    const key = o.region === 'underground' ? roomOf(x, z, rooms.filter(r => r.open))?.id ?? tunnelOf(x, z) : tunnelOf(x, z)
    const group = groups.get(key) ?? { triangles: [], owners: new Set() }
    group.triangles.push(t); group.owners.add(o)
    groups.set(key, group)
  }
  if (gaps) console.warn(`tidyParadiso: ${gaps} covered triangles stay open: their ground is cut and some corner has nothing over it`)

  // The sheet's top is the ground where the ground is open, and the cover's top where the ground is cut beneath it,
  // raised to the surface the cover was sunk under. Its underside is the cover's ceiling.
  const sheetTop = (i: number) => {
    if (!cut(i)) return ground[i]
    const t = top.get(i)!
    return before[i] > t && before[i] - t < 0.6 ? before[i] : t
  }
  const result: WorldObject[] = []
  const tops = new Map<number, number>()
  for (const [key, { triangles: list, owners }] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const vertexOf = new Map<number, number>()
    const vertices: Vec3[] = [], drape: number[] = []
    const used = [...new Set(list.flatMap(cornersOf))]
    // An open corner outside the cover takes the shallowest ceiling of its covered neighbors.
    const ceiling = new Map<number, number>()
    for (const t of list) {
      const corners = cornersOf(t), known = corners.filter(i => bottom.has(i)).map(i => bottom.get(i)!)
      for (const i of corners) if (!bottom.has(i)) ceiling.set(i, Math.min(ceiling.get(i) ?? Infinity, ...known))
    }
    for (const i of used) {
      const row = i % (rows + 1), col = Math.floor(i / (rows + 1))
      const y = sheetTop(i)
      vertexOf.set(i, vertices.length)
      vertices.push({ x: xAt(col), y, z: zAt(row) }); drape.push(i)
      tops.set(i, y)
    }
    for (const i of used) {
      const row = i % (rows + 1), col = Math.floor(i / (rows + 1))
      const y = Math.min((bottom.get(i) ?? ceiling.get(i))!, sheetTop(i) - 0.6)
      vertices.push({ x: xAt(col), y, z: zAt(row) }); drape.push(-1)
    }
    const under = (k: number) => k + used.length
    const faces: number[] = []
    const edges = new Map<string, [number, number, number]>()
    for (const t of list) {
      const [a, b, c] = cornersOf(t).map(i => vertexOf.get(i)!)
      faces.push(a, b, c, under(a), under(c), under(b))
      for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
        const k = p < q ? `${p},${q}` : `${q},${p}`
        if (edges.has(k)) edges.delete(k); else edges.set(k, [p, q, r])
      }
    }
    // Walls round the sheet's edge, facing away from the triangle they close. Each has its own corners, so it shades
    // as a rock face rather than as the ground it hangs from; its top corners still ride the ground.
    for (const [p, q, r] of edges.values()) {
      const P = vertices[p], Q = vertices[q], R = vertices[r]
      const ox = (P.x + Q.x) / 2 - R.x, oz = (P.z + Q.z) / 2 - R.z
      const at = vertices.length
      vertices.push({ ...P }, { ...Q }, { ...vertices[under(q)] }, { ...vertices[under(p)] })
      drape.push(drape[p], drape[q], -1, -1)
      const quad = [at, at + 1, at + 2, at, at + 2, at + 3]
      const A = vertices[quad[0]], B = vertices[quad[1]], C = vertices[quad[2]]
      const nx = (B.y - A.y) * (C.z - A.z) - (B.z - A.z) * (C.y - A.y), nz = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x)
      faces.push(...(nx * ox + nz * oz >= 0 ? quad : [quad[0], quad[2], quad[1], quad[3], quad[5], quad[4]]))
    }
    const solid: HullData = { mesh: true, vertices, faces, tone: 'terrain', drape }
    const pivot = solidPivot(solid)
    const regions = [...owners].map(o => o.region)
    const region = regions.sort((a, b) => regions.filter(r => r === b).length - regions.filter(r => r === a).length)[0]
    const id = `ground/${key}`
    const order = Math.min(...[...owners].flatMap(o => o.collisions.map(c => c.order ?? Number.MAX_SAFE_INTEGER)))
    result.push({ id, name: `Ground over ${title(key)}`, region, pivot, transform: identity(pivot),
      visual: { solid, style: 'cover' }, collisions: [{ id: `${id}/collision`, solid: clone(solid), transform: identity(pivot), order, followsVisual: true }] })
  }

  const merged = [...roofs].map(([room, list]) => merge(`roof/${room}`, `${title(room)} roof`, list[0].region, list, 'cover', 'deck'))
  const replaced = new Set(covers)
  doc.objects = [...doc.objects.filter(o => !replaced.has(o)), ...merged, ...result]
  // The surface is what a pilot stands on: closed rooms' roofs, the sheets, and the open ground everywhere else.
  for (let i = 0; i < surface.heights.length; i++) surface.heights[i] = roofTop.get(i) ?? tops.get(i) ?? ground[i]
}

/** The cliff skirt, one object, its pieces in the order of the rim band's rows so the brush can keep them under it. */
function mergeCliffs(doc: WorldDocument) {
  const band = doc.landscape.rimBand
  const pieces = doc.objects.filter(o => o.region === 'island' && o.visual && 'solid' in o.visual && 'vertices' in o.visual.solid
    && o.visual.solid.tone === 'cliff' && o.visual.solid.vertices.length === 8 && Math.min(...o.visual.solid.vertices.map(p => p.y)) <= -59.9)
  if (pieces.length !== band.length) throw new Error(`Expected one cliff piece per rim row, found ${pieces.length} for ${band.length}`)
  const row = (o: WorldObject) => {
    const first = (o.visual as { solid: HullData }).solid.vertices[0]
    let best = 0, distance = Infinity
    band.forEach((points, i) => {
      const edge = points[points.length - 1], d = Math.hypot(edge.x - first.x, edge.z - first.z)
      if (d < distance) { distance = d; best = i }
    })
    return best
  }
  const ordered = pieces.map(o => ({ o, row: row(o) })).sort((a, b) => a.row - b.row)
  if (ordered.some(({ row }, i) => row !== i)) throw new Error('Cliff pieces do not match the rim band one to one')
  const cliffs = merge('island/cliffs', 'Island cliffs', 'island', ordered.map(({ o }) => o), 'plain', 'cliff')
  const replaced = new Set(pieces)
  const at = doc.objects.findIndex(o => replaced.has(o))
  doc.objects = doc.objects.filter(o => !replaced.has(o))
  doc.objects.splice(at, 0, cliffs)
}

/** Each crystal's shard is collision under its model. */
function attachCrystals(doc: WorldDocument) {
  const crystals = doc.objects.filter(o => o.visual && 'model' in o.visual && o.visual.model.model === 'crystal')
  const orphans = doc.objects.filter(o => !o.visual && o.collisions.length && !o.rail && !o.gadget)
  for (const orphan of orphans) {
    const solid = encodeSolid(collisionSolid(orphan, orphan.collisions[0]))
    const middle = solidPivot(solid)
    const crystal = crystals.find(c => Math.hypot(c.pivot.x - middle.x, c.pivot.z - middle.z) < 1)
    if (!crystal) continue
    crystal.collisions.push(...orphan.collisions.map(c => ({ ...c, solid: encodeSolid(collisionSolid(orphan, c)), transform: identity(crystal.pivot) })))
    doc.objects.splice(doc.objects.indexOf(orphan), 1)
  }
}

/**
 * Painted road ribbons lie on the ground. Each gets collision like the rest, and is cut where the ground beneath it has
 * gone (a cavern's roof opened up under it), rather than hanging over the hole.
 */
function groundRoads(doc: WorldDocument) {
  const surface = { ...doc.landscape.surface, heights: Float32Array.from((doc.landscape.surface as Grid).heights) } as StageHeightfield
  const roads = doc.objects.filter(o => o.region === 'roads' && !o.collisions.length && untransformed(o) && o.visual && 'solid' in o.visual && 'path' in o.visual.solid)
  for (const road of roads) {
    const solid = (road.visual as { solid: Extract<SolidData, { path: unknown }> }).solid
    const runs: number[][] = [[]]
    solid.path.forEach((p, i) => {
      const under = sampleHeightfield(surface, p.x, p.z) ?? -Infinity
      if (under < p.y - 3) { if (runs[runs.length - 1].length) runs.push([]); return }
      runs[runs.length - 1].push(i)
    })
    const kept = runs.filter(run => run.length >= 3)
    const at = doc.objects.indexOf(road)
    doc.objects.splice(at, 1, ...kept.map((run, k) => {
      const piece: SolidData = { ...clone(solid), path: run.map(i => ({ ...solid.path[i] })), bank: solid.bank && run.map(i => solid.bank![i]) }
      const id = k ? `${road.id}-${k + 1}` : road.id, pivot = solidPivot(piece)
      return { ...road, id, pivot, transform: identity(pivot), visual: { solid: piece, style: 'standard' as const },
        collisions: [{ id: `${id}/collision`, solid: clone(piece), transform: identity(pivot), followsVisual: true }] }
    }))
  }
}

// --- Water. -------------------------------------------------------------------------------------------------------
/** Triangles facing up. */
function upward(vertices: readonly Vec3[], triangles: readonly (readonly [number, number, number])[]) {
  return triangles.flatMap(([a, b, c]) => {
    const p = vertices[a], q = vertices[b], r = vertices[c]
    const ny = (q.z - p.z) * (r.x - p.x) - (q.x - p.x) * (r.z - p.z)
    return ny >= 0 ? [a, b, c] : [a, c, b]
  })
}
/** A flat ribbon `width` wide along a path, `lift` above it. */
function strip(path: readonly Vec3[], width: number, lift: number): HullData {
  const vertices: Vec3[] = [], triangles: [number, number, number][] = []
  path.forEach((point, index) => {
    const before = path[Math.max(0, index - 1)], after = path[Math.min(path.length - 1, index + 1)]
    const dx = after.x - before.x, dz = after.z - before.z, span = Math.hypot(dx, dz) || 1
    const sx = -dz / span * width / 2, sz = dx / span * width / 2
    vertices.push({ x: point.x + sx, y: point.y + lift, z: point.z + sz }, { x: point.x - sx, y: point.y + lift, z: point.z - sz })
    if (index > 0) { const a = (index - 1) * 2; triangles.push([a, a + 1, a + 2], [a + 1, a + 3, a + 2]) }
  })
  return { vertices, faces: upward(vertices, triangles), tone: 'floor' }
}
function waterObject(id: string, name: string, region: string, solid: HullData): WorldObject {
  const pivot = solidPivot(solid)
  return { id, name, region, pivot, transform: identity(pivot), visual: { solid, style: 'water' }, collisions: [] }
}
/** Fit the pool to the bowl while keeping its authored limit where the bank falls away. */
function mirrorLakeSurface(lake: WaterLayout['lake'], ground: StageHeightfield): HullData {
  const center = { x: lake.x, y: lake.water, z: lake.z }
  const count = 72
  const ring = Array.from({ length: count }, (_, i) => {
    const angle = i / count * Math.PI * 2
    const dx = Math.cos(angle), dz = Math.sin(angle)
    const limit = lake.radius - 4 + .35 * Math.sin(angle * 5) + .22 * Math.cos(angle * 9)
    const point = (r: number) => ({ x: lake.x + r * dx, y: lake.water, z: lake.z + r * dz })
    const atBank = (r: number) => {
      const p = point(r)
      return (sampleHeightfield(ground, p.x, p.z) ?? -Infinity) > lake.water
    }
    for (let r = .5; r <= limit; r += .5) {
      if (!atBank(r)) continue
      let wet = r - .5, dry = r
      for (let j = 0; j < 6; j++) {
        const middle = (wet + dry) / 2
        if (atBank(middle)) dry = middle
        else wet = middle
      }
      // Run a little under the bank so the two meshes meet between samples.
      return point(Math.min(limit, dry + .10))
    }
    return point(limit)
  })
  const vertices = [center, ...ring]
  return { vertices, faces: upward(vertices, ring.map((_, i) => [0, i + 1, (i + 1) % count + 1])), tone: 'floor' }
}

function waterObjects(doc: WorldDocument, { lake }: WaterLayout): WorldObject[] {
  const objects: WorldObject[] = []
  const ground = (groundOf(doc)!.visual as { solid: Grid }).solid
  objects.push(waterObject('water/mirror-lake', 'Mirror Lake', 'bloom',
    mirrorLakeSurface(lake, { ...ground, heights: Float32Array.from(ground.heights) })))
  // The Flume's water rides its trough's own curve.
  const trough = doc.objects.find(o => o.region === 'highlands' && o.visual && 'solid' in o.visual && 'path' in o.visual.solid
    && o.visual.solid.profile === 'halfpipe')
  if (trough && trough.visual && 'solid' in trough.visual && 'path' in trough.visual.solid) {
    objects.push(waterObject('water/flume', 'Flume water', 'highlands', strip(trough.visual.solid.path, 5, 0.5)))
  }
  return objects
}

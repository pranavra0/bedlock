import { Box3, BufferGeometry, Float32BufferAttribute, Matrix4, Quaternion, Euler, Vector3, type BufferAttribute } from 'three'
import { paradisoDocument } from '../../../packages/content/maps/edited-paradiso'
import { collisionSolid, decodeSolid, documentSolids, documentTraversal, type HullData, type SolidData, type WorldDocument, type WorldObject } from '../../../packages/content/maps/world-document'
import { distanceToPath } from '../../../packages/content/maps/landforms'
import { paradisoUnderside, rounded } from '../../../packages/content/maps/paradiso/island'
import { regions, type PlanPoint, type RegionId } from '../../../packages/content/maps/paradiso/plan'
import { type Vec3 } from '../../../packages/shared/movement/math'
import { heightfieldMesh, heightIndex, sampleHeightfield } from '../../../packages/shared/physics/heightfield'
import type { StageBox, StageHeightfield, StageSolid } from '../../../packages/shared/physics/stage'
import { addStageSolid } from './architecture'
import type { EnvironmentKit } from './kit'
import type { Finish } from './materials'
import { addMeadow } from './meadow'
import { addScenery, addSceneryMotion } from './scenery-view'
import type { StageBuild } from './stage'
import { addTraversal, addTraversalStreams } from './traversal-view'
import { meshShore, type WaterShape } from './water'

/**
 * Paradiso: Dunes' painted meadow carried across the island, blending into a toy desert in the Ruins, cream paving in
 * the town and on the apron, and cooler rock on the Peak and the Highlands. Room roofs and tunnel fills shade with the
 * ground so the surface reads as one. Roads are paved ribbons with Dunes' markings, and grass clumps grow on the
 * meadow. Fixtures keep their region's plane colors from the world plan; traversal infrastructure keeps its shared
 * white, red and gold. Graybox draws the bare solids.
 */
export function paradisoStage(dressed: boolean): StageBuild {
  return (kit, tier) => {
    const document = paradisoDocument
    const moving = document.objects.flatMap(object => drawWorldObject(kit, object, document, dressed))
    const traversal = documentTraversal(document)
    addTraversal(kit, traversal)
    return (root, materials) => {
      addTraversalStreams(root, materials, traversal)
      if (!dressed) return
      addSceneryMotion(root, materials, moving)
      materials.setCloudShade(0.28)
      const bed = waterBed(document)
      addMeadow(root, materials, decodeSolid(document.landscape.surface) as StageHeightfield,
        [...documentSolids({ ...document,objects:document.objects.filter(o => !o.visual || !('solid' in o.visual) || o.visual.style !== 'cover') }).filter(s => !('heights' in s)),
          ...document.objects.flatMap(o => o.visual && 'solid' in o.visual && o.visual.style === 'standard' && 'path' in o.visual.solid ? [decodeSolid(o.visual.solid)] : [])], tier, (x, z, y, up) => {
          if (y < paradisoUnderside + 5 || bed(x, z, y) > .35) return false
          const [desert, paved] = zones(x, z)
          return desert < .3 && !(paved > .5 && up > .9)
        })
    }
  }
}

const objectMatrix = ({ transform: t, pivot }: WorldObject) =>
  new Matrix4().compose(new Vector3(t.position.x, t.position.y, t.position.z),
    new Quaternion().setFromEuler(new Euler(t.rotation.x, t.rotation.y, t.rotation.z)), new Vector3(t.scale.x, t.scale.y, t.scale.z))
    .multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))

/** Same authored materials in the game and editor. The editor gives each call its own selectable group. */
export function drawWorldObject(kit: EnvironmentKit, object: WorldObject, document: WorldDocument, dressed = true) {
  if (!dressed) {
    for (const c of object.collisions) addStageSolid(kit, collisionSolid(object, c), 'graybox')
    return []
  }
  const visual = object.visual
  if (!visual) return []
  const matrix = objectMatrix(object)
  if ('model' in visual) {
    return addScenery(kit, [visual.model], matrix)
  }
  const solid = decodeSolid(visual.solid)
  kit.withTransform(matrix, () => {
    if (visual.style === 'ground' && 'heights' in solid) addGround(kit, solid, true, document.landscape, waterBed(document))
    else if (visual.style === 'cover') addCover(kit, solid, document.landscape.surface)
    else if ((visual.style === 'tower' || visual.style === 'crown' || visual.style === 'cat' || visual.style === 'bolt') && 'size' in solid && !('heights' in solid))
      drawTowerPart(kit, solid, visual.style)
    else if (visual.style === 'water' && 'vertices' in solid) addIslandWater(kit, solid, document, matrix)
    else addStageSolid(kit, solid, visual.style === 'standard' ? 'standard' : 'plain',
      visual.style === 'standard' ? undefined : paint(solid, object.region as RegionId), visual.smooth)
  })
  return []
}

const levelPool = (vertices: readonly Vec3[]) => vertices.length > 0
  && vertices.every(point => Math.abs(point.y - vertices[0].y) <= .06)

function addIslandWater(kit: EnvironmentKit, surface: WaterShape, document: WorldDocument, placement: Matrix4) {
  if (!levelPool(surface.vertices)) {
    kit.water(surface, { channel: true, depth: .5 })
    return
  }
  const terrain = document.objects.find(object => object.visual && 'solid' in object.visual && object.visual.style === 'ground')?.visual
  const bed = decodeSolid(terrain && 'solid' in terrain ? terrain.solid : document.landscape.surface)
  const placed = new Vector3()
  kit.water(surface, {
    depth: point => {
      placed.copy(point).applyMatrix4(placement)
      const height = 'heights' in bed ? sampleHeightfield(bed, placed.x, placed.z) : undefined
      return height === undefined ? 1.5 : Math.min(3.5, placed.y - height)
    },
  })
}

/** Sand extends a little beyond a pool's open edge to paint a continuous beach and bed. */
function waterBed(document: WorldDocument) {
  const beach = 2.1
  const pools = document.objects.flatMap(object => {
    const visual = object.visual
    if (!visual || !('solid' in visual) || visual.style !== 'water' || !('vertices' in visual.solid)
      || !levelPool(visual.solid.vertices)) return []
    const matrix = objectMatrix(object)
    const vertices = visual.solid.vertices.map(point => new Vector3().copy(point).applyMatrix4(matrix))
    if (!levelPool(vertices)) return []
    const outline = meshShore({ vertices, faces: visual.solid.faces })
    const { min, max } = new Box3().setFromPoints(vertices).expandByScalar(beach)
    return [{ outline, y: vertices[0].y, min, max }]
  })
  return (x: number, z: number, y: number) => {
    let weight = 0
    for (const pool of pools) {
      if (y > pool.y + 1.2 || y < pool.y - 5 || x < pool.min.x || x > pool.max.x || z < pool.min.z || z > pool.max.z) continue
      let inside = false, nearest = beach
      for (const [a, b] of pool.outline) {
        const dx = b.x - a.x, dz = b.z - a.z
        const along = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
        nearest = Math.min(nearest, Math.hypot(x - a.x - dx * along, z - a.z - dz * along))
        if ((a.z > z) !== (b.z > z) && x < a.x + dx * (z - a.z) / dz) inside = !inside
      }
      const sand = (inside ? 1 : ease(1 - nearest / beach)) * ease((pool.y + 1.2 - y) / 1.2)
      weight = Math.max(weight, sand)
    }
    return weight
  }
}

/** Structural steel and oxide keep their own finishes; everything else takes its region's colors. */
function paint(solid: StageSolid, region: RegionId | undefined): Finish | undefined {
  if (!region || !regions.some(r => r.id === region) || solid.tone === 'steel' || solid.tone === 'oxide') return undefined
  if (region === 'underground') {
    switch (solid.tone) {
      case 'floor':
      case 'deck':
      case 'ramp': return 'caveFloor'
      case 'wall':
      case 'facade': return 'caveWall'
      case 'ledge': return 'caveLedge'
      default: return 'caveStone'
    }
  }
  if (region === 'sunburst' && (solid.tone === 'deck' || solid.tone === 'floor')) return 'townDeck'
  if (region === 'sunburst' && solid.tone === 'ramp') return 'townRamp'
  if (region === 'ruins' && 'vertices' in solid) {
    return solid.tone === 'ledge' ? 'sandstoneBand' : solid.tone === 'wall' ? 'sandstoneDark' : 'sandstone'
  }
  const variant = solid.tone === 'facade' && 'center' in solid ? Math.abs(Math.round(solid.center.x * 7 + solid.center.z * 13)) % 3
    : solid.tone === 'deck' || solid.tone === 'floor' || solid.tone === 'ramp' ? 1
    : solid.tone === 'cliff' ? 2 : 0
  return `${region}${variant}` as Finish
}

const inside = (outline: readonly PlanPoint[], x: number, z: number) => {
  let hit = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j]
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) hit = !hit
  }
  return hit
}
const loops = new Map<RegionId, PlanPoint[]>(regions.map(region => [region.id, [...region.outline, region.outline[0]]]))
/** Distance outside a region's outline, negative inside. */
const outside = (id: RegionId, x: number, z: number) => {
  const loop = loops.get(id)!
  const d = distanceToPath(loop, x, z)
  return inside(loop, x, z) ? -d : d
}
const ease = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}
const apron = { x0: 88, x1: 154, z0: -60, z1: 26 }
/**
 * The toy desert: the Colosseum, the gorge and the spires. It starts south of the ravine's mouth and stops short of
 * Bloom, and its edge wanders so the green gives way to sand along a curve rather than a surveyed line.
 */
const desertLoop = (() => {
  const outline = rounded([
    { x: -14, z: 106 }, { x: 2, z: 80 }, { x: 30, z: 70 }, { x: 64, z: 52 }, { x: 104, z: 50 }, { x: 150, z: 62 }, { x: 178, z: 80 },
    { x: 168, z: 122 }, { x: 146, z: 152 }, { x: 108, z: 178 }, { x: 56, z: 190 }, { x: 14, z: 186 }, { x: -8, z: 150 },
  ])
  return [...outline, outline[0]]
})()
const wander = (x: number, z: number) => 7 * Math.sin(x * .043 + z * .021) + 4 * Math.sin(z * .071 - x * .033 + 1.7)

/**
 * Ground zones at (x, z), as weights from 0 to 1: the Ruins' desert, paving in the town's core and on Cloudport's
 * apron, and the cool rock of the Peak and the Highlands. The shader blends them with a painted edge.
 */
function zones(x: number, z: number): [number, number, number] {
  const edge = distanceToPath(desertLoop, x, z) * (inside(desertLoop, x, z) ? -1 : 1) + wander(x, z)
  const desert = ease((15 - edge) / 30)
  const town = ease((56 - Math.hypot(x - 4, z - 6)) / 12)
  const port = ease((3 - Math.max(apron.x0 - x, x - apron.x1, apron.z0 - z, z - apron.z1)) / 6)
  const rock = Math.max(ease((8 - outside('peak', x, z)) / 20), ease((8 - outside('highlands', x, z)) / 20))
  return [desert, Math.max(town, port) * (1 - desert), rock * (1 - desert)]
}
const tintsOf = (vertices: readonly Vec3[]) => vertices.map(({ x, z }) => zones(x, z))

/**
 * The heightfield inside the rim. Its stepped edge is covered by the rim band, the ground rolled smoothly over the lip
 * down to the cliff skirt.
 */
function addGround(kit: EnvironmentKit, field: StageHeightfield, dressed: boolean, landscape: Pick<WorldDocument['landscape'], 'rimBand' | 'outline' | 'surface'>,
  bed: ReturnType<typeof waterBed>) {
  const { rimBand, outline } = landscape
  const surface = decodeSolid(landscape.surface) as StageHeightfield
  const mesh = heightfieldMesh(field)
  const { faces } = mesh
  // An open cavern's chasm drops out through the underside: its walls stop there, and the bottomless middle isn't drawn.
  const floor = paradisoUnderside + 2
  const vertices = mesh.vertices.map(vertex => vertex.y < floor ? { ...vertex, y: floor } : vertex)
  const sunk = mesh.vertices.map(({ y }) => y < floor)
  const within = vertices.map(({ x, z }) => inside(outline, x, z))
  const kept: number[] = []
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [faces[i], faces[i + 1], faces[i + 2]]
    if (within[a] && within[b] && within[c] && !(sunk[a] && sunk[b] && sunk[c])) kept.push(a, b, c)
  }
  const band = rimBand.flat()
  const columns = rimBand[0].length
  const bandFaces: number[] = []
  for (let row = 0; row < rimBand.length; row++) {
    const next = (row + 1) % rimBand.length
    for (let column = 0; column < columns - 1; column++) {
      const a = row * columns + column, b = next * columns + column
      // Wound to face up.
      bandFaces.push(a, b + 1, a + 1, a, b, b + 1)
    }
  }
  if (!dressed) {
    kit.hull('concrete', { vertices, faces: kept })
    kit.hull('concrete', { vertices: band, faces: bandFaces })
    return
  }
  // Ground cut away under a sheet (a tunnel's or cavern's walls) gets corners of its own, so the walls shade as rock
  // while the open ground beside them takes the surface's normals, as the sheets do, and no seam shows.
  const gridIndex = (k: number) => heightIndex(field, Math.floor(k / (field.cols + 1)), k % (field.cols + 1))
  const cut = mesh.vertices.map((_, k) => field.heights[gridIndex(k)] < surface.heights[gridIndex(k)] - 0.3)
  const walls = new Map<number, number>()
  const points = [...vertices]
  const triangles = [...kept]
  for (let f = 0; f < triangles.length; f += 3) {
    const corners = [triangles[f], triangles[f + 1], triangles[f + 2]]
    if (!corners.some(k => cut[k])) continue
    corners.forEach((k, j) => {
      if (!walls.has(k)) { walls.set(k, points.length); points.push(vertices[k]) }
      triangles[f + j] = walls.get(k)!
    })
  }
  for (const [shape, faces] of [[points, triangles], [band, bandFaces]] as const) {
    const geometry = new BufferGeometry().setIndex([...faces])
      .setAttribute('position', new Float32BufferAttribute(shape.flatMap(({ x, y, z }) => [x, y, z]), 3))
    geometry.computeVertexNormals()
    const normals = geometry.getAttribute('normal')
    if (shape === points) {
      for (let k = 0; k < vertices.length; k++) {
        const i = gridIndex(k)
        if (Math.abs(field.heights[i] - surface.heights[i]) > 0.05) continue
        const n = surfaceNormal(surface, i)
        if (n) normals.setXYZ(k, n.x, n.y, n.z)
      }
    }
    const tints = shape.map(({ x, y, z }) => {
      const tint = zones(x, z)
      const sand = bed(x, z, y)
      if (sand > 0) tint[0] = -sand
      return tint
    })
    kit.hull('islandGround', { vertices: shape, faces }, undefined, normals, tints)
  }
}

/**
 * The surface's normal at a grid vertex, from its neighbors' heights. At the brink of a sheer drop (the rim, the silo,
 * a cavern's chasm) there is none: the mesh's own normal turns the edge into the wall below it.
 */
function surfaceNormal(surface: StageHeightfield, i: number) {
  const { rows, cols, size, heights } = surface
  const row = i % (rows + 1), col = Math.floor(i / (rows + 1)), h = heights[i]
  const at = (r: number, c: number) => r < 0 || c < 0 || r > rows || c > cols ? h : heights[heightIndex(surface, r, c)]
  const west = at(row, col - 1), east = at(row, col + 1), north = at(row - 1, col), south = at(row + 1, col)
  if ([west, east, north, south].some(value => Math.abs(value - h) > 8)) return undefined
  const dx = (east - west) / (2 * size.x / cols), dz = (south - north) / (2 * size.z / rows)
  const length = Math.hypot(dx, 1, dz)
  return { x: -dx / length, y: 1 / length, z: -dz / length }
}

/**
 * A roof slab or a ground sheet, shaded as the ground it carries. A sheet's draped top takes the surface's normals so
 * it meets the open ground without a crease; its underside faces down.
 */
function addCover(kit: EnvironmentKit, solid: StageSolid, surfaceData: SolidData) {
  const hull = 'vertices' in solid ? solid : 'center' in solid && !('edgeRise' in solid) && !('heights' in solid) ? boxHull(solid) : undefined
  if (!hull) return
  const drape = (hull as HullData).drape
  let normals: BufferAttribute | undefined
  if (drape) {
    const geometry = new BufferGeometry().setIndex([...hull.faces])
      .setAttribute('position', new Float32BufferAttribute(hull.vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
    geometry.computeVertexNormals()
    normals = geometry.getAttribute('normal') as BufferAttribute
    // The top: faces whose corners all ride the ground. Walls have corners of their own below.
    const surface = decodeSolid(surfaceData) as StageHeightfield
    for (let f = 0; f < hull.faces.length; f += 3) {
      const corners = [hull.faces[f], hull.faces[f + 1], hull.faces[f + 2]]
      if (corners.some(k => drape[k] < 0)) continue
      for (const k of corners) {
        const n = surfaceNormal(surface, drape[k])
        if (n) normals.setXYZ(k, n.x, n.y, n.z)
      }
    }
  }
  kit.hull('islandGround', hull, undefined, normals, tintsOf(hull.vertices))
}

function boxHull({ center, size }: StageBox) {
  const vertices: Vec3[] = []
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    vertices.push({ x: center.x + sx * size.x / 2, y: center.y + sy * size.y / 2, z: center.z + sz * size.z / 2 })
  }
  // Corner index: x * 4 + y * 2 + z, each 0 or 1.
  const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
  return { vertices, faces: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]) }
}

// Keep the running surface flush. The crooked clock signs hang outside the
// roof edge so the whole centre of each crown remains clear for landings.
function drawTowerPart(kit: EnvironmentKit, solid: StageBox, style: 'tower' | 'crown' | 'cat' | 'bolt') {
  const { center: c, size: { x: w, y: h, z: d }, tone } = solid
  const frame = kit.frame(c.x, c.y, c.z)
  const seed = Math.abs(Math.round(c.x * 13 + c.z * 7))
  if (tone === 'steel' || tone === 'facade') {
    const colors = ['towerBlue', 'towerPlum', 'towerJade', 'towerClay'] as const
    frame.part(tone === 'steel' ? 'towerInk' : colors[seed % colors.length], [0, 0, 0], [w, h, d], true)
    if (tone === 'steel' || h < 3) return

    // Draw in the plane of each wall so the panes can lean without sticking out.
    const rows = Math.max(1, Math.floor(h / 4.5))
    for (let side = 0; side < 4; side++) {
      const span = side % 2 ? d : w
      if (span < 1.5) continue
      const face = kit.frame(c.x, c.y, c.z,
        new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), side * Math.PI / 2))
      const depth = (side % 2 ? w : d) / 2
      const slots = Math.ceil(span / 3.6)
      const pitch = span / slots
      for (let row = 0; row < rows; row++) {
        for (let i = 0; i < slots; i++) {
          const key = seed + side * 19 + row * 31 + i * 13
          const x = pitch * (i + .5 - slots / 2)
          const y = h * ((row + .5) / rows - .5) + (key % 5 - 2) * .11
          const a = pitch * (.19 + .04 * (key % 4))
          const b = Math.min(h / rows * .29, .85 + .13 * (key % 6))
          const lean = (key % 7 - 3) * .036 * pitch
          const pane = (inset: number) => [
            [x-a+inset, y-b+inset], [x+a-inset, y-b+inset],
            [x+a+lean-inset, y+b-inset], [x-a+lean+inset, y+b+lean*.6-inset],
          ] as const
          face.profile('towerInk', pane(0), depth + .035, depth - .01)
          face.profile('towerGlass', pane(.14), depth + .06, depth + .03)
        }
      }
    }
    return
  }
  // A muted concrete ledge with a fine shadow reveal keeps the climbable floor legible.
  frame.part('townRamp', [0, -.08, 0], [w, h - .16, d], true)
  frame.part('recess', [0, h / 2 - .12, 0], [w, .08, d])
  frame.part('townRamp', [0, h / 2 - .04, 0], [w, .08, d], true)
  if (style === 'tower') return

  if (style === 'cat') {
    // Twin ears, a sleepy face and a fang on the oversize projecting eaves.
    const mask = kit.frame(c.x, c.y, c.z + d / 2 + .15)
    const r = w / 2
    mask.profile('towerInk', [[-r,-.4], [-r+1,5.8], [-r+5,.5], [r-5,.5], [r-1,5.8], [r,-.4]], .18, -.18)
    for (const side of [-1, 1]) {
      const ear = side * (r - 1.5)
      mask.profile('towerLip', [[ear,4], [ear - side * 2.6,.8], [ear + side * .7,.8]], .22, .18)
      const eye = side * r * .52
      mask.profile('towerLight', [[eye-1.6,.07], [eye+1.6,.07], [eye+side*1.4,.43]], .24, .2)
    }
    mask.profile('towerLight', [[1,-.35],[2,-.35],[1.3,-1.55]], .21, .13)
    return
  }
  if (style === 'bolt') {
    // A pair of swept-back wing signs, outside the walkable perimeter.
    for (const side of [-1, 1]) {
      const wing = kit.frame(c.x + side * w / 2, c.y, c.z,
        new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), side * Math.PI / 2))
      wing.profile('towerLip', [[-4,-.4],[3,-.4],[7,3],[3,2.4],[9,7],[0,4.5]], .22, -.22)
      wing.profile('railGold', [[-3,0],[2,1.9],[.5,2.4],[7,6],[1,4]], .26, .22)
    }
    return
  }

  const sign = seed % 2 ? 1 : -1
  const side = c.z < 0 ? 1 : -1
  const face = kit.frame(c.x + sign * (w / 2 - 2.4), c.y, c.z + side * (d / 2 + .1),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), side < 0 ? Math.PI : 0))
  const tip = 4.8 + seed % 4
  face.profile('towerInk', [[-2,-1], [2,-1], [1.65,2.2], [2.6,2], [sign * 1.4,tip], [-2.6,2], [-1.7,2.3]], .12, -.12)
  face.profile('towerLip', [[-2.6,2], [sign * 1.4,tip], [2.6,2], [0,3.1]], .16, .12)
  const dial = Array.from({ length: 12 }, (_, i) => {
    const a = i * Math.PI / 6
    return [1.3 * Math.cos(a), .88 + 1.3 * Math.sin(a)] as const
  })
  face.profile('towerLight', dial, .2, .16)
  face.profile('towerInk', [[-.16,.73], [-.82,1.55], [-.05,1.1], [.83,1.78], [.18,.73]], .24, .2)
}

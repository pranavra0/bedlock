import { BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three'
import { distanceToPath } from '../../../packages/content/maps/landforms'
import { islandRim, paradiso, paradisoUnderside, ravine, rounded, tunnels, type ParadisoBuild } from '../../../packages/content/maps/paradiso/island'
import { regions, type PlanPoint, type RegionId } from '../../../packages/content/maps/paradiso/plan'
import { railPath } from '../../../packages/content/traversal/network'
import { vec, type Vec3 } from '../../../packages/shared/movement/math'
import { heightfieldMesh, sampleHeightfield } from '../../../packages/shared/physics/heightfield'
import type { StageBox, StageHeightfield, StageSolid, StageSweep } from '../../../packages/shared/physics/stage'
import { addStageSolid } from './architecture'
import type { EnvironmentKit } from './kit'
import type { Finish } from './materials'
import { addMeadow } from './meadow'
import { addScenery, addSceneryMotion } from './scenery-view'
import type { StageBuild } from './stage'
import { addTraversal, addTraversalStreams } from './traversal-view'

/**
 * Paradiso: Dunes' painted meadow carried across the island, blending into a toy desert in the Ruins, cream paving in
 * the town and on the apron, and cooler rock on the Peak and the Highlands. Room roofs and tunnel fills shade with the
 * ground so the surface reads as one. Roads are paved ribbons with Dunes' markings, and grass clumps grow on the
 * meadow. Fixtures keep their region's plane colors from the world plan; traversal infrastructure keeps its shared
 * white, red and gold. Graybox draws the bare solids.
 */
export function paradisoStage(dressed: boolean): StageBuild {
  return (kit, tier) => {
    const build = paradiso()
    const { map, regionOf, water, cascade, groundCover } = build
    for (const solid of map.solids) {
      if ('heights' in solid) addGround(kit, solid, dressed, build)
      else if (dressed && build.dressed.has(solid)) continue
      else if (dressed && groundCover.has(solid)) addCover(kit, solid)
      else {
        addStageSolid(kit, solid, dressed ? 'plain' : 'graybox', dressed ? paint(solid, regionOf.get(solid)) : undefined,
          build.smooth.has(solid))
      }
    }
    addTraversal(kit, map.traversal!)
    const moving = dressed ? addScenery(kit, build.dressing) : []
    const roads = dressed ? roadRibbons(build) : []
    for (const road of roads) addStageSolid(kit, road, 'standard')
    if (dressed) {
      addTunnelMarkers(kit)
      addPolygon(kit, 'water', Array.from({ length: 24 }, (_, index) => {
        const angle = index / 24 * Math.PI * 2
        return { x: water.lake.x + Math.cos(angle) * (water.lake.radius - 4), z: water.lake.z + Math.sin(angle) * (water.lake.radius - 4) }
      }), water.lake.water)
      addStrip(kit, 'water', water.flume, 5, 0.5)
      // The Canal: a shallow stream down the middle of the town's flood channel.
      const canal = ravine.filter(({ z }) => z >= -45 && z <= 52).map(({ x, z }) => vec(x, 0, z))
      addStrip(kit, 'water', railPath(canal, { spacing: 3 }).map(({ x, z }) => ({ x, y: canalFloor(build, x, z), z })), 8, 0.35)
      const height = cascade.top - cascade.bottom
      kit.frame(cascade.x, cascade.bottom + height / 2, cascade.z).part('cascade', [0, 0, 0], [cascade.width, height, 1.6])
    }
    return (root, materials) => {
      addTraversalStreams(root, materials, map.traversal!)
      if (!dressed) return
      addSceneryMotion(root, materials, moving)
      materials.setCloudShade(0.28)
      const blockers = map.solids.filter(solid => !groundCover.has(solid) && !('heights' in solid))
      addMeadow(root, materials, build.surface, [...blockers, ...roads], tier, (x, z, y, up) => {
        if (y < paradisoUnderside + 5) return false
        const [desert, paved] = zones(x, z)
        return desert < .3 && !(paved > .5 && up > .9)
      })
    }
  }
}

/** The channel floor under the Canal: the lowest ground across its middle. */
function canalFloor({ surface }: ParadisoBuild, x: number, z: number) {
  let low = Infinity
  for (const dx of [-4, -2, 0, 2, 4]) low = Math.min(low, sampleHeightfield(surface, x + dx, z) ?? Infinity)
  return low
}

/** Structural steel and oxide keep their own finishes; everything else takes its region's colors. */
function paint(solid: StageSolid, region: RegionId | undefined): Finish | undefined {
  if (!region || solid.tone === 'steel' || solid.tone === 'oxide') return undefined
  if (region === 'underground') return solid.tone === 'floor' || solid.tone === 'deck' || solid.tone === 'ramp' ? 'caveFloor' : 'caveStone'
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
function addGround(kit: EnvironmentKit, field: StageHeightfield, dressed: boolean, { rimBand }: ParadisoBuild) {
  const mesh = heightfieldMesh(field)
  const { faces } = mesh
  // An open cavern's chasm drops out through the underside: its walls stop there, and the bottomless middle isn't drawn.
  const floor = paradisoUnderside + 2
  const vertices = mesh.vertices.map(vertex => vertex.y < floor ? { ...vertex, y: floor } : vertex)
  const sunk = mesh.vertices.map(({ y }) => y < floor)
  const within = vertices.map(({ x, z }) => inside(islandRim, x, z))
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
  for (const [points, triangles] of [[vertices, kept], [band, bandFaces]] as const) {
    const geometry = new BufferGeometry().setIndex([...triangles])
      .setAttribute('position', new Float32BufferAttribute(points.flatMap(({ x, y, z }) => [x, y, z]), 3))
    geometry.computeVertexNormals()
    kit.hull('islandGround', { vertices: points, faces: triangles }, undefined, geometry.getAttribute('normal'), tintsOf(points))
  }
}

/** A room roof or tunnel fill, shaded as the ground it carries. */
function addCover(kit: EnvironmentKit, solid: StageSolid) {
  const hull = 'vertices' in solid ? solid : 'center' in solid && !('edgeRise' in solid) && !('heights' in solid) ? boxHull(solid) : undefined
  if (!hull) return
  kit.hull('islandGround', hull, undefined, undefined, tintsOf(hull.vertices))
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

/** The graded roads as paved ribbons a little above the ground, banked with it, with Dunes' curbs and markings. */
function roadRibbons({ roads }: ParadisoBuild): StageSweep[] {
  return roads.map(({ half, samples }) => ({
    path: samples.map(({ x, y, z }) => ({ x, y: y + 0.08, z })),
    bank: samples.map(({ bank }) => -bank),
    width: half * 2, profile: 'road', curl: 0.04, thickness: 0.5, openEnd: 'both', tone: 'deck',
  }))
}

/** Blue follows the northern works. Amber leads around the cistern and toward Sunset. */
function addTunnelMarkers(kit: EnvironmentKit) {
  const northern = new Set(['pump-branch', 'north-loop', 'crosscut', 'station-branch', 'north-portal'])
  const southern = new Set(['grotto-cistern', 'south-loop', 'vault-ramp', 'gorge-door'])
  const up = new Vector3(0, 1, 0)
  for (const { id, path, half } of tunnels) {
    const finish = northern.has(id) ? 'tunnelBlue' : southern.has(id) ? 'tunnelAmber' : undefined
    if (!finish) continue
    const line = railPath(path, { spacing: 11 })
    for (let i = 0; i < line.length; i++) {
      const { x, y, z } = line[i]
      const from = line[Math.max(0, i - 1)], to = line[Math.min(i + 1, line.length - 1)]
      const yaw = Math.atan2(to.x - from.x, to.z - from.z)
      const frame = kit.frame(x, y, z, new Quaternion().setFromAxisAngle(up, yaw))
      for (const side of [-1, 1]) {
        frame.part(finish, [side * (half - 1.5), 0.14, 0], [0.3, 0.22, 2])
        if (i === 0 || i === line.length - 1) frame.part(finish, [side * (half - 1.5), 1.2, 0], [0.23, 2.4, 0.23])
      }
    }
  }
}

/** Triangles facing up: each is wound so its normal points to +y. */
function upward(vertices: readonly Vec3[], triangles: readonly (readonly [number, number, number])[]) {
  return triangles.flatMap(([a, b, c]) => {
    const p = vertices[a], q = vertices[b], r = vertices[c]
    const ny = (q.z - p.z) * (r.x - p.x) - (q.x - p.x) * (r.z - p.z)
    return ny >= 0 ? [a, b, c] : [a, c, b]
  })
}

/** A flat convex polygon at height `y`. */
function addPolygon(kit: EnvironmentKit, finish: Finish, points: readonly PlanPoint[], y: number) {
  const vertices = points.map(({ x, z }) => ({ x, y, z }))
  const triangles = points.slice(2).map((_, index) => [0, index + 1, index + 2] as const)
  kit.hull(finish, { vertices, faces: upward(vertices, triangles) })
}

/** A flat ribbon `width` wide along a path, `lift` above it. */
function addStrip(kit: EnvironmentKit, finish: Finish, path: readonly Vec3[], width: number, lift: number) {
  const vertices: Vec3[] = []
  const triangles: [number, number, number][] = []
  path.forEach((point, index) => {
    const before = path[Math.max(0, index - 1)], after = path[Math.min(path.length - 1, index + 1)]
    const dx = after.x - before.x, dz = after.z - before.z
    const span = Math.hypot(dx, dz) || 1
    const sx = -dz / span * width / 2, sz = dx / span * width / 2
    vertices.push({ x: point.x + sx, y: point.y + lift, z: point.z + sz }, { x: point.x - sx, y: point.y + lift, z: point.z - sz })
    if (index > 0) {
      const a = (index - 1) * 2
      triangles.push([a, a + 1, a + 2], [a + 1, a + 3, a + 2])
    }
  })
  kit.hull(finish, { vertices, faces: upward(vertices, triangles) })
}

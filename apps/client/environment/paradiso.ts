import { BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three'
import { paradiso, paradisoUnderside, tunnels, type ParadisoBuild } from '../../../packages/content/maps/paradiso/island'
import { regions, type PlanPoint, type RegionId } from '../../../packages/content/maps/paradiso/plan'
import { railPath } from '../../../packages/content/traversal/network'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { heightfieldMesh } from '../../../packages/shared/physics/heightfield'
import type { StageHeightfield, StageSolid } from '../../../packages/shared/physics/stage'
import { addStageSolid } from './architecture'
import type { EnvironmentKit } from './kit'
import type { Finish } from './materials'
import type { StageBuild } from './stage'
import { addTraversal, addTraversalStreams } from './traversal-view'

/**
 * Paradiso's blockout: every solid painted flat in its region's plane colors from the world plan, the ground colored
 * by region with the roads paved, water in Mirror Lake and the Flume, and the Highland Falls. Tunnel roofs take the
 * ground's colors so the surface reads as one. Traversal infrastructure keeps its shared white, red and gold. Graybox
 * draws the bare solids.
 */
export function paradisoStage(dressed: boolean): StageBuild {
  return kit => {
    const build = paradiso()
    const { map, regionOf, water, cascade } = build
    for (const solid of map.solids) {
      if ('heights' in solid) addGround(kit, solid, dressed, build)
      else if (dressed && 'vertices' in solid && solid.tone === 'terrain') {
        const top = solid.vertices.slice(4)
        const middle = top.reduce((sum, { x, y, z }) => ({ x: sum.x + x / top.length, y: sum.y + y / top.length, z: sum.z + z / top.length }), { x: 0, y: 0, z: 0 })
        addStageSolid(kit, solid, 'plain', groundFinish(build, middle.x, middle.y, middle.z, 1))
      } else addStageSolid(kit, solid, dressed ? 'plain' : 'graybox', dressed ? paint(solid, regionOf.get(solid)) : undefined)
    }
    addTraversal(kit, map.traversal!)
    if (dressed) {
      addTunnelMarkers(kit)
      addPolygon(kit, 'water', Array.from({ length: 24 }, (_, index) => {
        const angle = index / 24 * Math.PI * 2
        return { x: water.lake.x + Math.cos(angle) * (water.lake.radius - 4), z: water.lake.z + Math.sin(angle) * (water.lake.radius - 4) }
      }), water.lake.water)
      addStrip(kit, 'water', water.flume, 5, 0.5)
      const height = cascade.top - cascade.bottom
      kit.frame(cascade.x, cascade.bottom + height / 2, cascade.z).part('cascade', [0, 0, 0], [cascade.width, height, 1.6])
    }
    return (root, materials) => {
      if (dressed) materials.setCloudShade(0.28)
      addTraversalStreams(root, materials, map.traversal!)
    }
  }
}

/** Structural steel and oxide keep their own finishes; everything else takes its region's colors. */
function paint(solid: StageSolid, region: RegionId | undefined): Finish | undefined {
  if (!region || solid.tone === 'steel' || solid.tone === 'oxide') return undefined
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
const outlineOf = (id: RegionId) => regions.find(region => region.id === id)!.outline

/**
 * The ground's finish under a triangle: asphalt on the roads, rock on the Peak, meadow in the valley and the Highlands
 * with stone cliffs, sandstone in the Ruins, concrete at Cloudport, paving in the city.
 */
function groundFinish(build: ParadisoBuild, x: number, y: number, z: number, upright: number): Finish {
  if (upright > 0.75 && build.onRoad(x, z)) return 'asphalt'
  if (inside(outlineOf('ruins'), x, z)) return upright > 0.85 && y > -1 ? 'ruins2' : 'sandstone'
  if (z < -60 && inside(outlineOf('peak'), x, z)) return upright > 0.8 ? 'peak0' : 'peak2'
  if (inside(outlineOf('highlands'), x, z) || inside(outlineOf('bloom'), x, z)) return upright > 0.7 ? 'terrain' : 'highlands2'
  if (inside(outlineOf('cloudport'), x, z)) return 'concrete'
  return upright > 0.8 ? 'pavement' : 'sunburst0'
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

/** The heightfield, with the sheer drop past the rim cut off at the underside and each triangle colored by region. */
function addGround(kit: EnvironmentKit, field: StageHeightfield, dressed: boolean, build: ParadisoBuild) {
  const { vertices, faces } = heightfieldMesh(field)
  const shown = vertices.map(({ x, y, z }) => ({ x, y: Math.max(y, paradisoUnderside), z }))
  const kept: number[] = []
  for (let i = 0; i < faces.length; i += 3) {
    if ([faces[i], faces[i + 1], faces[i + 2]].some(index => vertices[index].y > -150)) kept.push(faces[i], faces[i + 1], faces[i + 2])
  }
  if (!dressed) {
    kit.hull('concrete', { vertices: shown, faces: kept })
    return
  }
  const geometry = new BufferGeometry().setIndex(kept)
    .setAttribute('position', new Float32BufferAttribute(shown.flatMap(({ x, y, z }) => [x, y, z]), 3))
  geometry.computeVertexNormals()
  const normals = geometry.getAttribute('normal')
  const groups = new Map<Finish, number[]>()
  for (let i = 0; i < kept.length; i += 3) {
    const a = shown[kept[i]], b = shown[kept[i + 1]], c = shown[kept[i + 2]]
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const upright = Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1)
    const finish = groundFinish(build, (a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3, upright)
    let group = groups.get(finish)
    if (!group) groups.set(finish, group = [])
    group.push(kept[i], kept[i + 1], kept[i + 2])
  }
  for (const [finish, group] of groups) kit.hull(finish, { vertices: shown, faces: group }, undefined, normals)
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

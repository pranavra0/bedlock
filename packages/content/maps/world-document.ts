import { roadMesh, sweepMesh } from '../../shared/physics/road'
import type { ArenaMap, MapId } from './arena'
import type { Vec3 } from '../../shared/movement/math'
import { stageTemplate, type StageHeightfield, type StageSolid } from '../../shared/physics/stage'
import { railLine, type Gadget, type Rail } from '../traversal/network'
import { islandRim, ravine, type Dressing, type ParadisoBuild } from './paradiso/island'

export interface Transform { position: Vec3; rotation: Vec3; scale: Vec3 }
export type SolidData = Exclude<StageSolid, StageHeightfield> | (Omit<StageHeightfield, 'heights'> & { heights: number[] })
export interface CollisionGeometry { id: string; solid: SolidData; transform: Transform; order?: number; followsVisual?: boolean }
export interface WorldObject {
  id: string
  name: string
  region: string
  /** Editor visibility is independent of whether the object exists in the game. */
  hidden?: boolean
  pivot: Vec3
  transform: Transform
  visual?: { solid: SolidData; style: 'ground' | 'cover' | 'plain' | 'standard'; smooth?: boolean } | { model: Dressing }
  collisions: CollisionGeometry[]
  rail?: Rail
  gadget?: Gadget
}
export interface WorldDocument {
  version: 1
  mapId: MapId
  objects: WorldObject[]
  /** Presentation data is pinned with the geometry, rather than regenerated when loading a saved map. */
  landscape: {
    surface: SolidData
    rimBand: Vec3[][]
    outline: { x:number; z:number }[]
    canal: Vec3[]
    water: ParadisoBuild['water']
    cascade: ParadisoBuild['cascade']
  }
}
export const identity = (position: Vec3 = { x: 0, y: 0, z: 0 }): Transform => ({
  position: { ...position }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
})
export const clone = <T>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T
export const encodeSolid = (solid: StageSolid): SolidData => 'heights' in solid ? { ...solid, heights: Array.from(solid.heights) } : clone(solid)
export const decodeSolid = (solid: SolidData): StageSolid => 'heights' in solid ? { ...solid, heights: Float32Array.from(solid.heights) } : solid

export function solidPivot(solid: SolidData): Vec3 {
  if ('center' in solid) return { ...solid.center }
  const points = 'path' in solid ? solid.path : solid.vertices
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const p of points) for (const axis of ['x', 'y', 'z'] as const) {
    min[axis] = Math.min(min[axis], p[axis]); max[axis] = Math.max(max[axis], p[axis])
  }
  return { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 }
}

/** Euler XYZ, matching the editor's Three.js controls. Pure arithmetic, shared by client and server. */
export function transformPoint(point: Vec3, transform: Transform, pivot: Vec3): Vec3 {
  if (unchanged(transform, pivot)) return { ...point }
  let x = (point.x - pivot.x) * transform.scale.x
  let y = (point.y - pivot.y) * transform.scale.y
  let z = (point.z - pivot.z) * transform.scale.z
  const r = transform.rotation
  const cx = Math.cos(r.x), sx = Math.sin(r.x), cy = Math.cos(r.y), sy = Math.sin(r.y), cz = Math.cos(r.z), sz = Math.sin(r.z)
  ;[x, y] = [x * cz - y * sz, x * sz + y * cz]
  ;[x, z] = [x * cy + z * sy, -x * sy + z * cy]
  ;[y, z] = [y * cx - z * sx, y * sx + z * cx]
  return { x: x + transform.position.x, y: y + transform.position.y, z: z + transform.position.z }
}
const unchanged = (t: Transform, p: Vec3) => t.position.x === p.x && t.position.y === p.y && t.position.z === p.z
  && t.rotation.x === 0 && t.rotation.y === 0 && t.rotation.z === 0 && t.scale.x === 1 && t.scale.y === 1 && t.scale.z === 1

export function transformedSolid(data: SolidData, t: Transform, pivot: Vec3): StageSolid {
  const solid = decodeSolid(data)
  if (unchanged(t, pivot)) return solid
  const point = (p: Vec3) => transformPoint(p, t, pivot)
  if ('vertices' in solid) return { ...solid, vertices: solid.vertices.map(point) }
  if ('path' in solid) {
    const mesh = sweepMesh(solid)
    return { vertices:mesh.vertices.map(point), faces:[...mesh.asphalt,...mesh.stripes,...mesh.shoulders,...mesh.shell], mesh:true, tone:solid.tone }
  }
  if ('heights' in solid) {
    // A heightfield stays a heightfield. The inspector restricts rotation to zero and positive scaling.
    return { ...solid, center: point(solid.center), size: { x: solid.size.x * t.scale.x, z: solid.size.z * t.scale.z },
      heights: Float32Array.from(solid.heights, h => h * t.scale.y) }
  }
  if ('edgeRise' in solid || (solid.rotation && (t.scale.x !== t.scale.y || t.scale.x !== t.scale.z))) {
    const boxFaces = [0,1,3,0,3,2,4,6,7,4,7,5,0,4,5,0,5,1,2,3,7,2,7,6,0,2,6,0,6,4,1,5,7,1,7,3]
    const mesh = 'edgeRise' in solid ? roadMesh(solid) : {
      vertices:[-1,1].flatMap(x => [-1,1].flatMap(y => [-1,1].map(z => ({ x:x*solid.size.x/2,y:y*solid.size.y/2,z:z*solid.size.z/2 })))),
      asphalt:boxFaces,stripes:[],shoulders:[],shell:[],
    }
    const q=solid.rotation ?? {x:0,y:0,z:0,w:1}
    const vertices=mesh.vertices.map(v => {
      const tx=2*(q.y*v.z-q.z*v.y),ty=2*(q.z*v.x-q.x*v.z),tz=2*(q.x*v.y-q.y*v.x)
      return point({ x:v.x+q.w*tx+q.y*tz-q.z*ty+solid.center.x,
        y:v.y+q.w*ty+q.z*tx-q.x*tz+solid.center.y,z:v.z+q.w*tz+q.x*ty-q.y*tx+solid.center.z })
    })
    return { vertices,faces:[...mesh.asphalt,...mesh.stripes,...mesh.shoulders,...mesh.shell],tone:solid.tone,...('edgeRise' in solid ? {mesh:true as const} : {}) }
  }
  const r = t.rotation
  const c1 = Math.cos(r.x / 2), c2 = Math.cos(r.y / 2), c3 = Math.cos(r.z / 2)
  const s1 = Math.sin(r.x / 2), s2 = Math.sin(r.y / 2), s3 = Math.sin(r.z / 2)
  const a = { x: s1*c2*c3+c1*s2*s3, y: c1*s2*c3-s1*c2*s3, z: c1*c2*s3+s1*s2*c3, w: c1*c2*c3-s1*s2*s3 }
  const b = solid.rotation ?? { x: 0, y: 0, z: 0, w: 1 }
  return { ...solid, center: point(solid.center), size: { x: solid.size.x*t.scale.x, y: solid.size.y*t.scale.y, z: solid.size.z*t.scale.z }, rotation: {
    x:a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y, y:a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,
    z:a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w, w:a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z,
  } }
}
export function collisionSolid(object: WorldObject, collision: CollisionGeometry): StageSolid {
  const solid = collision.followsVisual && object.visual && 'solid' in object.visual ? object.visual.solid : collision.solid
  return transformedSolid(encodeSolid(transformedSolid(solid, collision.transform, object.pivot)), object.transform, object.pivot)
}
export function documentSolids(document: WorldDocument): StageSolid[] {
  return document.objects.flatMap(object => object.collisions.map(collision => ({ object,collision })))
    .sort((a,b) => (a.collision.order ?? Number.MAX_SAFE_INTEGER)-(b.collision.order ?? Number.MAX_SAFE_INTEGER))
    .map(({object,collision}) => collisionSolid(object,collision))
}
export function documentTraversal(document: WorldDocument) {
  return {
    rails: document.objects.flatMap(o => o.rail ? [railLine({ ...o.rail, id: o.id, path: o.rail.path.map(p => transformPoint(p, o.transform, o.pivot)) })] : []),
    gadgets: document.objects.flatMap(o => {
      if (!o.gadget) return []
      const gadget = clone(o.gadget)
      gadget.id = o.id
      gadget.radius *= Math.max(o.transform.scale.x,o.transform.scale.z)
      const point = (p: Vec3) => transformPoint(p, o.transform, o.pivot)
      if (gadget.kind === 'stream') { gadget.from = point(gadget.from); gadget.to = point(gadget.to) }
      else {
        gadget.position = point(gadget.position)
        if (gadget.kind === 'cannon') gadget.target = point(gadget.target)
        const turn = (v: Vec3, scale = false) => {
          const p = transformPoint(v, { ...o.transform, scale:scale ? o.transform.scale : {x:1,y:1,z:1}, position: { x: 0, y: 0, z: 0 } }, { x: 0, y: 0, z: 0 })
          return p
        }
        if (gadget.kind === 'boost') gadget.direction = turn(gadget.direction)
        if (gadget.kind === 'launch') gadget.velocity = turn(gadget.velocity,true)
        if (gadget.kind === 'ring') gadget.axis = turn(gadget.axis)
      }
      return [gadget]
    }),
  }
}
export function mapWithDocument(map: ArenaMap, document: WorldDocument, fallDeath: number): ArenaMap {
  const solids = documentSolids(document)
  return { ...map, solids, createStage: stageTemplate(solids, { fallDeath }), traversal: documentTraversal(document) }
}

/** Capture once; saved IDs and geometry are never reconstructed from procedural array positions. */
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
      visual: build.dressed.has(solid) ? undefined : { solid: data, style: 'heights' in solid ? 'ground' : build.groundCover.has(solid) ? 'cover' : 'plain', smooth: build.smooth.has(solid) },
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
  return { version:1, mapId:'paradiso', objects, landscape: {
    surface:encodeSolid(build.surface), rimBand:clone(build.rimBand) as Vec3[][],
    outline:clone(islandRim) as {x:number;z:number}[], canal:ravine.filter(({z})=>z>=-45 && z<=52).map(({x,z})=>({x,y:0,z})), water:clone(build.water), cascade:clone(build.cascade),
  } }
}

export { parseDocument } from './world-document-validation'

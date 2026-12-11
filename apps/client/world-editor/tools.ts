import { BoxGeometry, CylinderGeometry, SphereGeometry, Vector3, type BufferGeometry } from 'three'
import { railPath } from '../../../packages/content/traversal/network'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { clone, identity, type HullData, type SolidData, type WorldObject, type WorldDocument } from '../../../packages/content/maps/world-document'
import { lipDrop, paradisoUnderside } from '../../../packages/content/maps/paradiso/island'
import { sampleHeightfield } from '../../../packages/shared/physics/heightfield'
import type { StageHeightfield, StageTone } from '../../../packages/shared/physics/stage'
import type { Vec3 } from '../../../packages/shared/movement/math'

export function meshSolid(geometry:BufferGeometry, tone:StageTone = 'wall'):SolidData {
  const p = geometry.getAttribute('position')
  const vertices = Array.from({length:p.count},(_,i) => ({ x:p.getX(i),y:p.getY(i),z:p.getZ(i) }))
  const faces = geometry.index ? Array.from(geometry.index.array) : Array.from({length:p.count},(_,i) => i)
  geometry.dispose()
  return { vertices,faces,tone }
}
export const primitiveNames = ['Box','Ramp','Cylinder','Sphere','Road','Halfpipe','Quarterpipe','Rail'] as const
export function createObject(asset:string, position:Vec3, region:string): WorldObject {
  const id = `object/${crypto.randomUUID()}`
  const pivot = { x:0,y:0,z:0 }
  const base:WorldObject = { id,name:asset,region,pivot,transform:identity(position),collisions:[] }
  if (asset === 'Rail') return { ...base, rail:{ id,kind:'urban',path:[{x:0,y:0,z:-8},{x:0,y:0,z:0},{x:3,y:2,z:8}] } }
  let solid:SolidData
  switch(asset) {
    case 'Box': solid = { center:pivot,size:{x:6,y:3,z:6},tone:'wall' }; break
    case 'Ramp': solid = meshSolid(new ConvexGeometry([
      new Vector3(-3,0,-6),new Vector3(3,0,-6),new Vector3(-3,0,6),new Vector3(3,0,6),new Vector3(-3,4,6),new Vector3(3,4,6),
    ]),'ramp'); break
    case 'Cylinder': solid = meshSolid(new CylinderGeometry(3,3,6,24)); break
    case 'Sphere': solid = meshSolid(new SphereGeometry(3,24,16)); break
    case 'Road': case 'Halfpipe': case 'Quarterpipe':
      solid = { path:[{x:0,y:0,z:-10},{x:0,y:0,z:0},{x:0,y:0,z:10}],width:10,profile:asset === 'Road' ? 'road' : asset === 'Halfpipe' ? 'halfpipe' : 'quarterpipe',curl:asset === 'Road' ? .1 : 5,thickness:.6,tone:'deck' }; break
    default: return { ...base, visual:{ model:{ model:asset,at:pivot,yaw:0,size:{y:6} } } }
  }
  return { ...base,visual:{ solid,style:'standard',smooth:asset === 'Sphere' || asset === 'Cylinder' },
    collisions:[{id:`${id}/collision`,solid:clone(solid),transform:identity(pivot),followsVisual:true}] }
}
export function objectPath(object:WorldObject):Vec3[] | undefined {
  if (object.rail) return object.rail.path as Vec3[]
  if (object.visual && 'solid' in object.visual && 'path' in object.visual.solid) return object.visual.solid.path as Vec3[]
  return undefined
}
export function setObjectPath(object:WorldObject, path:Vec3[]) {
  if (object.rail) object.rail.path = path
  if (object.visual && 'solid' in object.visual && 'path' in object.visual.solid) {
    const solid=object.visual.solid
    if(solid.bank && solid.bank.length!==path.length) {
      const bank=solid.bank
      solid.bank=path.map((_,i)=>{
        const t=i*(bank.length-1)/Math.max(1,path.length-1),a=Math.floor(t),b=Math.min(bank.length-1,a+1)
        return bank[a]+(bank[b]-bank[a])*(t-a)
      })
    }
    solid.path = path
    // Geometry sharing is explicit. Independent collision shapes keep their own vertices.
    for (const c of object.collisions) if (c.followsVisual) c.solid = clone(object.visual.solid)
  }
}
export function smoothPath(path:Vec3[], loop=false) {
  let result = path.length <= 32 ? railPath(path,{spacing:1,loop}) : clone(path)
  for (let pass=0;pass<4;pass++) result = result.map((p,i) => {
    if (!loop && (!i || i === result.length-1)) return p
    const a = result[(i-1+result.length)%result.length], b = result[(i+1)%result.length]
    return {x:(a.x+2*p.x+b.x)/4,y:(a.y+2*p.y+b.y)/4,z:(a.z+2*p.z+b.z)/4}
  })
  return result
}
export function bevelBox(solid:SolidData, radius:number):SolidData | undefined {
  if (!('size' in solid) || 'heights' in solid || 'edgeRise' in solid) return undefined
  // Convex bevel, identical visual and Rapier hull. The original box rotation is baked into its points.
  const points:Vector3[] = []
  const half = [solid.size.x/2,solid.size.y/2,solid.size.z/2]
  const r = Math.min(radius,...half.map(v => v*.8))
  for (const sx of [-1,1]) for (const sy of [-1,1]) for (const sz of [-1,1]) {
    for (let axis=0;axis<3;axis++) {
      const p = half.map((v,i) => [sx,sy,sz][i]*(v-(i === axis ? 0 : r)))
      const v = new Vector3(p[0],p[1],p[2])
      if (solid.rotation) v.applyQuaternion(solid.rotation)
      points.push(v.add(new Vector3(solid.center.x,solid.center.y,solid.center.z)))
    }
  }
  return meshSolid(new ConvexGeometry(points),solid.tone)
}
type Grid = { center:Vec3; size:{x:number;z:number}; rows:number; cols:number; heights:number[] }
const settled = (o:WorldObject) => o.transform.position.x === o.pivot.x && o.transform.position.y === o.pivot.y && o.transform.position.z === o.pivot.z
  && !o.transform.rotation.x && !o.transform.rotation.y && !o.transform.rotation.z && o.transform.scale.x === 1 && o.transform.scale.y === 1 && o.transform.scale.z === 1
const sample = (grid:Grid, x:number, z:number) => sampleHeightfield(grid as unknown as StageHeightfield, x, z)
/** Ground the brush can paint: the heightfield itself, and sheets draped on it over what is cut beneath. */
export const isPaintable = (o:WorldObject) => !!o.visual && 'solid' in o.visual && ('heights' in o.visual.solid || ('vertices' in o.visual.solid && !!o.visual.solid.drape))
/**
 * One brush step on the top surface, then everything resting on it follows: open heightfield ground, draped ground
 * sheets, roads, the rim's lip and the cliffs under it. Ground cut away beneath a sheet (a tunnel or cavern floor)
 * stays where it is. A sheet keeps a little thickness over its ceiling. Returns the objects it changed.
 */
export function brushTerrain(document:WorldDocument, at:Vec3, radius:number, strength:number, mode:string, flatten:number):string[] {
  if (!('heights' in document.landscape.surface)) return []
  const surface = document.landscape.surface as Grid
  const { rows, cols } = surface
  const index = (row:number, col:number) => row+col*(rows+1)
  const sameGrid = (g:Grid) => g.rows === rows && g.cols === cols && g.center.x === surface.center.x && g.center.z === surface.center.z
  const grounds = document.objects.filter(o => settled(o) && o.visual && 'solid' in o.visual && o.visual.style === 'ground'
    && 'heights' in o.visual.solid && sameGrid(o.visual.solid as Grid))
  const sheets = document.objects.filter(o => settled(o) && isPaintable(o) && o.visual && 'solid' in o.visual && 'vertices' in o.visual.solid)
  const source = surface.heights.slice()
  const open = (i:number) => grounds.some(o => Math.abs((o.visual as {solid:Grid}).solid.heights[i]-source[i]) < .05)
  // Each draped vertex, and how low it may go: its ceiling, the sheet's vertex under it, plus a little.
  const draped = new Map<number,{solid:HullData;k:number;floor:number}[]>()
  for (const o of sheets) {
    const solid = (o.visual as {solid:HullData}).solid
    const under = new Map<string,number>()
    solid.vertices.forEach((p,k) => { if (solid.drape![k] < 0) under.set(`${p.x},${p.z}`,Math.min(under.get(`${p.x},${p.z}`) ?? Infinity,p.y)) })
    solid.drape!.forEach((i,k) => {
      if (i < 0) return
      const p = solid.vertices[k]
      draped.set(i,[...draped.get(i) ?? [],{solid,k,floor:(under.get(`${p.x},${p.z}`) ?? -Infinity)+.6}])
    })
  }
  const delta = new Map<number,number>()
  const cell = surface.size.x/cols, reach = Math.ceil(radius/cell)+1
  const c0 = Math.round((at.x-surface.center.x)/surface.size.x*cols+cols/2), r0 = Math.round((at.z-surface.center.z)/surface.size.z*rows+rows/2)
  for (let col=Math.max(0,c0-reach);col<=Math.min(cols,c0+reach);col++) for(let row=Math.max(0,r0-reach);row<=Math.min(rows,r0+reach);row++) {
    const x = surface.center.x+(col/cols-.5)*surface.size.x
    const z = surface.center.z+(row/rows-.5)*surface.size.z
    const distance = Math.hypot(x-at.x,z-at.z)
    if (distance >= radius) continue
    const i = index(row,col), w = (1-distance/radius)**2
    if (!draped.has(i) && !open(i)) continue
    let height:number
    if (mode === 'flatten') height = source[i]+(flatten-surface.center.y-source[i])*Math.min(1,strength*w)
    else if (mode === 'smooth') {
      let sum=0,count=0
      for(let dc=-1;dc<=1;dc++) for(let dr=-1;dr<=1;dr++) {
        const c=col+dc,r=row+dr
        if(c>=0 && c<=cols && r>=0 && r<=rows) {sum+=source[index(r,c)];count++}
      }
      height=source[i]+(sum/count-source[i])*Math.min(1,strength*w)
    } else height=source[i]+strength*w*(mode === 'lower' ? -1 : 1)
    for (const { solid,k,floor } of draped.get(i) ?? []) height = Math.max(height,floor+(source[i]-solid.vertices[k].y))
    height = Math.fround(height)
    if (height !== source[i]) delta.set(i,height-source[i])
  }
  if (!delta.size) return []
  const changed = new Set<string>()
  for (const [i,d] of delta) surface.heights[i] = Math.fround(source[i]+d)
  for (const o of grounds) {
    const field = (o.visual as {solid:Grid}).solid
    const fields = [field,...o.collisions.filter(c => c.solid !== field && 'heights' in c.solid && sameGrid(c.solid as Grid)).map(c => c.solid as Grid)]
    for (const [i,d] of delta) if (Math.abs(field.heights[i]-source[i]) < .05) for (const f of fields) f.heights[i] = Math.fround(f.heights[i]+d)
    changed.add(o.id)
  }
  for (const o of sheets) {
    const solid = (o.visual as {solid:HullData}).solid
    let moved = false
    solid.drape!.forEach((i,k) => { const d = delta.get(i); if (d !== undefined) { solid.vertices[k].y += d; moved = true } })
    if (!moved) continue
    for (const c of o.collisions) if (c.followsVisual) c.solid = clone(solid)
    changed.add(o.id)
  }
  // Roads keep their height over the ground.
  const lift = (x:number, z:number) => (sample(surface,x,z) ?? 0)-(sample({...surface,heights:source},x,z) ?? 0)
  for (const o of document.objects) {
    if (o.region !== 'roads' || !settled(o) || !o.visual || !('solid' in o.visual) || !('path' in o.visual.solid)) continue
    const path = o.visual.solid.path as Vec3[]
    if (!path.some(p => Math.hypot(p.x-at.x,p.z-at.z) < radius+cell)) continue
    setObjectPath(o,path.map(p => ({ ...p,y:p.y+lift(p.x,p.z) })))
    changed.add(o.id)
  }
  // The rim's lip follows the ground inside it, and the cliff tops stay tucked under its outer edge.
  const band = document.landscape.rimBand
  const cliffs = document.objects.find(o => o.id === 'island/cliffs' && settled(o))
  const tucked = cliffs?.collisions.length === band.length
  band.forEach((points,row) => {
    if (!points.some(p => Math.hypot(p.x-at.x,p.z-at.z) < radius+cell*2)) return
    const middle = Math.floor(points.length/2), base = points[middle], edge = points[points.length-1]
    const span = Math.hypot(edge.x-base.x,edge.z-base.z) || 1
    const ox = (edge.x-base.x)/span, oz = (edge.z-base.z)/span
    const rim = sample(surface,base.x-ox*.4,base.z-oz*.4)
    const before = edge.y
    points.forEach((p,k) => {
      const across = Math.hypot(p.x-base.x,p.z-base.z)
      const y = k <= middle ? sample(surface,p.x,p.z) : rim === undefined ? undefined : rim-lipDrop(across)
      if (y !== undefined) p.y = y
    })
    const d = edge.y-before
    if (!tucked || !d) return
    // Piece `row` starts at this row and the one before ends at it: move the corners standing at this row's edge.
    const pieces = [cliffs!.collisions[row],cliffs!.collisions[(row-1+band.length)%band.length]]
    const tops = new Set<string>()
    for (const piece of pieces) {
      const solid = piece.solid as HullData
      // Tops: every corner above the island's underside, where the pieces' feet stand.
      for (const v of solid.vertices) if (v.y > paradisoUnderside+.5 && Math.hypot(v.x-edge.x,v.z-edge.z) < 2) { tops.add(`${v.x},${v.y},${v.z}`);v.y += d }
    }
    const visual = cliffs!.visual && 'solid' in cliffs!.visual ? cliffs!.visual.solid as HullData : undefined
    for (const v of visual?.vertices ?? []) if (tops.has(`${v.x},${v.y},${v.z}`)) v.y += d
    changed.add(cliffs!.id)
  })
  return [...changed]
}
export function boxGeometry() { return meshSolid(new BoxGeometry(6,3,6)) }

/** Weld coincident corners, then relax the actual surface rather than only changing shading normals. */
export function smoothMesh(solid:SolidData):SolidData | undefined {
  if(!('vertices' in solid))return undefined
  const points:Vec3[]=[],indices=new Map<string,number>(),corners:number[]=[]
  for(const p of solid.vertices) {
    const key=`${p.x.toFixed(5)},${p.y.toFixed(5)},${p.z.toFixed(5)}`
    let index=indices.get(key)
    if(index===undefined){index=points.length;indices.set(key,index);points.push({...p})}
    corners.push(index)
  }
  const neighbors=points.map(()=>new Set<number>())
  for(let i=0;i<solid.faces.length;i+=3){
    const face=solid.faces.slice(i,i+3).map(i=>corners[i])
    for(const a of face)for(const b of face)if(a!==b)neighbors[a].add(b)
  }
  let result=points
  for(let pass=0;pass<3;pass++)result=result.map((p,i)=>{
    if(!neighbors[i].size)return p
    const average={x:0,y:0,z:0}
    for(const j of neighbors[i])for(const axis of ['x','y','z'] as const)average[axis]+=result[j][axis]/neighbors[i].size
    return {x:p.x*.8+average.x*.2,y:p.y*.8+average.y*.2,z:p.z*.8+average.z*.2}
  })
  return {...solid,vertices:corners.map(i=>result[i])}
}

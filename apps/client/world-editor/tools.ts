import { BoxGeometry, CylinderGeometry, SphereGeometry, Vector3, type BufferGeometry } from 'three'
import { railPath } from '../../../packages/content/traversal/network'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { clone, identity, type SolidData, type WorldObject, type WorldDocument } from '../../../packages/content/maps/world-document'
import type { StageTone } from '../../../packages/shared/physics/stage'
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
export function brushTerrain(document:WorldDocument, object:WorldObject, at:Vec3, radius:number, strength:number, mode:string, flatten:number) {
  if (!object.visual || !('solid' in object.visual) || !('heights' in object.visual.solid)) return
  const field = object.visual.solid
  const source = field.heights.slice()
  const delta = new Map<number,number>()
  for (let col=0;col<=field.cols;col++) for(let row=0;row<=field.rows;row++) {
    const x = field.center.x+(col/field.cols-.5)*field.size.x
    const z = field.center.z+(row/field.rows-.5)*field.size.z
    const distance = Math.hypot(x-at.x,z-at.z)
    if (distance >= radius) continue
    const i = row+col*(field.rows+1), w = (1-distance/radius)**2
    let height:number
    if (mode === 'flatten') height = source[i]+(flatten-field.center.y-source[i])*Math.min(1,strength*w)
    else if (mode === 'smooth') {
      let sum=0,count=0
      for(let dc=-1;dc<=1;dc++) for(let dr=-1;dr<=1;dr++) {
        const c=col+dc,r=row+dr
        if(c>=0 && c<=field.cols && r>=0 && r<=field.rows) {sum+=source[r+c*(field.rows+1)];count++}
      }
      height=source[i]+(sum/count-source[i])*Math.min(1,strength*w)
    } else height=source[i]+strength*w*(mode === 'lower' ? -1 : 1)
    field.heights[i] = Math.fround(height); delta.set(i,field.heights[i]-source[i])
  }
  for (const c of object.collisions) if ('heights' in c.solid && c.solid.rows === field.rows && c.solid.cols === field.cols)
    for(const [i,d] of delta) c.solid.heights[i]=Math.fround(c.solid.heights[i]+d)
  const surface=document.landscape.surface
  if ('heights' in surface && surface.rows === field.rows && surface.cols === field.cols)
    for(const [i,d] of delta) surface.heights[i]=Math.fround(surface.heights[i]+d)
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

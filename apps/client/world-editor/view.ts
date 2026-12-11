import {
  Box3, Box3Helper, BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, PerspectiveCamera, Quaternion, SphereGeometry, Vector3, type Object3D,
} from 'three'
import { EnvironmentKit } from '../environment/kit'
import type { EnvironmentMaterials } from '../environment/materials'
import { staticShadowLayer } from '../environment/materials'
import { drawWorldObject } from '../environment/paradiso'
import { addSceneryMotion } from '../environment/scenery-view'
import { addTraversal, addTraversalStreams } from '../environment/traversal-view'
import { collisionSolid, documentTraversal, identity, type WorldDocument, type WorldObject } from '../../../packages/content/maps/world-document'
import type { StageSolid } from '../../../packages/shared/physics/stage'
import { heightfieldMesh } from '../../../packages/shared/physics/heightfield'
import { roadMesh, sweepMesh } from '../../../packages/shared/physics/road'
import { objectPath } from './tools'

const collisionMaterial = new MeshBasicMaterial({color:0x44e5d0,wireframe:true,transparent:true,opacity:.42,depthWrite:false})
const pointGeometry = new SphereGeometry(.32,8,6)
const pointMaterial = new MeshBasicMaterial({color:0xffce69,depthTest:false})
export function solidGeometry(solid:StageSolid) {
  if (!('vertices' in solid) && !('path' in solid) && !('heights' in solid) && !('edgeRise' in solid)) {
    const geometry = new BoxGeometry(solid.size.x,solid.size.y,solid.size.z)
    if (solid.rotation) geometry.applyQuaternion(new Quaternion(solid.rotation.x,solid.rotation.y,solid.rotation.z,solid.rotation.w))
    return geometry.translate(solid.center.x,solid.center.y,solid.center.z)
  }
  const mesh = 'heights' in solid ? heightfieldMesh(solid) : 'path' in solid ? sweepMesh(solid) : 'vertices' in solid ? solid : roadMesh(solid)
  const faces = 'faces' in mesh ? mesh.faces : [...mesh.asphalt,...mesh.stripes,...mesh.shoulders,...mesh.shell]
  const geometry = new BufferGeometry().setIndex([...faces])
    .setAttribute('position',new Float32BufferAttribute(mesh.vertices.flatMap(p => [p.x,p.y,p.z]),3))
  if ('edgeRise' in solid) {
    if (solid.rotation) geometry.applyQuaternion(new Quaternion(solid.rotation.x,solid.rotation.y,solid.rotation.z,solid.rotation.w))
    geometry.translate(solid.center.x,solid.center.y,solid.center.z)
  }
  geometry.computeVertexNormals()
  return geometry
}
export class EditorView {
  readonly root = new Group()
  readonly groups = new Map<string,Group>()
  readonly handles = new Group()
  readonly outline = new Box3Helper(new Box3(),0xffcc75)
  readonly camera = new PerspectiveCamera(65,1,.1,1400)
  collisions = false
  onlyCollisions = false
  region = ''
  isolate = false
  selected = ''
  selectedCollision = ''
  points = false
  constructor(private document:WorldDocument, private materials:EnvironmentMaterials, private drawObject:typeof drawWorldObject) {
    this.outline.visible = false
    for (const material of Array.isArray(this.outline.material) ? this.outline.material : [this.outline.material]) material.depthTest = false
    this.root.add(this.handles,this.outline)
  }
  update(ids?:string[]) {
    const objects=new Map(this.document.objects.map(o => [o.id,o]))
    const changed=ids ?? [...new Set([...this.groups.keys(),...objects.keys()])]
    for(const id of changed) {
      const old=this.groups.get(id)
      if(old) { this.dispose(old);this.groups.delete(id) }
      const object=objects.get(id)
      if (!object) continue
      const group = new Group()
      group.userData.objectId=id
      const content = new Group()
      content.position.set(-object.pivot.x,-object.pivot.y,-object.pivot.z)
      const visual = new Group()
      visual.name='Visual'
      visual.visible=!this.onlyCollisions
      const kit = new EnvironmentKit(visual,this.materials)
      const base={...object,transform:identity(object.pivot)}
      const moving=this.drawObject(kit,base,this.document)
      const network=documentTraversal({...this.document,objects:[base]})
      addTraversal(kit,network)
      kit.build({bakeShadow:false,drawInk:false})
      addSceneryMotion(visual,this.materials,moving)
      addTraversalStreams(visual,this.materials,network)
      visual.traverse(child => { if(child instanceof Mesh) child.layers.enable(staticShadowLayer) })
      content.add(visual)
      const collisionRoot=new Group()
      collisionRoot.name='Collision'
      collisionRoot.visible=this.collisions || this.onlyCollisions
      for(const c of object.collisions) {
        const mesh=new Mesh(solidGeometry(collisionSolid(base,c)),collisionMaterial)
        mesh.userData.collisionId=c.id
        mesh.renderOrder=8
        collisionRoot.add(mesh)
      }
      content.add(collisionRoot)
      // Collision-only authored objects still have a small selectable marker with overlays off.
      if(!object.visual && !object.rail && !object.gadget) {
        const marker=new Mesh(new SphereGeometry(.45,8,6),new MeshBasicMaterial({color:0x44bbaa,transparent:true,opacity:.6,side:DoubleSide}))
        marker.position.set(object.pivot.x,object.pivot.y,object.pivot.z)
        marker.name='Marker'; content.add(marker)
      }
      group.add(content);this.root.add(group);this.groups.set(id,group)
      this.pose(object)
    }
    this.visibility();this.selection()
  }
  pose(object:WorldObject) {
    const group=this.groups.get(object.id)
    if(!group) return
    const t=object.transform
    group.position.copy(t.position);group.rotation.set(t.rotation.x,t.rotation.y,t.rotation.z);group.scale.copy(t.scale)
    group.updateMatrixWorld(true)
  }
  visibility() {
    for(const object of this.document.objects) {
      const group=this.groups.get(object.id)
      if (!group) continue
      group.visible=!object.hidden && (!this.region || object.region === this.region) && (!this.isolate || object.id === this.selected)
      group.getObjectByName('Visual')!.visible=!this.onlyCollisions
      group.getObjectByName('Collision')!.visible=this.collisions || this.onlyCollisions
      const marker=group.getObjectByName('Marker');if(marker)marker.visible=!this.onlyCollisions
    }
  }
  selection() {
    const group=this.groups.get(this.selected)
    this.outline.visible=!!group?.visible
    if(group) this.outline.box.setFromObject(group)
    this.handles.clear()
    const object=this.document.objects.find(o => o.id === this.selected)
    const path=object && objectPath(object)
    if(!object || !path || !this.points || !group?.visible) return
    for(let i=0;i<path.length;i++) {
      const handle=new Mesh(pointGeometry,pointMaterial)
      const p=new Vector3(path[i].x-object.pivot.x,path[i].y-object.pivot.y,path[i].z-object.pivot.z)
      group.localToWorld(p)
      handle.position.copy(p);handle.renderOrder=20
      handle.userData.pointIndex=i
      this.handles.add(handle)
    }
  }
  focus(id:string) {
    const group=this.groups.get(id)
    if(!group) return
    const box=new Box3().setFromObject(group), center=box.getCenter(new Vector3())
    const distance=Math.max(8,Math.min(200,box.getSize(new Vector3()).length()*.75))
    this.camera.position.copy(center).add(new Vector3(distance*.55,distance*.6,distance))
    this.camera.lookAt(center)
  }
  private dispose(root:Object3D) {
    root.removeFromParent()
    root.traverse(child => {
      if(child instanceof Mesh) {
        child.geometry.dispose()
        // Most environment materials are shared with the game. Only dispose per-object stream materials.
        if(child.material instanceof MeshBasicMaterial && child.material !== collisionMaterial && child.material !== pointMaterial) child.material.dispose()
      }
    })
  }
}

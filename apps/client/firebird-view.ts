import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh, MeshBasicMaterial, Object3D, type Scene } from 'three'
import type { PilotViewState, PlaceableView } from '../../packages/shared/combat/presentation'
import { length } from '../../packages/shared/movement/math'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { ticks } from '../../packages/shared/combat/rules'

// Folded, serrated vanes with a white spine and a hot vermilion silhouette.
function plume() {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = []
  for (const [y, width, bend] of [[0,.18,0],[.32,1,0],[.62,.54,.12],[.77,.6,.21],[1,0,.66]]) {
    const start = vertices.length / 3
    for (const x of [-1,-.68,-.28,0,.28,.68,1]) {
      vertices.push(width*x+bend, y - (Math.abs(x) > .5 && y === .62 ? .12 : 0), width*(1-Math.abs(x))*.5)
      const tint = y === 1 || Math.abs(x) === 1 ? 0xff1539 : Math.abs(x) > .5 || y > .7 ? 0xff6500 : x ? 0xffda22 : 0xfffee1
      colors.push(...new Color(tint).toArray())
    }
    if (start) for (let i=start; i<start+6; i++) indices.push(i-7,i-6,i,i,i-6,i+1)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices,3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors,3))
  geometry.setIndex(indices)
  return geometry
}

export class FirebirdView {
  private mesh = new InstancedMesh(plume(), new MeshBasicMaterial({ vertexColors:true, side:DoubleSide, toneMapped:false }), 2048)
  private pose = new Object3D()
  private count = 0

  constructor(scene: Scene) {
    this.mesh.frustumCulled = false
    scene.add(this.mesh)
  }

  private feather(x:number,y:number,z:number,yaw:number,angle:number,sweep:number,width:number,size:number) {
    if (this.count >= this.mesh.instanceMatrix.count) return
    this.pose.position.set(x,y,z)
    this.pose.rotation.set(sweep,yaw,angle,'YXZ')
    this.pose.scale.set(width,size,width)
    this.pose.updateMatrix()
    this.mesh.setMatrixAt(this.count++,this.pose.matrix)
  }

  wings(actor: PilotViewState, tick:number, time:number) {
    const {position:p, aim:{yaw}} = actor
    const speed = Math.min(1,length(actor.velocity)/45)
    const age = tick - (actor.drone?.castAt ?? tick-20)
    const spread = Math.min(1,Math.max(.1,age/9)) * (1+.23*Math.exp(-Math.abs(age-10)/5))
      * Math.min(1, Math.max(.08,(ticks(pilotAbilities.firebird.duration)-age)/14))
    const beat = Math.sin(time*6)*.15
    for (const side of [-1,1]) {
      for (let i=0;i<13;i++) {
        const u = i/12
        const span = (.24+1.65*u)*side*spread
        const back = .25+u*.45
        const flicker = Math.sin(time*24+i*2.3)
        const size = (1.95+2.65*u+.2*flicker-(i%2)*.55)*spread
        this.feather(p.x+Math.cos(yaw)*span+Math.sin(yaw)*back,p.y+actor.height*.74+u*.78*spread,
          p.z-Math.sin(yaw)*span+Math.cos(yaw)*back,yaw+side*.18,
          -side*(1.5-u*.69+beat+.045*flicker),.42+speed*.36,.43*spread,size)
      }
      for (let i=0;i<18;i++) {
        const t = (time*1.55+i*.618)%1
        const span = side*(.7+i%6*.83+t)*spread
        const back = .6+t*(1.5+speed*3)
        this.feather(p.x+Math.cos(yaw)*span+Math.sin(yaw)*back,p.y+.5+i%5*.4+t*2,
          p.z-Math.sin(yaw)*span+Math.cos(yaw)*back,yaw,-side*.55,1,.065*(1-t),.48*(1-t))
      }
    }
  }

  trail(mark:PlaceableView,tick:number,time:number) {
    const fade = Math.min(1,(mark.until-tick)/35)
    const p = mark.point
    for (let i=0;i<6;i++) {
      const a = mark.thrownAt+i*2.4
      const wave = Math.sin(time*16+a)
      this.feather(p.x+Math.cos(a)*.65,p.y-.8,p.z+Math.sin(a)*.65,a,wave*.36,.2,
        .46*fade,(1.55+.68*wave)*fade)
    }
  }

  finish() {
    this.mesh.count = this.count
    this.mesh.instanceMatrix.clearUpdateRanges()
    this.mesh.instanceMatrix.addUpdateRange(0,this.count*16)
    this.mesh.instanceMatrix.needsUpdate = this.count > 0
    this.count = 0
  }
}

import { Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector3, type Scene } from 'three'
import { pilotPatches } from '../../packages/content/patches/pilot'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'

// Local +Y follows the flight. Cant the cutting plane to keep a silhouette from behind.
export const cutterShape = new PlaneGeometry(3.8, 2.4).rotateX(.83).rotateY(.55)
export const cutterMaterial = new ShaderMaterial({
  side: DoubleSide, transparent: true, depthWrite: false,
  vertexShader: `
    varying vec2 v;
    void main(){ v=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }
  `,
  fragmentShader: `
    varying vec2 v;
    void main(){
      float arc=.77-1.48*v.x*v.x-v.y;
      float width=1.-v.x*v.x;
      float d=arc/max(.001,width);
      if(d<-.065 || d>1.55) discard;
      vec3 c=mix(vec3(1.,.04,.35),vec3(.23,.01,.55),smoothstep(.15,1.3,d));
      if(d<.17 || abs(d-.48)<.025) c=vec3(1.,.96,.86);
      if(d<0.) c=vec3(.09,.01,.16);
      gl_FragColor=vec4(c,1.-smoothstep(.3,1.55,d));
      #include <colorspace_fragment>
    }
  `,
})

type Cue = Extract<CombatEvent, { type: 'milestone' }>
const plane = new PlaneGeometry(2, 2)
const axis = new Vector3(0, 0, 1)
const size = { lift: 2, thrust: 6, weight: 5, stride: 1.4, turn: 2.5 }

function pulse() {
  const material = new ShaderMaterial({
    uniforms: { tint: { value: new Color() }, age: { value: 0 }, crater: { value: false } },
    side: DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    vertexShader: cutterMaterial.vertexShader,
    fragmentShader: `
      varying vec2 v;
      uniform float age;
      uniform vec3 tint;
      uniform bool crater;
      void main(){
        float a=atan(v.y,v.x);
        float r=length(v);
        float teeth=pow(abs(sin(a*13.+sin(7.*a))),8.);
        float edge=r+.075*teeth;
        float ring=1.-smoothstep(.01,.075,abs(edge-.85));
        float inner=1.-smoothstep(.0,.022,abs(r-.6-.18*age));
        float rays=teeth*smoothstep(.33,.8,r)*(1.-smoothstep(.8,.95,r));
        float light=max(ring,max(inner,rays));
        vec3 color=mix(tint,vec3(1.),step(.78,ring));
        float opacity=light*(1.-age);
        if(crater){
          float pit=1.-smoothstep(.44,.68,edge);
          float crack=step(.93,cos(11.*a+sin(29.*r)*.32+sin(a*5.)))*step(edge,.91);
          color=mix(vec3(.045,.018,.07),color,light*(1.-smoothstep(.0,.35,age)));
          opacity=max(opacity,max(.76*pit,crack)*(1.-smoothstep(.55,1.,age)));
        }
        gl_FragColor=vec4(color,opacity);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(plane, material)
  return { mesh, age: 0, duration: 0, radius: 0 }
}

export class MilestoneView {
  private pool: ReturnType<typeof pulse>[] = []
  constructor(private scene: Scene) {}

  emit(event: Cue) {
    let item = this.pool.find(p => !p.mesh.visible)
    if (!item) {
      item = pulse()
      this.pool.push(item)
      this.scene.add(item.mesh)
    }
    const { kind, direction, point } = event
    const { mesh } = item
    item.age = 0
    item.radius = size[kind]
    item.duration = kind === 'weight' ? 2.4 : .38
    mesh.visible = true
    mesh.position.copy(point)
    if (kind === 'stride' || kind === 'thrust') mesh.position.y += .85
    if (kind === 'weight' || kind === 'lift') mesh.position.addScaledVector(direction, .065)
    mesh.quaternion.setFromUnitVectors(axis, new Vector3().copy(direction))
    mesh.material.uniforms.tint.value.setHex(pilotPatches[kind].color)
    mesh.material.uniforms.crater.value = kind === 'weight'
  }

  update(dt: number) {
    for (const p of this.pool) {
      if (!p.mesh.visible) continue
      p.age += dt
      p.mesh.visible = p.age < p.duration
      p.mesh.material.uniforms.age.value = p.age / p.duration
      p.mesh.scale.setScalar(p.radius * (1 - .87 * Math.exp(-12 * p.age)))
    }
  }
}

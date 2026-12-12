import {
  AdditiveBlending, Color, FramebufferTexture, InstancedMesh, LinearFilter, Mesh, MeshBasicMaterial,
  Object3D, PlaneGeometry, PointLight, Scene, ShaderMaterial, TetrahedronGeometry, Vector2, Vector4, type Camera,
} from 'three'
import { lifetime } from '../../packages/shared/combat/components'
import { orbitSample, radialForce, type Orbit } from '../../packages/shared/combat/spatial'
import type { CombatWorld } from '../../packages/shared/combat/world'
import { TICK } from '../../packages/shared/movement/tuning'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { Sparkles } from './sparkles'

// The lens samples the already shaded arena. Keep the eclipse and the release visible even facing away.
const fragmentShader = /* glsl */ `
  uniform sampler2D sky;
  uniform vec2 size, center;
  uniform float age, radius, releaseAge, charge;
  float band(float x, float w) { return exp(-abs(x) / w); }
  void main() {
    vec2 uv = gl_FragCoord.xy / size;
    vec2 p = (uv - center) * vec2(size.x/size.y, 1.);
    float dist = length(p);
    float t = max(0.,releaseAge);
    float alive = 1. - step(0.,releaseAge);
    float wave = band(dist - t * (2.4 - t), .024 + t*.05) * (1.-smoothstep(.0,.85,t)) * (1.-alive);
    float fade = 1. - smoothstep(0.,.85,t);
    vec2 q = p / max(radius,.0001);
    float r = length(q);
    float lens = alive * (1.-smoothstep(1.,4.6,r));
    vec2 bend = (p * (.64*lens/(.42+r*r) - .09*wave) + vec2(-p.y,p.x)*.075*lens) * vec2(size.y/size.x,1.);
    vec3 col = texture2D(sky, uv - bend).rgb;
    col.r = texture2D(sky, uv - bend*1.09).r;
    col.b = texture2D(sky, uv - bend*.90).b;
    float edge = smoothstep(.18,.7,length(uv-.5));
    col *= mix(vec3(1.), vec3(.47,.38,.75), fade*(.24+.58*edge+.15*charge));
    col += vec3(.29,.08,.52)*edge*fade*(.35+exp(-age*3.));
    if (alive > .5 && r < 6.) {
      float tilt = .28 + .09*sin(age*2.);
      q = mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*q;
      // Tilted ribbons fold behind the horizon and sweep across its near side.
      vec2 disc = vec2(q.x, (q.y - .16*band(r-1.,.65)) * 4.);
      float d = length(disc);
      float a = atan(disc.y,disc.x);
      float streak = sin(39.*d + 4.*a + age*12. + sin(7.*a+age*16.));
      float knots = .5+.5*sin(6.*a + age*9. + d*5.);
      float ring = band(d-1.7,.65) * (.71+.25*streak+.3*knots) + band(d-2.95,.034)*knots;
      vec3 ice = vec3(.24,.94,1.), rose = vec3(1.,.24,.65);
      vec3 hue = mix(ice,rose,smoothstep(-1.4,1.4,q.x));
      col += vec3(.37,.12,.83)*band(r-1.,.8);
      col += hue*ring + hue*band(q.x+.13*sin(q.y*3.+age*5.),.035)*band(q.y,2.3)*.75;
      col = mix(vec3(.013,.004,.048),col,smoothstep(.97,1.,r));
      col += hue*(band(r-1.,.14)+.6*band(r-1.24,.024));
      col += vec3(1.,.96,.75)*band(r-1.03,.047)*1.8;
      col += (hue+.42)*ring*(1.-smoothstep(-.23,.0,q.y));
      col += vec3(1.,.78,.55)*band(q.y,.017)*band(q.x,1.9);
    }
    col += wave*vec3(.47,.94,1.) + (1.-alive)*exp(-t*10.)*vec3(.82,.65,1.);
    gl_FragColor = vec4(col,1.);
  }
`

class Lens {
  readonly uniforms = {
    sky: { value: new FramebufferTexture(1, 1) }, size: { value: new Vector2() }, center: { value: new Vector2() },
    age: { value: 0 }, radius: { value: 0 }, releaseAge: { value: -1 }, charge: { value: 0 },
  }
  readonly screen = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    uniforms: this.uniforms, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy,0.,1.); }', fragmentShader,
  }))
  readonly shards = new InstancedMesh(new TetrahedronGeometry(1),
    new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }), 320)
  readonly light = new PointLight(0x985aff, 0, 46)
  private readonly shard = new Object3D()
  private readonly clip = new Vector4()
  released = false

  constructor(readonly orbit: Orbit, readonly until: number, scene: Scene) {
    this.screen.frustumCulled = this.shards.frustumCulled = false
    this.screen.renderOrder = 90
    this.screen.onBeforeRender = renderer => {
      const { sky, size } = this.uniforms
      renderer.getDrawingBufferSize(size.value)
      const { x, y } = size.value
      if (sky.value.image.width !== x || sky.value.image.height !== y) {
        sky.value.dispose()
        sky.value = new FramebufferTexture(x, y)
        sky.value.magFilter = sky.value.minFilter = LinearFilter
      }
      renderer.copyFramebufferToTexture(sky.value)
    }
    const colors = [0xff76bb, 0xffdd76, 0x7affff, 0xffffff, 0x926aff].map(c => new Color(c))
    for (let i = 0; i < this.shards.count; i++) this.shards.setColorAt(i, colors[i % colors.length])
    scene.add(this.screen, this.light, this.shards)
  }

  draw(tick: number, elapsed: number, camera: Camera) {
    camera.updateMatrixWorld()
    const { orbit, uniforms: u, clip, shard } = this
    const { position, radius } = orbitSample(orbit, tick)
    const age = u.age.value += elapsed
    const charge = u.charge.value = radius / orbit.radius
    const remaining = (this.until - 1 - tick) * TICK
    if (this.released) u.releaseAge.value += elapsed
    const eruption = Math.max(0, u.releaseAge.value)
    const squeeze = Math.max(.08, Math.min(1, remaining / .38))
    this.shards.position.copy(position)
    this.light.position.copy(position)
    this.light.intensity = this.released ? 2400 * Math.exp(-eruption * 7) : 90 + 430 * charge
    this.light.color.set(this.released ? 0xffc6fa : 0x995aff)
    clip.set(position.x, position.y, position.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
    if (clip.w > 0) u.center.value.set(.5 + .5 * clip.x / clip.w, .5 + .5 * clip.y / clip.w)
    else u.center.value.set(-10, -10)
    u.radius.value = Math.min(.2, (.6 + 3.2 * charge) * camera.projectionMatrix.elements[5] / (2 * Math.max(.1, clip.w))) * squeeze
    for (let i = 0; i < this.shards.count; i++) {
      const phase = (i * .618034 + age * (.28 + (i % 9) * .024)) % 1
      const angle = i * 1.731 + age * 1.9 + phase * phase * 6
      const r = (1 - phase * .95) * radius * squeeze + eruption * (42 + i % 47)
      const y = Math.sin(i * 37) * r * (i % 4 ? .14 : .72)
      shard.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r)
      shard.rotation.set(i * .17, -angle + (this.released ? 0 : 1.3), .14 * Math.sin(i))
      const w = (.04 + charge * .09) * Math.sin(phase * Math.PI) * (1 - eruption)
      shard.scale.set(w * (i % 3 ? 12 : 2), w, w)
      shard.updateMatrix()
      this.shards.setMatrixAt(i, shard.matrix)
    }
    this.shards.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.uniforms.sky.value.dispose()
    this.shards.dispose()
    this.light.removeFromParent()
    for (const mesh of [this.shards, this.screen]) {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}

export class SingularityView {
  private readonly lenses = new Map<string, Lens>()
  constructor(private scene: Scene, private sparkles: Sparkles, private sound: (point: Vec3, release: boolean) => void) {}

  update(world: CombatWorld, elapsed: number, camera: Camera) {
    for (const [id, field, life] of world.entities.query(radialForce, lifetime)) {
      if (!field.orbit || this.lenses.has(id)) continue
      this.lenses.set(id, new Lens(field.orbit, life.until, this.scene))
      this.sound(field.orbit.start, false)
    }
    for (const [id, lens] of this.lenses) {
      if (!lens.released && world.tick >= lens.until - 1) {
        lens.released = true
        lens.uniforms.releaseAge.value = 0
        this.sound(lens.orbit.end, true)
        this.sparkles.burst(lens.orbit.end, { count: 800, hue: 'rainbow', radius: 2, speed: [20, 90],
          size: [.4, 1.4], life: [.5, 1.5], gravity: 10, drag: 1 })
      }
      if (lens.uniforms.releaseAge.value > .85 || (!lens.released && !world.entities.has(id))) {
        lens.dispose()
        this.lenses.delete(id)
      } else lens.draw(world.tick, elapsed, camera)
    }
  }

  clear() {
    for (const lens of this.lenses.values()) lens.dispose()
    this.lenses.clear()
  }
}

import {
  AdditiveBlending, BufferAttribute, Color, DynamicDrawUsage, BufferGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, Mesh,
  InstancedMesh, MeshLambertMaterial, NormalBlending, Object3D, PlaneGeometry, CustomBlending, AddEquation, OneFactor, SrcAlphaFactor, RingGeometry, ShaderMaterial, TorusGeometry, Vector2, Vector3, type Camera, type Scene,
} from 'three'
import type RAPIER from '@dimforge/rapier3d-compat'
import type { PrismState, StrikeState } from '../../packages/shared/match/ffa'
import type { TerrainHole } from '../../packages/shared/physics/holes'
import type { ArenaMap } from '../../packages/content/maps'
import { stageSurface, type StageHeightfield } from '../../packages/shared/physics/stage'
import { sampleHeightfield } from '../../packages/shared/physics/heightfield'
import { length, minus, vec, type Vec3 } from '../../packages/shared/movement/math'
import { orbitalBarrage, powers, prismRules } from '../../packages/content/match/prism'
import type { Sparkles } from './sparkles'
import { Glitter, glitzHues } from './glitter'
import { holeGLSL, holeUniforms } from './environment/materials'

const down = vec(0, -1, 0)
const tau = Math.PI * 2

const hueGLSL = /* glsl */ `
  vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`

const additive = (fragment: string, vertex: string, uniforms: Record<string, { value: unknown }>, side = DoubleSide) =>
  new ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false,
    blending: AdditiveBlending, side, toneMapped: false })

/** Painted light: keeps its own color over bright grass and sky instead of washing to white. */
const painted = (fragment: string, vertex: string, uniforms: Record<string, { value: unknown }>) =>
  new ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false,
    blending: NormalBlending, side: DoubleSide, toneMapped: false })

const uvVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

// ---------------------------------------------------------------- The Prism

const prismVertex = /* glsl */ `
  uniform float uTime, uHurt;
  varying vec3 vLocal, vNormal, vView;
  float wave(vec3 p) { return sin(p.x * 3.1 + uTime * 1.7) * sin(p.y * 2.7 - uTime * 1.3) * sin(p.z * 3.3 + uTime * 1.1); }
  void main() {
    vec3 n = normalize(position);
    float morph = wave(n * 1.7 + uTime * .25) * (.1 + uHurt * .1) + sin(uTime * 2.3 + n.y * 4.0) * .035;
    vec3 p = position * (1.0 + morph);
    vLocal = n;
    vNormal = normalize(normalMatrix * normal);
    vec4 view = modelViewMatrix * vec4(p, 1.0);
    vView = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`

const prismFragment = /* glsl */ `
  uniform float uTime, uFlash, uHurt;
  varying vec3 vLocal, vNormal, vView;
  ${hueGLSL}
  void main() {
    vec3 n = normalize(vNormal), v = normalize(vView);
    float facing = max(0.0, dot(n, v));
    float fresnel = pow(1.0 - facing, 2.0);
    float around = atan(vLocal.z, vLocal.x) / 6.2832;
    float speed = 1.0 + uHurt * 2.5;
    float flow = sin(vLocal.y * 5.0 + uTime * 1.4 * speed + sin(around * 12.566 + uTime * speed) * 1.3) * .5 + .5;
    float marble = noise(vLocal.xz * 3.0 + vec2(uTime * .3, -uTime * .2)) + noise(vLocal.yx * 5.0 - uTime * .4) * .5;
    float h = fract(around + vLocal.y * .35 + uTime * .11 * speed + flow * .22 + marble * .18);
    vec3 color = mix(hue(h), vec3(1.0), .3 + flow * .2);
    // A four-point glint at the heart, always turned to the viewer.
    vec3 up = normalize(cross(v, vec3(0.0, 1.0, 0.0)) + 1e-4);
    vec3 side = normalize(cross(v, up));
    vec2 star = vec2(dot(n, up), dot(n, side));
    float glint = exp(-abs(star.x) * 22.0) * exp(-abs(star.y) * 3.5) + exp(-abs(star.y) * 22.0) * exp(-abs(star.x) * 3.5);
    color = color * (.7 + .5 * flow) + vec3(1.0) * (pow(facing, 7.0) * .9 + glint * facing * 1.4)
      + hue(h + .5) * fresnel * 1.6;
    color = mix(color, vec3(1.0), uFlash);
    gl_FragColor = vec4(color, 1.0);
  }
`

const shellFragment = /* glsl */ `
  uniform float uTime, uFlash;
  varying vec3 vLocal, vNormal, vView;
  ${hueGLSL}
  void main() {
    vec3 n = normalize(vNormal), v = normalize(vView);
    float fresnel = pow(1.0 - max(0.0, dot(n, v)), 3.0);
    vec3 color = hue(fract(uTime * .2 + vLocal.y * .5 + atan(vLocal.z, vLocal.x) / 6.2832)) * .7 + .3;
    gl_FragColor = vec4(color * fresnel * (1.2 + uFlash * 2.0), 1.0);
  }
`

const haloFragment = /* glsl */ `
  uniform float uTime, uFlash;
  varying vec2 vUv;
  ${hueGLSL}
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float a = atan(p.y, p.x);
    // The glow must reach zero inside the quad, or its square edge shows against the sky.
    float glow = (exp(-r * r * 9.0) * .9 + exp(-r * 3.0) * .25) * (1.0 - smoothstep(.45, 1.0, r));
    float rays = pow(max(0.0, sin(a * 6.0 + uTime * .7)), 18.0) + pow(max(0.0, sin(a * 9.0 - uTime * 1.1)), 26.0) * .7;
    rays *= exp(-r * 2.4) * (1.0 - smoothstep(.6, 1.0, r));
    vec3 color = mix(hue(fract(uTime * .15 + r * .6)), vec3(1.0), .45);
    gl_FragColor = vec4(color * (glow + rays * .8) * (1.0 + uFlash * 2.5), 1.0);
  }
`

const ringFragment = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  ${hueGLSL}
  void main() {
    float h = fract(vUv.x * 2.0 + uTime * .3);
    float dash = .55 + .45 * sin(vUv.x * 6.2832 * 18.0 - uTime * 6.0);
    gl_FragColor = vec4(mix(hue(h), vec3(1.0), .35) * dash * .9, 1.0);
  }
`

const pillarFragment = /* glsl */ `
  uniform float uTime, uStrength;
  varying vec2 vUv;
  ${hueGLSL}
  void main() {
    float fade = pow(vUv.y, 1.6) * (1.0 - smoothstep(.96, 1.0, vUv.y));
    float shimmer = .6 + .4 * sin(vUv.y * 40.0 - uTime * 5.0 + vUv.x * 12.566);
    vec3 color = mix(hue(fract(uTime * .1 + vUv.y * .7)), vec3(1.0), .5);
    gl_FragColor = vec4(color * fade * shimmer * uStrength, 1.0);
  }
`

class PrismView {
  readonly group = new Group()
  private readonly shapes = {
    sphere: new IcosahedronGeometry(prismRules.radius, 5),
    torus: new TorusGeometry(prismRules.radius * .78, prismRules.radius * .32, 32, 96),
  }
  private readonly body: Mesh
  private readonly shell: Mesh
  private readonly halo: Mesh
  private readonly rings: Mesh[]
  private readonly pillar: Mesh
  private readonly uniforms = { uTime: { value: 0 }, uFlash: { value: 0 }, uHurt: { value: 0 }, uStrength: { value: 0.35 } }
  private id?: string
  private reported?: Vec3
  private target = new Vector3()
  private shown = new Vector3()
  private health = 0
  private emitted = 0
  private hold?: PrismState['hold']

  constructor(scene: Scene, private readonly sparkles: Sparkles) {
    const radius = prismRules.radius
    this.body = new Mesh(this.shapes.sphere, new ShaderMaterial({
      uniforms: this.uniforms, vertexShader: prismVertex, fragmentShader: prismFragment, toneMapped: false }))
    this.shell = new Mesh(new IcosahedronGeometry(radius * 1.35, 4), additive(shellFragment, prismVertex, this.uniforms))
    this.halo = new Mesh(new PlaneGeometry(1, 1), additive(haloFragment, uvVertex, this.uniforms))
    this.halo.scale.setScalar(radius * 11)
    this.halo.renderOrder = 18
    this.rings = [0, 1].map(index => {
      const ring = new Mesh(new TorusGeometry(radius * (1.75 + index * 0.35), 0.035, 6, 120), additive(ringFragment, uvVertex, this.uniforms))
      ring.rotation.set(0.6 + index * 0.9, index * 1.3, 0.2)
      return ring
    })
    const column = new CylinderGeometry(0.22, 0.22, 1, 12, 1, true)
    column.translate(0, -0.5, 0)
    this.pillar = new Mesh(column, additive(pillarFragment, uvVertex, this.uniforms))
    this.group.add(this.body, this.shell, this.halo, ...this.rings)
    this.group.visible = false
    this.pillar.visible = false
    for (const mesh of [this.body, this.shell, this.halo, ...this.rings, this.pillar]) mesh.frustumCulled = false
    scene.add(this.group, this.pillar)
  }

  update(state: PrismState | undefined, elapsed: number, time: number, camera: Camera, ground: (point: Vec3) => number | undefined) {
    this.uniforms.uTime.value = time
    if (!state) {
      this.group.visible = this.pillar.visible = false
      this.id = undefined
      return
    }
    if (state.id !== this.id) {
      this.id = state.id
      this.shown.set(state.position.x, state.position.y, state.position.z)
      this.target.copy(this.shown)
      this.health = state.health
      this.reported = undefined
    }
    if (!this.reported || length(minus(this.reported, state.position)) > 1e-4) {
      this.reported = state.position
      this.target.set(state.position.x, state.position.y, state.position.z)
    } else this.target.addScaledVector(new Vector3(state.velocity.x, state.velocity.y, state.velocity.z), elapsed)
    this.shown.lerp(this.target, 1 - Math.exp(-elapsed * 10))
    const p = this.shown
    this.group.visible = true
    this.group.position.copy(p)
    const hurt = 1 - state.health / state.maxHealth
    this.uniforms.uHurt.value = hurt
    if (state.health < this.health - 0.5) {
      this.uniforms.uFlash.value = 0.85
      this.sparkles.burst(p, { count: 14, radius: prismRules.radius, speed: [3, 9], hue: 'rainbow', size: [0.25, 0.5], life: [0.3, 0.7], gravity: 3 })
    }
    this.health = state.health
    this.uniforms.uFlash.value = Math.max(0, this.uniforms.uFlash.value - elapsed * 5)
    const pulse = 1 + Math.sin(time * (3 + hurt * 9)) * (0.03 + hurt * 0.05) + this.uniforms.uFlash.value * 0.18
    const shape = powers[state.power].shape
    this.body.geometry = this.shapes[shape]
    this.body.quaternion.copy(camera.quaternion)
    this.body.rotateY(Math.sin(time * 2) * 0.55)
    this.body.scale.setScalar(pulse)
    this.halo.quaternion.copy(camera.quaternion)
    this.halo.scale.setScalar(prismRules.radius * (10 + Math.sin(time * 1.7) * 1.2))
    // Held by a combo the rings stop dead; pinned to the ground they barely turn.
    const spin = state.hold === 'hang' ? 0 : state.hold === 'down' ? 0.15 : state.hold === 'spiked' ? 4 : 1
    this.rings[0].rotation.y += elapsed * 1.3 * spin
    this.rings[0].rotation.x += elapsed * 0.4 * spin
    this.rings[1].rotation.z -= elapsed * 0.9 * spin
    this.rings[1].rotation.y -= elapsed * 0.5 * spin
    if (state.hold === 'down' && this.hold !== 'down') {
      // Spiked into the ground: a crater ring of glints.
      this.sparkles.burst(p, { count: 140, radius: prismRules.radius, speed: [8, 22], hue: 'rainbow', size: [0.3, 0.7],
        life: [0.5, 1.2], gravity: 6, drag: 2, shape: 'ring' })
    }
    this.hold = state.hold
    if (state.hold === 'down') this.body.scale.setScalar(0.88 + Math.sin(time * 14) * 0.05)
    if (state.hold === 'spiked') {
      this.sparkles.burst(p, { count: 4, radius: prismRules.radius * 0.8, speed: [0.5, 2], hue: 'rainbow', size: [0.3, 0.6],
        life: [0.25, 0.6], gravity: 0, drag: 2 })
    }
    // A faint rainbow pillar to the ground finds it from anywhere in the arena.
    const floor = ground(p)
    this.pillar.visible = floor !== undefined
    if (floor !== undefined) {
      this.pillar.position.copy(p)
      this.pillar.scale.set(1 + hurt, Math.max(0.1, p.y - floor), 1 + hurt)
    }
    this.emitted += elapsed * (26 + hurt * 40)
    for (; this.emitted >= 1; this.emitted--) {
      const theta = Math.random() * tau, rise = Math.random() * 2 - 1
      const out = { x: Math.cos(theta) * Math.sqrt(1 - rise * rise), y: rise, z: Math.sin(theta) * Math.sqrt(1 - rise * rise) }
      const r = prismRules.radius * (1.1 + Math.random() * 0.6)
      this.sparkles.emit({ x: p.x + out.x * r, y: p.y + out.y * r, z: p.z + out.z * r },
        { x: out.x * 1.2 + state.velocity.x * 0.3, y: out.y * 1.2 + 0.6, z: out.z * 1.2 + state.velocity.z * 0.3 },
        { hue: 'rainbow', size: [0.18, 0.42], life: [0.6, 1.5], gravity: -0.6, drag: 1.2 })
    }
  }

  get position() { return this.group.visible ? this.shown : undefined }
}

// ---------------------------------------------------------------- Strike marks

const markFragment = /* glsl */ `
  uniform float uTime, uProgress, uHole, uPreview;
  varying vec2 vPolar;
  ${hueGLSL}
  float band(float x, float at, float width) { return 1.0 - smoothstep(0.0, width, abs(x - at)); }
  void main() {
    float r = vPolar.x, a = vPolar.y;
    float turns = a / 6.2832;
    float rim = band(r, .985, .015) + band(r, .935, .006) * .7;
    float hole = band(r, uHole, .01) * step(.45, fract(turns * 36.0 + uTime * .4));
    float ticks = band(r, .96, .02) * step(.75, fract(turns * 72.0 - uTime * .8));
    float runes = step(.89, r) * step(r, .93) * step(.5, hash(vec2(floor(turns * 60.0 + uTime * 2.0), 3.0)));
    float sweep = pow(fract(turns - uTime * .55), 6.0) * step(r, .93) * .6;
    float fill = (1.0 - smoothstep(uProgress - .02, uProgress + .02, r)) * (.16 + .1 * sin(r * 60.0 - uTime * 10.0));
    float urgency = uPreview > .5 ? 0.0 : uProgress;
    float pulse = .65 + .35 * sin(uTime * (5.0 + urgency * 24.0));
    float shape = (rim * 1.4 + hole * .9 + ticks * .6 + runes * .45 + sweep) * pulse + fill * (1.0 - uPreview) * 1.6;
    vec3 color = mix(vec3(1.0, .06, .03), vec3(1.0, .45, .2), urgency * urgency * .5) * (1.0 + rim * .6);
    gl_FragColor = vec4(color, clamp(shape, 0.0, 1.0) * (uPreview > .5 ? .6 : .95));
  }
`

const markVertex = /* glsl */ `
  attribute vec2 polar;
  varying vec2 vPolar;
  void main() {
    vPolar = polar;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`

const circleFragment = /* glsl */ `
  uniform float uTime, uProgress, uAlpha, uSpin, uSides, uHeat, uPop, uSeed;
  varying vec2 vUv;
  ${hueGLSL}
  float band(float x, float at, float width) { return 1.0 - smoothstep(0.0, width, abs(x - at)); }
  float polygon(float r, float a, float sides, float radius, float width) {
    float sector = 6.2832 / sides;
    float edge = radius * cos(sector * .5) / cos(mod(a, sector) - sector * .5);
    return band(r, edge, width);
  }
  // A rune: a few strokes picked from a 3x3 lattice, so every cell reads as a different letter.
  float glyph(vec2 q, float id) {
    float g = 0.0;
    for (int k = 0; k < 4; k++) {
      float pick = hash(vec2(id, float(k) + uSeed));
      float at = .2 + floor(hash(vec2(float(k) * 3.7 + uSeed, id)) * 2.999) * .3;
      float from = .12 + step(.5, hash(vec2(id * 1.3, float(k) + uSeed))) * .36;
      float to = from + .4 + step(.6, pick) * .3;
      if (pick < .42) g = max(g, band(q.y, at, .1) * step(from, q.x) * step(q.x, to));
      else if (pick < .88) g = max(g, band(q.x, at, .1) * step(from, q.y) * step(q.y, to));
      else g = max(g, band(length(q - .5), .26, .09));
    }
    return g;
  }
  float runes(float r, float a, float inner, float outer, float count, float offset) {
    float t = a / 6.2832 * count;
    vec2 q = vec2(fract(t), (r - inner) / (outer - inner));
    return glyph(q, floor(t) + offset) * step(0.0, q.y) * step(q.y, 1.0);
  }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float angle = atan(p.y, p.x);
    float a = mod(angle + uTime * uSpin, 6.2832);
    float b = mod(angle - uTime * uSpin * 1.7, 6.2832);
    float lines = band(r, .975, .012) + band(r, .953, .006) + band(r, .83, .008) + band(r, .812, .005)
      + band(r, .645, .01) + band(r, .345, .009) + band(r, .31, .006);
    float script = runes(r, a, .84, .94, 52.0, 0.0) + runes(r, b, .665, .795, 34.0, 100.0) * .8;
    float stars = polygon(r, a, uSides, .8, .012) + polygon(r, a + 3.14159 / uSides, uSides, .8, .012)
      + polygon(r, b, uSides + 1.0, .645, .01) * .8;
    // Small circles ride the points of the star.
    float sector = 6.2832 / uSides;
    float local = mod(a + sector * .5, sector) - sector * .5;
    vec2 q = vec2(r * cos(local), r * sin(local)) - vec2(.8, 0.0);
    float satellites = band(length(q), .075, .008) + band(length(q), .045, .006) + exp(-dot(q, q) * 1200.0);
    float spokes = step(.345, r) * step(r, .645) * band(fract(b / 6.2832 * uSides * 2.0), .5, .025) * .6;
    float sigil = polygon(r, -a * 2.0, 3.0, .27, .012) + polygon(r, -a * 2.0 + 3.14159, 3.0, .27, .012);
    float core = exp(-r * r * 40.0) * (.3 + uProgress);
    // The script lights up in a wave running around the ring, as if it were being read aloud.
    float read = .7 + .3 * sin(a * 3.0 - uTime * 9.0);
    float shape = (lines + script + stars + satellites + spokes + sigil) * read;
    float glow = exp(-abs(r - .975) * 40.0) * .35 + exp(-abs(r - .645) * 50.0) * .2;
    float heat = clamp(uHeat + uPop, 0.0, 1.0);
    vec3 crimson = mix(vec3(.9, .02, .05), vec3(1.0, .2, .06), .3 + .4 * uProgress);
    vec3 color = mix(crimson, vec3(1.0, .75, .38), heat * .7) + vec3(1.0, .9, .7) * uPop;
    color = mix(color, vec3(1.0, .85, .5), clamp(core * 2.0, 0.0, 1.0));
    gl_FragColor = vec4(color * (1.0 + heat), clamp(shape + glow + core, 0.0, 1.0) * uAlpha);
  }
`

const curtainFragment = /* glsl */ `
  uniform float uTime, uProgress;
  varying vec2 vUv;
  void main() {
    float fade = pow(1.0 - vUv.y, 2.2);
    float streaks = .6 + .4 * sin(vUv.x * 6.2832 * 40.0 + uTime * 3.0);
    gl_FragColor = vec4(vec3(1.0, .08, .04), fade * streaks * (.12 + uProgress * .35));
  }
`

const beamFragment = /* glsl */ `
  uniform float uTime, uStrength;
  varying vec2 vUv;
  void main() {
    float across = 1.0 - abs(fract(vUv.x * 2.0) - .5) * 2.0;
    float flicker = .8 + .2 * sin(uTime * 60.0 + vUv.y * 30.0);
    vec3 color = mix(vec3(1.0, .25, .1), vec3(1.0, .95, .85), pow(across, 3.0));
    gl_FragColor = vec4(color * pow(across, 1.5) * uStrength * flicker, 1.0);
  }
`

const boltVertex = /* glsl */ `
  attribute vec3 tint;
  varying vec2 vUv;
  varying vec3 vTint;
  void main() {
    vUv = uv;
    vTint = tint;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }
`

const boltFragment = /* glsl */ `
  uniform float uStrength;
  varying vec2 vUv;
  varying vec3 vTint;
  void main() {
    float x = vUv.x * 2.0 - 1.0;
    float core = exp(-x * x * 14.0);
    vec3 color = mix(vTint, vec3(1.0, .95, .9), core * core);
    gl_FragColor = vec4(color * (core * 1.5 + (1.0 - abs(x)) * .3) * vUv.y * uStrength, 1.0);
  }
`

/** Forked lightning between anchors, redrawn every few frames as camera-facing ribbons, each bolt its own color. */
class Lightning {
  readonly mesh: Mesh
  private readonly positions: Float32Array
  private readonly coords: Float32Array
  private readonly tints: Float32Array
  private readonly strength = { value: 0 }
  private readonly path: Vector3[]
  private readonly side = new Vector3()
  private readonly toward = new Vector3()

  constructor(private readonly bolts: number, private readonly segments = 16) {
    const vertices = bolts * (segments + 1) * 2
    this.positions = new Float32Array(vertices * 3)
    this.coords = new Float32Array(vertices * 2)
    this.tints = new Float32Array(vertices * 3)
    const index: number[] = []
    for (let bolt = 0; bolt < bolts; bolt++) {
      for (let step = 0; step < segments; step++) {
        const a = (bolt * (segments + 1) + step) * 2
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('uv', new BufferAttribute(this.coords, 2).setUsage(DynamicDrawUsage))
    geometry.setAttribute('tint', new BufferAttribute(this.tints, 3).setUsage(DynamicDrawUsage))
    geometry.setIndex(index)
    this.mesh = new Mesh(geometry, additive(boltFragment, boltVertex, { uStrength: this.strength }))
    this.mesh.frustumCulled = false
    this.path = Array.from({ length: segments + 1 }, () => new Vector3())
  }

  /**
   * Redraws one bolt per pair, jagged and tapering, facing `eye`. Unused bolts go dark. `tint` colors each bolt by
   * index: crimson by default.
   */
  draw(pairs: readonly (readonly [Vec3, Vec3])[], eye: Vector3, width: number, strength: number,
    tint: (bolt: number) => Color = () => crimson) {
    this.strength.value = strength
    this.coords.fill(0)
    for (let bolt = 0; bolt < Math.min(this.bolts, pairs.length); bolt++) {
      const [from, to] = pairs[bolt]
      const span = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
      const energy = 0.55 + Math.random() * 0.45
      const color = tint(bolt)
      let wander = new Vector3()
      for (let step = 0; step <= this.segments; step++) {
        const t = step / this.segments
        // A random walk pinned at both ends, so the bolt leaves and lands exactly on its anchors.
        wander.add(new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(span * 0.09))
        const pin = Math.sin(t * Math.PI)
        this.path[step].set(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t)
          .addScaledVector(wander, pin)
      }
      for (let step = 0; step <= this.segments; step++) {
        const here = this.path[step], next = this.path[Math.min(this.segments, step + 1)], last = this.path[Math.max(0, step - 1)]
        this.toward.copy(eye).sub(here)
        this.side.copy(next).sub(last).cross(this.toward).normalize().multiplyScalar(width * (1 - 0.5 * step / this.segments))
        const vertex = (bolt * (this.segments + 1) + step) * 2
        this.positions.set([here.x - this.side.x, here.y - this.side.y, here.z - this.side.z,
          here.x + this.side.x, here.y + this.side.y, here.z + this.side.z], vertex * 3)
        this.coords.set([0, energy, 1, energy], vertex * 2)
        this.tints.set([color.r, color.g, color.b, color.r, color.g, color.b], vertex * 3)
      }
      wander = new Vector3()
    }
    const geometry = this.mesh.geometry
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.uv.needsUpdate = true
    geometry.attributes.tint.needsUpdate = true
  }
}

const crimson = new Color(1, 0.1, 0.05)
/** A bolt in one of the glitz colors, or crimson. */
const glitzBolt = (redShare: number) => () => Math.random() < redShare ? crimson
  : new Color().setHSL(glitzHues[Math.floor(Math.random() * glitzHues.length)], 1, 0.55)

/** What the barrage draws its sparks and glitter with. */
interface Effects { sparkles: Sparkles; glitter: Glitter }

/** A disc of world points following the floor under it, with polar coordinates for the mark shader. */
function conformedDisc(center: Vec3, radius: number, ground: (x: number, z: number, from: number) => number | undefined, rings = 10, segments = 72) {
  const positions = new Float32Array((rings * segments + 1) * 3)
  const polar = new Float32Array((rings * segments + 1) * 2)
  const at = (index: number, x: number, z: number, r: number, a: number) => {
    const y = ground(x, z, center.y + 24) ?? center.y
    positions.set([x, y + 0.14, z], index * 3)
    polar.set([r, a], index * 2)
  }
  at(0, center.x, center.z, 0, 0)
  for (let ring = 1; ring <= rings; ring++) {
    for (let step = 0; step < segments; step++) {
      const r = ring / rings, a = step / segments * tau
      at(1 + (ring - 1) * segments + step, center.x + Math.cos(a) * r * radius, center.z + Math.sin(a) * r * radius, r, a)
    }
  }
  const index: number[] = []
  for (let step = 0; step < segments; step++) index.push(0, 1 + (step + 1) % segments, 1 + step)
  for (let ring = 1; ring < rings; ring++) {
    for (let step = 0; step < segments; step++) {
      const a = 1 + (ring - 1) * segments + step, b = 1 + (ring - 1) * segments + (step + 1) % segments
      const c = a + segments, d = b + segments
      index.push(a, b, c, b, d, c)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('polar', new BufferAttribute(polar, 2))
  geometry.setIndex(index)
  return geometry
}

/** Seconds the beam takes to come down before a strike lands; the first of a barrage darkens the world for it. */
const beamDescent = 0.9

/**
 * The tower of spell circles over a mark: each one stamps in with a flash, larger and higher than the last, spinning
 * against its neighbor. As the beam comes down they heat to white, spin up and press toward the ground.
 * Lift, size (times the strike radius), spin and star points.
 */
const spellCircles = [[18, 1, 0.5, 6], [34, 1.2, -0.65, 5], [53, 1.45, 0.8, 7], [76, 1.75, -0.45, 8], [103, 2.1, 0.32, 6],
  [136, 2.6, -0.22, 9]] as const

class StrikeMark {
  readonly group = new Group()
  private readonly disc: Mesh
  private readonly circles: { mesh: Mesh; uniforms: Record<string, { value: number }>; lift: number; size: number; shown: boolean }[]
  private readonly curtain: Mesh
  private readonly beam: Mesh
  private readonly lightning?: Lightning
  private readonly uniforms = { uTime: { value: 0 }, uProgress: { value: 0 }, uHole: { value: 0 }, uPreview: { value: 0 },
    uStrength: { value: 0 }, uHeat: { value: 0 } }
  private lastBolt = 0
  private gathered = 0
  private glitz = 0
  private lastTime?: number

  constructor(scene: Scene, readonly point: Vec3, private readonly radius: number, hole: number,
    ground: (x: number, z: number, from: number) => number | undefined, private readonly effects?: Effects) {
    const preview = !effects
    this.uniforms.uHole.value = hole / radius
    this.uniforms.uPreview.value = Number(preview)
    const disc = painted(markFragment, markVertex, this.uniforms)
    disc.polygonOffset = true
    disc.polygonOffsetFactor = -2
    disc.polygonOffsetUnits = -4
    this.disc = new Mesh(conformedDisc(point, radius, ground, preview ? 6 : 10, preview ? 56 : 72), disc)
    this.disc.renderOrder = 12
    this.circles = preview ? [] : spellCircles.map(([lift, size, spin, sides], index) => {
      const uniforms = { uAlpha: { value: 0 }, uSpin: { value: spin }, uSides: { value: sides }, uPop: { value: 0 },
        uSeed: { value: index * 17.3 } }
      const circle = new Mesh(new PlaneGeometry(radius * 2 * size, radius * 2 * size),
        painted(circleFragment, uvVertex, { ...this.uniforms, ...uniforms }))
      circle.rotation.x = -Math.PI / 2
      circle.position.set(point.x, point.y + lift, point.z)
      circle.renderOrder = 14
      circle.visible = false
      return { mesh: circle, uniforms, lift, size, shown: false }
    })
    const wall = new CylinderGeometry(radius * 0.985, radius * 0.985, 1, 96, 1, true)
    wall.translate(0, 0.5, 0)
    this.curtain = new Mesh(wall, painted(curtainFragment, uvVertex, this.uniforms))
    this.curtain.position.set(point.x, point.y - 2, point.z)
    this.curtain.visible = !preview
    const column = new CylinderGeometry(1, 1, 1, 24, 1, true)
    column.translate(0, 0.5, 0)
    this.beam = new Mesh(column, additive(beamFragment, uvVertex, this.uniforms))
    this.beam.position.set(point.x, point.y, point.z)
    this.beam.visible = false
    if (!preview) this.lightning = new Lightning(10)
    const meshes = [this.disc, ...this.circles.map(circle => circle.mesh), this.curtain, this.beam, ...this.lightning ? [this.lightning.mesh] : []]
    this.group.add(...meshes)
    for (const mesh of meshes) {
      mesh.frustumCulled = false
      // The glyphs and the beam stay lit while the world goes dark.
      mesh.renderOrder += overEclipse
    }
    scene.add(this.group)
  }

  /** `remaining` is seconds until impact. */
  update(time: number, progress: number, remaining = Infinity, eye?: Vector3) {
    const elapsed = this.lastTime === undefined ? 0 : Math.max(0, time - this.lastTime)
    this.lastTime = time
    this.uniforms.uTime.value = time
    this.uniforms.uProgress.value = progress
    const gather = Math.max(0, Math.min(1, 1 - remaining / beamDescent))
    this.uniforms.uHeat.value = gather * gather
    const { point, radius } = this
    for (const [index, circle] of this.circles.entries()) {
      const appear = Math.max(0, Math.min(1, (progress - index * 0.085) / 0.16))
      if (appear > 0 && !circle.shown) {
        // Each circle stamps in with a flash and a ring of sparks.
        circle.shown = true
        circle.uniforms.uPop.value = 1
        this.effects?.sparkles.burst(vec(point.x, point.y + circle.lift, point.z), { count: 50, radius: radius * circle.size * 0.95,
          speed: [2, 7], hue: 0.01, hueJitter: 0.03, saturation: 0.9, size: [0.4, 0.9], life: [0.4, 1], gravity: 0, drag: 2, shape: 'ring' })
      }
      circle.mesh.visible = circle.shown
      circle.uniforms.uPop.value = Math.max(0, circle.uniforms.uPop.value - elapsed * 4)
      circle.uniforms.uAlpha.value = Math.min(1, appear * 1.6)
      // Overshoot as it stamps in, then press down toward the ground as the beam falls.
      const overshoot = 1 + Math.sin(Math.min(1, appear) * Math.PI) * 0.18
      circle.mesh.scale.setScalar((0.35 + 0.65 * Math.sqrt(appear)) * overshoot * (1 - 0.12 * gather))
      circle.mesh.position.y = point.y + circle.lift * (1 - 0.32 * gather * gather)
      circle.mesh.rotation.z += elapsed * gather * 4 * (index % 2 ? -1 : 1)
    }
    this.curtain.scale.set(1, 2 + progress * progress * 9, 1)
    // The beam comes down out of the sky over the last moments, its tip reaching the ground at impact.
    this.beam.visible = gather > 0
    const width = 0.3 + gather * gather * 1.7
    this.beam.position.y = point.y + 320 * Math.pow(1 - gather, 2.2)
    this.beam.scale.set(width, 520, width)
    this.uniforms.uStrength.value = 0.7 + gather * gather * 1.8
    if (!this.effects || !this.lightning || !eye) return
    const { sparkles, glitter } = this.effects
    // Mana gathers: sparks stream in off the rim and climb the tower, faster as it fills.
    this.gathered += elapsed * (60 + progress * 160 + gather * 260)
    for (; this.gathered >= 1; this.gathered--) {
      const a = Math.random() * tau, r = radius * (0.9 + Math.random() * 0.5)
      const x = Math.cos(a) * r, z = Math.sin(a) * r
      sparkles.emit(vec(point.x + x, point.y + 0.5, point.z + z),
        vec(-x * 0.9 - z * 0.5, 8 + Math.random() * 18 + gather * 30, -z * 0.9 + x * 0.5),
        { hue: 0.02, hueJitter: 0.04, saturation: 0.85, size: [0.25, 0.6], life: [0.8, 1.8], gravity: -2, drag: 0.8, twinkle: 30 })
    }
    // Glitz swirls around the circles: candy-colored flares and confetti riding each rim.
    this.glitz += elapsed * (14 + progress * 50 + gather * 120)
    for (; this.glitz >= 1; this.glitz--) {
      const visible = this.circles.filter(circle => circle.shown)
      if (!visible.length) break
      const circle = visible[Math.floor(Math.random() * visible.length)]
      const a = Math.random() * tau, r = radius * circle.size * (0.75 + Math.random() * 0.3)
      const swirl = (5 + Math.random() * 8) * (visible.indexOf(circle) % 2 ? -1 : 1)
      const flare = Math.random() < 0.55
      glitter.emit(vec(point.x + Math.cos(a) * r, circle.mesh.position.y + (Math.random() - 0.5) * 3, point.z + Math.sin(a) * r),
        vec(-Math.sin(a) * swirl, (Math.random() - 0.3) * 4, Math.cos(a) * swirl),
        flare ? { kind: 'flare', size: [1.4, 3.6 + gather * 3], life: [0.5, 1.2], drag: 0.8 }
          : { kind: 'confetti', size: [0.8, 1.8], life: [0.7, 1.5], drag: 0.6, spin: 0.6 })
    }
    // Lightning crackles between the circles, more and brighter as the spell nears release.
    const shown = this.circles.filter(circle => circle.shown)
    const charge = Math.max(0, (progress - 0.25) / 0.75)
    if (time - this.lastBolt > 0.06) {
      this.lastBolt = time
      const rim = (lift: number, size: number) => {
        const a = Math.random() * tau
        const level = point.y + lift * (1 - 0.32 * gather * gather)
        return vec(point.x + Math.cos(a) * radius * size * 0.8, level, point.z + Math.sin(a) * radius * size * 0.8)
      }
      const pairs: [Vec3, Vec3][] = []
      const count = Math.round(2 + charge * 5 + gather * 3)
      for (let n = 0; n < count && shown.length; n++) {
        const index = Math.floor(Math.random() * shown.length)
        const upper = shown[index], lower = shown[index - 1]
        pairs.push([rim(upper.lift, upper.size), lower ? rim(lower.lift, lower.size) : rim(0.5, 0.9)])
      }
      this.lightning.draw(pairs, eye, 0.35 + gather * 0.5, charge * 1.4 + gather * 1.6, glitzBolt(0.5))
    }
    this.lightning.mesh.visible = charge > 0
  }

  dispose(shatter = false) {
    // The spell spends itself: every circle bursts into sparks as the blast lands.
    if (shatter && this.effects) {
      for (const circle of this.circles) {
        if (!circle.shown) continue
        const y = circle.mesh.position.y, reach = this.radius * circle.size * 0.9
        for (let n = 0; n < 40; n++) {
          const a = Math.random() * tau, speed = 10 + Math.random() * 18
          this.effects.glitter.emit(vec(this.point.x + Math.cos(a) * reach, y, this.point.z + Math.sin(a) * reach),
            vec(Math.cos(a) * speed, (Math.random() - 0.5) * 6, Math.sin(a) * speed),
            n % 3 ? { kind: 'flare', size: [1.5, 4], life: [0.5, 1.3], drag: 1.6 } : { kind: 'confetti', size: [1, 2], life: [0.8, 1.6], drag: 1.2 })
        }
        this.effects.sparkles.burst(vec(this.point.x, circle.mesh.position.y, this.point.z), { count: 90,
          radius: this.radius * circle.size * 0.9, speed: [6, 20], hue: 0.03, hueJitter: 0.04, saturation: 0.8,
          size: [0.4, 1], life: [0.6, 1.6], gravity: 5, drag: 1.2, shape: 'ring' })
      }
    }
    this.group.removeFromParent()
    this.group.traverse(node => {
      if (node instanceof Mesh) {
        node.geometry.dispose()
        ;(node.material as ShaderMaterial).dispose()
      }
    })
  }
}

// ---------------------------------------------------------------- Impact

const fireVertex = /* glsl */ `
  uniform float uTime, uAge;
  varying vec3 vLocal, vNormal, vView;
  ${hueGLSL}
  void main() {
    vec3 n = normalize(position);
    float boil = noise(n.xz * 4.0 + uTime * 1.5) * .5 + noise(n.xy * 7.0 - uTime * 2.0) * .3 + noise(n.yz * 11.0 + uTime) * .2;
    vec3 p = position * (1.0 + boil * (.22 + uAge * .2));
    vLocal = n;
    vNormal = normalize(normalMatrix * n);
    vec4 view = modelViewMatrix * vec4(p, 1.0);
    vView = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`

const fireFragment = /* glsl */ `
  uniform float uTime, uAge, uAlpha;
  varying vec3 vLocal, vNormal, vView;
  ${hueGLSL}
  void main() {
    vec3 n = normalize(vNormal), v = normalize(vView);
    float facing = max(0.0, dot(n, v));
    float churn = noise(vLocal.xz * 6.0 + vec2(uTime * 2.0, -uTime)) * .6 + noise(vLocal.xy * 12.0 - uTime * 3.0) * .4;
    float heat = clamp(pow(facing, 1.4) * 1.3 - uAge * .55 + churn * .35, 0.0, 1.0);
    vec3 color = mix(vec3(.55, .02, .01), vec3(1.0, .35, .05), smoothstep(.0, .45, heat));
    color = mix(color, vec3(1.0, .85, .4), smoothstep(.45, .8, heat));
    color = mix(color, vec3(1.0), smoothstep(.8, 1.0, heat));
    gl_FragColor = vec4(color * (1.0 + (1.0 - uAge) * 1.8) * uAlpha, 1.0);
  }
`

/** Soot rolling up out of the fire, lit orange from below while the fire still burns under it. */
const smokeFragment = /* glsl */ `
  uniform float uTime, uAlpha, uLit;
  varying vec3 vLocal, vNormal, vView;
  ${hueGLSL}
  void main() {
    vec3 n = normalize(vNormal), v = normalize(vView);
    float facing = max(0.0, dot(n, v));
    float billow = noise(vLocal.xz * 5.0 + vec2(0.0, uTime * .4)) * .6 + noise(vLocal.xy * 9.0 - uTime * .3) * .4;
    float below = clamp(-vLocal.y * .5 + .5, 0.0, 1.0);
    vec3 soot = mix(vec3(.08, .06, .07), vec3(.3, .25, .24), billow);
    vec3 lit = vec3(1.0, .36, .08) * below * uLit * (.6 + billow);
    gl_FragColor = vec4(soot + lit, smoothstep(.0, .45, facing) * (.55 + billow * .45) * uAlpha);
  }
`

const sphereVertex = /* glsl */ `
  varying vec3 vNormal, vView;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vView = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`

/** The pressure wave: only its rim shows, a bright bubble edge racing outward. */
const pressureFragment = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vNormal, vView;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 4.0);
    gl_FragColor = vec4(vec3(1.0, .9, .95) * rim * uAlpha, 1.0);
  }
`

const shockFragment = /* glsl */ `
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(vec3(1.0, .8, .55) * uAlpha, 1.0);
  }
`

/** The halo over the blast: a blazing white ring with a pink-violet bloom and a rainbow shimmer running round it. */
const haloRingFragment = /* glsl */ `
  uniform float uAlpha, uTime, uInner;
  varying vec2 vUv;
  ${hueGLSL}
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float across = clamp((r - uInner) / (1.0 - uInner), 0.0, 1.0);
    float core = pow(1.0 - abs(across - .5) * 2.0, 6.0);
    float bloom = pow(1.0 - abs(across - .5) * 2.0, 1.5);
    float angle = atan(p.y, p.x);
    vec3 shimmer = hue(fract(angle / 6.2832 * 3.0 - uTime * .5));
    vec3 color = vec3(1.0) * core * 1.6 + mix(vec3(1.0, .4, .85), shimmer, .35) * bloom * .8;
    gl_FragColor = vec4(color * uAlpha, 1.0);
  }
`

/** A pressure front and iridescent wake using the barrage's atmospheric shaders. */
export function pressureWave() {
  const alpha = { value: 0 }, time = { value: 0 }
  const shell = new Mesh(new IcosahedronGeometry(1, 3), additive(pressureFragment, sphereVertex, { uAlpha: alpha }))
  const rim = new Mesh(new RingGeometry(0.83, 1, 128),
    additive(haloRingFragment, uvVertex, { uAlpha: alpha, uTime: time, uInner: { value: 0.83 } }))
  rim.rotation.x = -Math.PI / 2
  const group = new Group()
  group.add(shell, rim)
  return { group, alpha, time }
}

/** The burning disc under the halo: streaks of molten orange and gold sweeping round. */
const discFragment = /* glsl */ `
  uniform float uAlpha, uTime, uInner;
  varying vec2 vUv;
  ${hueGLSL}
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float across = clamp((r - uInner) / (1.0 - uInner), 0.0, 1.0);
    float angle = atan(p.y, p.x);
    float streak = noise(vec2(angle * 18.0 + uTime * 3.0, r * 30.0)) * .7 + noise(vec2(angle * 50.0 - uTime * 5.0, r * 8.0)) * .3;
    float body = smoothstep(0.0, .25, across) * (1.0 - smoothstep(.75, 1.0, across));
    vec3 color = mix(vec3(1.0, .25, .02), vec3(1.0, .8, .25), streak) * (.5 + streak);
    gl_FragColor = vec4(color * body * uAlpha * 1.4, 1.0);
  }
`

const dustFragment = /* glsl */ `
  uniform float uAlpha, uTime;
  varying vec2 vUv;
  ${hueGLSL}
  void main() {
    float n = noise(vec2(vUv.x * 90.0, vUv.y * 3.0 - uTime * .8)) * .6 + noise(vec2(vUv.x * 28.0, vUv.y * 1.5)) * .4;
    float fade = pow(1.0 - vUv.y, 1.5);
    vec3 dust = mix(vec3(.5, .4, .32), vec3(.86, .72, .56), n);
    gl_FragColor = vec4(dust, fade * (.25 + n * .75) * uAlpha);
  }
`

const glareFragment = /* glsl */ `
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float glow = (exp(-r * r * 6.0) + exp(-r * 2.5) * .35) * (1.0 - smoothstep(.45, 1.0, r));
    float streak = exp(-abs(p.y) * 40.0) * exp(-abs(p.x) * 1.5) * (1.0 - smoothstep(.6, 1.0, abs(p.x))) * .8;
    gl_FragColor = vec4(mix(vec3(1.0, .5, .2), vec3(1.0), glow) * (glow + streak) * uAlpha, 1.0);
  }
`

const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)
const envelope = (t: number, rise: number, hold: number, fall: number) =>
  t < 0 ? 0 : t < rise ? t / rise : t < rise + hold ? 1 : Math.max(0, 1 - (t - rise - hold) / fall)

/** Chunks of island thrown out of the shaft. */
const debrisCount = 70

/**
 * A strike landing, Explosion-style: a sky beam and a flash, a pressure bubble, a fireball that climbs into a
 * mushroom of fire and soot, and over it all a blazing halo ring above a molten disc with a storm of candy-colored
 * flares, confetti and rainbow lightning packed between them, racing out across the arena. Rock flies, a dust
 * wall sweeps the ground and embers rise for seconds after.
 */
class Blast {
  private readonly group = new Group()
  private readonly uniforms = { uTime: { value: 0 }, uAge: { value: 0 }, uAlpha: { value: 1 }, uStrength: { value: 1 } }
  private readonly smokeUniforms = { uTime: { value: 0 }, uAge: { value: 0 }, uAlpha: { value: 0 }, uLit: { value: 1 } }
  private readonly fireball: Mesh
  private readonly cap: Mesh
  private readonly stem: Mesh
  private readonly capSmoke: Mesh
  private readonly stemSmoke: Mesh
  private readonly beam: Mesh
  private readonly pressure: Mesh
  private readonly halo: Mesh
  private readonly haloEcho: Mesh
  private readonly disc: Mesh
  private readonly dust: Mesh
  private readonly collar: Mesh
  private readonly shocks: { mesh: Mesh; delay: number; reach: number; alpha: { value: number } }[]
  private readonly glare: Mesh
  private readonly lightning = new Lightning(16, 10)
  private readonly debris: InstancedMesh
  private readonly chunks: { position: Vector3; velocity: Vector3; spin: Vector3; size: number; life: number }[] = []
  private readonly rock = new Object3D()
  private readonly eye = new Vector3()
  private readonly scale: number
  private age = 0
  private embers = 0
  private storm = 0
  private lastBolt = -1

  constructor(scene: Scene, private readonly point: Vec3, private readonly radius: number, private readonly effects: Effects,
    grand: boolean) {
    const s = this.scale = grand ? 1 : 0.75
    const sphere = new IcosahedronGeometry(1, 5)
    const fire = () => additive(fireFragment, fireVertex, this.uniforms)
    const smoke = () => new ShaderMaterial({ uniforms: this.smokeUniforms, vertexShader: fireVertex, fragmentShader: smokeFragment,
      transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false })
    const uniform = (extra: Record<string, { value: number }>) => ({ uTime: this.uniforms.uTime, ...extra })
    this.fireball = new Mesh(sphere, fire())
    this.cap = new Mesh(sphere, fire())
    this.stem = new Mesh(sphere, fire())
    this.capSmoke = new Mesh(sphere, smoke())
    this.stemSmoke = new Mesh(sphere, smoke())
    const column = new CylinderGeometry(1, 1, 1, 40, 1, true)
    column.translate(0, 0.5, 0)
    this.beam = new Mesh(column, additive(beamFragment, uvVertex, this.uniforms))
    this.beam.position.set(point.x, point.y - 40, point.z)
    this.pressure = new Mesh(new IcosahedronGeometry(1, 4), additive(pressureFragment, sphereVertex, { uAlpha: { value: 0 } }))
    this.pressure.position.set(point.x, point.y, point.z)
    const flat = (inner: number, fragment: string) => {
      const mesh = new Mesh(new RingGeometry(inner, 1, 160, 1), additive(fragment, uvVertex, uniform({ uAlpha: { value: 0 }, uInner: { value: inner } })))
      mesh.rotation.x = -Math.PI / 2
      return mesh
    }
    this.halo = flat(0.9, haloRingFragment)
    this.halo.position.set(point.x, point.y + 17 * s, point.z)
    this.haloEcho = flat(0.96, haloRingFragment)
    this.haloEcho.position.set(point.x, point.y + 15 * s, point.z)
    this.disc = flat(0.45, discFragment)
    this.disc.position.set(point.x, point.y + 3, point.z)
    const wall = new CylinderGeometry(1, 1, 1, 120, 1, true)
    wall.translate(0, 0.5, 0)
    this.dust = new Mesh(wall, new ShaderMaterial({ uniforms: uniform({ uAlpha: { value: 0 } }), vertexShader: uvVertex,
      fragmentShader: dustFragment, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false }))
    this.dust.position.set(point.x, point.y - 1, point.z)
    // A condensation collar round the stem, like the cloud ring a huge blast throws off.
    this.collar = new Mesh(new TorusGeometry(1, 0.06, 8, 96), new ShaderMaterial({ uniforms: { uAlpha: { value: 0 } },
      vertexShader: uvVertex, fragmentShader: `uniform float uAlpha; void main() { gl_FragColor = vec4(vec3(1.0, .97, .95), uAlpha); }`,
      transparent: true, depthWrite: false, toneMapped: false }))
    this.collar.rotation.x = -Math.PI / 2
    this.shocks = [[0, 64], [0.12, 46], [0.3, 32]].map(([delay, reach]) => {
      const alpha = { value: 0 }
      const ring = new Mesh(new RingGeometry(0.86, 1, 128), additive(shockFragment, uvVertex, { uAlpha: alpha }))
      ring.rotation.x = -Math.PI / 2
      ring.position.set(point.x, point.y + 0.6, point.z)
      return { mesh: ring, delay, reach: reach * s, alpha }
    })
    this.glare = new Mesh(new PlaneGeometry(1, 1), additive(glareFragment, uvVertex, this.uniforms))
    this.glare.position.set(point.x, point.y + 6, point.z)
    ;(this.glare.material as ShaderMaterial).depthTest = false
    this.debris = new InstancedMesh(new IcosahedronGeometry(1, 0), new MeshLambertMaterial({ color: 0x2b2421,
      emissive: 0xff5a1a, emissiveIntensity: 2.5, flatShading: true }), debrisCount)
    this.debris.instanceMatrix.setUsage(DynamicDrawUsage)
    for (let n = 0; n < debrisCount; n++) {
      const a = Math.random() * tau, up = 0.35 + Math.random() * 0.65, speed = (22 + Math.random() * 48) * s
      const out = Math.sqrt(1 - up * up)
      this.chunks.push({ position: new Vector3(point.x + Math.cos(a) * 2, point.y + 1, point.z + Math.sin(a) * 2),
        velocity: new Vector3(Math.cos(a) * out * speed, up * speed, Math.sin(a) * out * speed),
        spin: new Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8), size: 0.3 + Math.random() * 1.1,
        life: 2.6 + Math.random() * 1.6 })
    }
    this.group.add(this.capSmoke, this.stemSmoke, this.fireball, this.cap, this.stem, this.beam, this.pressure, this.disc,
      this.halo, this.haloEcho, this.dust, this.collar, this.glare, this.lightning.mesh, this.debris, ...this.shocks.map(shock => shock.mesh))
    this.group.traverse(node => {
      node.frustumCulled = false
      node.renderOrder = overEclipse + (node === this.glare ? 5 : node === this.capSmoke || node === this.stemSmoke ? -1 : 0)
    })
    scene.add(this.group)
    const { sparkles, glitter } = effects
    const center = vec(point.x, point.y + 3, point.z)
    sparkles.burst(center, { count: 420 * s, radius: 3, speed: [10, 46], hue: 0.08, hueJitter: 0.06, saturation: 0.85,
      size: [0.35, 0.9], life: [0.9, 2.6], gravity: 9, drag: 1.1 })
    sparkles.burst(center, { count: 160 * s, radius: 2, speed: [6, 30], hue: 0.0, hueJitter: 0.03, saturation: 0.9,
      size: [0.5, 1.2], life: [1.2, 3], gravity: 4, drag: 1.4, shape: 'up' })
    sparkles.burst(vec(point.x, point.y + 0.5, point.z), { count: 200 * s, radius: 1, speed: [18, 40], hue: 0.06,
      saturation: 0.7, size: [0.3, 0.7], life: [0.5, 1.2], gravity: 1, drag: 2.2, shape: 'ring' })
    // The glitz: a flat storm of flares and confetti blown out between the disc and the halo...
    for (let n = 0; n < 520 * s; n++) {
      const a = Math.random() * tau, speed = (30 + Math.random() * 75) * s, flare = Math.random() < 0.55
      glitter.emit(vec(point.x + Math.cos(a) * 3, point.y + 3 + Math.random() * 14 * s, point.z + Math.sin(a) * 3),
        vec(Math.cos(a) * speed, (Math.random() - 0.5) * 4, Math.sin(a) * speed),
        flare ? { kind: 'flare', size: [2.5, 9 * s], life: [1.2, 3.2], drag: 1.5 }
          : { kind: 'confetti', size: [1.6, 3.6 * s], life: [1.4, 3.4], drag: 1.4, spin: 0.5 })
    }
    // ...and a fountain of them up the column.
    for (let n = 0; n < 140 * s; n++) {
      const a = Math.random() * tau, out = Math.random() * 12
      glitter.emit(vec(point.x, point.y + 4, point.z), vec(Math.cos(a) * out, (25 + Math.random() * 60) * s, Math.sin(a) * out),
        Math.random() < 0.6 ? { kind: 'flare', size: [2, 6], life: [1, 2.6], drag: 1.1, gravity: 4 }
          : { kind: 'confetti', size: [1.4, 3], life: [1.2, 2.8], drag: 1, gravity: 4 })
    }
  }

  /** False once it has burned out. */
  update(elapsed: number, time: number, camera: Camera) {
    this.age += elapsed
    const t = this.age, s = this.scale, R = this.radius, { point } = this
    const { sparkles, glitter } = this.effects
    camera.getWorldPosition(this.eye)
    this.uniforms.uTime.value = this.smokeUniforms.uTime.value = time
    this.uniforms.uAge.value = Math.min(1, t / 3.4)
    this.uniforms.uAlpha.value = Math.max(0, 1 - Math.pow(t / 3.8, 1.6))
    // The fireball blooms almost instantly, then lifts off the ground as the mushroom forms.
    const bloom = R * 1.55 * s * (1 - Math.exp(-t * 9)) + t * 2
    this.fireball.scale.setScalar(bloom)
    this.fireball.position.set(point.x, point.y + 2 + Math.max(0, t - 0.5) * 5, point.z)
    const k = Math.max(0, t - 0.3)
    const capHeight = (10 + 58 * ease(k / 3.2) + k * 1.5) * s
    const capWidth = R * s * (1 + 1.4 * ease(k / 2.2)) + k * 0.8
    this.cap.visible = this.stem.visible = k > 0
    this.cap.scale.set(capWidth, capWidth * 0.5, capWidth)
    this.cap.position.set(point.x, point.y + capHeight, point.z)
    const stemWidth = R * 0.4 * s * (1 + 0.25 * k)
    this.stem.scale.set(stemWidth, capHeight * 0.55, stemWidth)
    this.stem.position.set(point.x, point.y + capHeight * 0.45, point.z)
    // Soot takes over from the fire and lingers.
    this.smokeUniforms.uAlpha.value = envelope(t - 0.9, 1.4, 3.2, 3)
    this.smokeUniforms.uLit.value = Math.max(0, 1 - t / 4)
    this.smokeUniforms.uAge.value = Math.min(1, t / 6)
    this.capSmoke.scale.copy(this.cap.scale).multiplyScalar(1.08)
    this.capSmoke.position.copy(this.cap.position)
    this.stemSmoke.scale.copy(this.stem.scale).multiply(new Vector3(1.15, 1.05, 1.15))
    this.stemSmoke.position.copy(this.stem.position)
    this.collar.position.set(point.x, point.y + capHeight * 0.55, point.z)
    this.collar.scale.setScalar(R * s * (0.9 + 2.4 * ease((t - 0.5) / 2.2)))
    ;(this.collar.material as ShaderMaterial).uniforms.uAlpha.value = envelope(t - 0.5, 0.4, 0.6, 1.6) * 0.45
    // The sky beam slams down and thins out in half a second.
    const beam = Math.max(0, 1 - t / 0.55)
    this.beam.visible = beam > 0
    this.beam.scale.set(orbitalBarrage.hole * (0.4 + beam * 1.2), 400, orbitalBarrage.hole * (0.4 + beam * 1.2))
    this.uniforms.uStrength.value = beam * 2.4
    const pressure = Math.min(1, t / 0.7)
    this.pressure.visible = pressure < 1
    this.pressure.scale.setScalar(Math.max(0.1, 130 * s * ease(pressure)))
    ;(this.pressure.material as ShaderMaterial).uniforms.uAlpha.value = Math.pow(1 - pressure, 2) * 1.5
    // The halo races out over a molten disc, holds a beat and fades.
    const spread = ease(t / 1.3)
    const haloLevel = envelope(t, 0.08, 2.2, 1.8)
    this.halo.scale.setScalar(Math.max(0.1, 72 * s * spread))
    this.haloEcho.scale.setScalar(Math.max(0.1, 80 * s * ease((t - 0.15) / 1.5)))
    ;(this.halo.material as ShaderMaterial).uniforms.uAlpha.value = haloLevel * 1.6
    ;(this.haloEcho.material as ShaderMaterial).uniforms.uAlpha.value = envelope(t - 0.15, 0.1, 1.6, 1.6) * 0.8
    this.disc.scale.setScalar(Math.max(0.1, 64 * s * spread))
    ;(this.disc.material as ShaderMaterial).uniforms.uAlpha.value = envelope(t, 0.1, 1.6, 2)
    const front = 64 * s * spread
    // Rainbow lightning crackles between disc and halo all round the front.
    if (t < 3 && t - this.lastBolt > 0.05) {
      this.lastBolt = t
      const pairs: [Vec3, Vec3][] = []
      for (let n = 0; n < 16; n++) {
        const a = Math.random() * tau, r = front * (0.55 + Math.random() * 0.45)
        const x = point.x + Math.cos(a) * r, z = point.z + Math.sin(a) * r
        pairs.push([vec(x, point.y + 17 * s, z), vec(x + (Math.random() - 0.5) * 3, point.y + 3, z + (Math.random() - 0.5) * 3)])
      }
      this.lightning.draw(pairs, this.eye, 0.35, haloLevel * 1.8, glitzBolt(0.15))
    }
    this.lightning.mesh.visible = t < 3
    // Fresh glitz keeps blooming along the front while the halo burns.
    this.storm += elapsed * (t < 2.4 ? 260 * s : 0)
    for (; this.storm >= 1; this.storm--) {
      const a = Math.random() * tau, r = front * (0.7 + Math.random() * 0.35)
      glitter.emit(vec(point.x + Math.cos(a) * r, point.y + 3 + Math.random() * 14 * s, point.z + Math.sin(a) * r),
        vec(Math.cos(a) * 4, Math.random() * 3, Math.sin(a) * 4),
        Math.random() < 0.6 ? { kind: 'flare', size: [2, 7 * s], life: [0.4, 1.1], drag: 1 }
          : { kind: 'confetti', size: [1.4, 3 * s], life: [0.6, 1.3], drag: 1, spin: 0.6 })
    }
    const dust = ease(t / 2.6)
    this.dust.scale.set(Math.max(0.1, 150 * s * dust), 16 * s * (1 - dust * 0.6), Math.max(0.1, 150 * s * dust))
    ;(this.dust.material as ShaderMaterial).uniforms.uAlpha.value = envelope(t - 0.1, 0.2, 1.2, 2.2) * 0.85
    for (const shock of this.shocks) {
      const age = t - shock.delay
      const progress = Math.max(0, Math.min(1, age / 1.0))
      shock.mesh.visible = age > 0 && progress < 1
      shock.mesh.scale.setScalar(Math.max(0.01, shock.reach * (1 - Math.pow(1 - progress, 3))))
      shock.alpha.value = (1 - progress) * 1.6
    }
    const glare = Math.max(0, 1 - t / 0.6)
    this.glare.visible = glare > 0
    this.glare.quaternion.copy(camera.quaternion)
    this.glare.scale.setScalar(160 * s * (0.6 + glare * 0.6))
    ;(this.glare.material as ShaderMaterial).uniforms.uAlpha.value = glare * glare * 2.4
    // Rock: thrown out glowing, tumbling, trailing fire, shrinking away as it comes down.
    const material = this.debris.material as MeshLambertMaterial
    material.emissiveIntensity = 0.15 + 2.5 * Math.max(0, 1 - t / 2.2)
    for (const [index, chunk] of this.chunks.entries()) {
      chunk.velocity.y -= 30 * elapsed
      chunk.position.addScaledVector(chunk.velocity, elapsed)
      const shrink = Math.max(0, Math.min(1, (chunk.life - t) / 0.6))
      this.rock.position.copy(chunk.position)
      this.rock.rotation.set(chunk.spin.x * t, chunk.spin.y * t, chunk.spin.z * t)
      this.rock.scale.setScalar(chunk.size * shrink * s + 1e-4)
      this.rock.updateMatrix()
      this.debris.setMatrixAt(index, this.rock.matrix)
      if (shrink > 0 && t < 2.2 && index % 3 === Math.floor(t * 60) % 3) {
        sparkles.emit(chunk.position, vec(0, 1, 0), { hue: 0.05, hueJitter: 0.03, saturation: 0.9, size: [0.3, 0.7],
          life: [0.3, 0.8], gravity: -1, drag: 2, twinkle: 0 })
      }
    }
    this.debris.instanceMatrix.needsUpdate = true
    // Embers keep drifting up out of the shaft for a while.
    this.embers += elapsed * (t < 5 ? 90 : 0)
    for (; this.embers >= 1; this.embers--) {
      const a = Math.random() * tau, r = Math.random() * orbitalBarrage.hole
      sparkles.emit(vec(point.x + Math.cos(a) * r, point.y - 1 + Math.random() * 3, point.z + Math.sin(a) * r),
        vec((Math.random() - 0.5) * 2, 6 + Math.random() * 10, (Math.random() - 0.5) * 2),
        { hue: 0.04, hueJitter: 0.04, saturation: 0.9, size: [0.25, 0.6], life: [1.2, 2.8], gravity: -1, drag: 0.6, twinkle: 10 })
    }
    if (t < 9.5) return true
    this.dispose()
    return false
  }

  dispose() {
    this.group.removeFromParent()
    const seen = new Set<unknown>()
    this.group.traverse(node => {
      if (!(node instanceof Mesh)) return
      for (const item of [node.geometry, node.material]) {
        if (seen.has(item)) continue
        seen.add(item)
        ;(item as { dispose(): void }).dispose()
      }
    })
  }
}

// ---------------------------------------------------------------- Holes

const wallVertex = /* glsl */ `
  attribute vec2 wall;
  varying vec2 vWall;
  varying vec3 vWorld;
  void main() {
    vWall = wall;
    vWorld = position;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`

const wallFragment = /* glsl */ `
  uniform float uTime, uBorn;
  varying vec2 vWall;
  varying vec3 vWorld;
  ${hueGLSL}
  uniform vec2 uSelf;
  ${holeGLSL}
  void main() {
    // Ground another shaft burned away is gone: overlapping shafts open into one hole.
    if (burnedAwayBesides(vWorld, uSelf)) discard;
    float depth = vWall.y;
    float strata = noise(vec2(vWall.x * 9.0, vWorld.y * .9)) * .6 + noise(vec2(vWall.x * 30.0, vWorld.y * 3.0)) * .4;
    vec3 rock = mix(vec3(.13, .09, .08), vec3(.34, .25, .2), strata) * mix(1.0, .25, smoothstep(.0, 1.0, depth));
    float age = max(0.0, uTime - uBorn);
    float cool = exp(-age / 22.0) * .85 + .15;
    float cracks = smoothstep(.66, .74, noise(vec2(vWall.x * 22.0, vWorld.y * 1.6 - age * .05)));
    float lip = 1.0 - smoothstep(.0, .09, depth);
    float heat = clamp(lip * (.3 + cracks * .9) * cool + cracks * (1.0 - smoothstep(.1, .5, depth)) * .3 * cool, 0.0, 1.0);
    vec3 glow = mix(vec3(.8, .1, .02), vec3(1.0, .55, .15), heat) * heat * 1.5;
    gl_FragColor = vec4(rock + glow, 1.0);
  }
`

const lipFragment = /* glsl */ `
  uniform float uTime, uBorn;
  varying vec2 vWall;
  varying vec3 vWorld;
  ${hueGLSL}
  uniform vec2 uSelf;
  ${holeGLSL}
  void main() {
    // Ground another shaft burned away is gone: overlapping shafts open into one hole.
    if (burnedAwayBesides(vWorld, uSelf)) discard;
    float out_ = vWall.y;
    float age = max(0.0, uTime - uBorn);
    float cool = exp(-age / 18.0) * .8 + .2;
    float breakup = noise(vWorld.xz * 1.3) * .6 + noise(vWorld.xz * 4.0) * .4;
    float lava = (1.0 - smoothstep(.0, .16 + breakup * .12, out_)) * cool;
    float scorch = (1.0 - smoothstep(.15, 1.0, out_ + breakup * .25)) * .85;
    vec3 color = mix(vec3(.05, .03, .025), vec3(1.0, .4, .06) * 2.0, lava);
    color += vec3(1.0, .25, .05) * smoothstep(.7, .9, breakup) * (1.0 - out_) * cool * .8;
    gl_FragColor = vec4(color, max(lava, scorch));
  }
`

function holeRim(hole: TerrainHole, top: (x: number, z: number) => number, born: number, time: { value: number }) {
  const segments = 96
  const bottom = -34
  const wallPositions: number[] = [], wallCoords: number[] = [], wallIndex: number[] = []
  const lipPositions: number[] = [], lipCoords: number[] = [], lipIndex: number[] = []
  const seed = (hole.x * 12.9898 + hole.z * 78.233) % 6.2832
  const edge = (a: number) => hole.radius + Math.sin(a * 7 + seed) * 0.22 + Math.sin(a * 13 + seed * 2.3) * 0.14 + Math.sin(a * 23 - seed) * 0.07
  const lipRadii = [-0.45, 0, 0.5, 1.3, 2.6, 4.2, hole.radius * 0.95]
  for (let step = 0; step <= segments; step++) {
    const a = step / segments * tau
    const r = edge(a)
    const x = hole.x + Math.cos(a) * r, z = hole.z + Math.sin(a) * r
    const y = top(x, z)
    const levels = [y + 0.05, y - 1.5, y - 5, (y + bottom) / 2, bottom]
    for (const [index, level] of levels.entries()) {
      // Walls lean in a touch and get rougher with depth.
      const inset = index === 0 ? 0 : 0.15 + Math.sin(a * 17 + index * 3 + seed) * 0.25 * index
      wallPositions.push(hole.x + Math.cos(a) * (r - inset), level, hole.z + Math.sin(a) * (r - inset))
      wallCoords.push(step / segments, (y + 0.05 - level) / (y + 0.05 - bottom))
    }
    for (const [index, extra] of lipRadii.entries()) {
      const rr = r + extra
      const lx = hole.x + Math.cos(a) * rr, lz = hole.z + Math.sin(a) * rr
      lipPositions.push(lx, (index === 0 ? y : top(lx, lz)) + 0.06, lz)
      lipCoords.push(step / segments, Math.max(0, extra + 0.45) / (lipRadii[lipRadii.length - 1] + 0.45))
    }
  }
  const quads = (indices: number[], rows: number) => {
    for (let step = 0; step < segments; step++) {
      for (let row = 0; row < rows - 1; row++) {
        const a = step * rows + row, b = (step + 1) * rows + row
        indices.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
  }
  quads(wallIndex, 5)
  quads(lipIndex, lipRadii.length)
  const build = (positions: number[], coords: number[], index: number[]) => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('wall', new BufferAttribute(new Float32Array(coords), 2))
    geometry.setIndex(index)
    return geometry
  }
  const uniforms = { uTime: time, uBorn: { value: born }, uSelf: { value: new Vector2(hole.x, hole.z) }, ...holeUniforms }
  const wall = new Mesh(build(wallPositions, wallCoords, wallIndex),
    new ShaderMaterial({ uniforms, vertexShader: wallVertex, fragmentShader: wallFragment, side: DoubleSide, toneMapped: false }))
  const lip = new Mesh(build(lipPositions, lipCoords, lipIndex), new ShaderMaterial({ uniforms, vertexShader: wallVertex,
    fragmentShader: lipFragment, transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }))
  lip.renderOrder = 5
  const group = new Group()
  group.add(wall, lip)
  group.traverse(node => { node.frustumCulled = false })
  return group
}

// ---------------------------------------------------------------- Eclipse

const eclipseVertex = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

/**
 * Composited as color + world * alpha: alpha darkens the world, color adds light. Outside the reveal the world
 * sits in near-black; the wavefront is a band of rainbow and inside it the colors wash back in.
 */
const eclipseFragment = /* glsl */ `
  uniform float uDark, uReveal, uWash, uAspect, uTime, uFlash, uHeat;
  uniform vec2 uCenter;
  varying vec2 vNdc;
  ${hueGLSL}
  void main() {
    vec2 d = (vNdc - uCenter) * vec2(uAspect, 1.0);
    float r = length(d);
    float angle = atan(d.y, d.x);
    float ragged = uReveal + (noise(vec2(angle * 3.0, uTime * 2.0)) - .5) * .12 * min(1.0, uReveal);
    float inside = uReveal > 0.0 ? 1.0 - smoothstep(ragged - .18, ragged, r) : 0.0;
    float vignette = smoothstep(.5, 1.8, length(vNdc * vec2(uAspect, 1.0)));
    float dark = uDark * (1.0 - inside);
    float keep = mix(1.0, .045 * (1.0 - vignette * .7), dark);
    float band = uReveal > 0.0 ? exp(-pow((r - ragged) * 6.0, 2.0)) * uWash : 0.0;
    vec3 rainbow = hue(fract(angle / 6.2832 + r * .35 - uTime * .6));
    vec3 wash = hue(fract(r * .5 - uTime * .4 + angle / 6.2832 * 2.0)) * inside * uWash * .16;
    vec3 night = vec3(.03, .004, .02) * dark;
    vec3 color = rainbow * band * 1.4 + wash + night;
    // The blast's flash: a beat of white, then the sky burns orange and fades.
    color = color * (1.0 - uFlash) + vec3(1.0, .95, .92) * uFlash + vec3(1.0, .4, .12) * uHeat * .3;
    gl_FragColor = vec4(color, keep * (1.0 - uFlash * .85));
  }
`

/** The screen darkens as the first beam of a barrage comes down; the explosion brings the color back in a rainbow wave. */
class Eclipse {
  private readonly mesh: Mesh
  private readonly uniforms = { uDark: { value: 0 }, uReveal: { value: -1 }, uWash: { value: 0 }, uAspect: { value: 1 },
    uTime: { value: 0 }, uCenter: { value: new Vector2() }, uFlash: { value: 0 }, uHeat: { value: 0 } }
  private flashed?: { age: number; strength: number }
  private darkening?: { from: number; until: number; point: Vec3 }
  private reveal?: { age: number; point: Vec3 }

  constructor(scene: Scene) {
    const material = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: eclipseVertex, fragmentShader: eclipseFragment,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, blending: CustomBlending,
      blendEquation: AddEquation, blendSrc: OneFactor, blendDst: SrcAlphaFactor })
    this.mesh = new Mesh(new PlaneGeometry(2, 2), material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = eclipseOrder
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  /** The beam is on its way down; the world is black by `impactIn` seconds from now. */
  darken(point: Vec3, impactIn: number) {
    this.darkening = { from: 0, until: Math.max(0.15, impactIn), point }
    this.reveal = undefined
  }

  /** The blast lands: color rushes back out from it. */
  restore(point: Vec3) {
    this.darkening = undefined
    this.reveal = { age: 0, point }
  }

  /** A blast's flash: a brief white-out under the glitz, then an orange afterglow. */
  flash(strength: number) {
    this.flashed = { age: 0, strength }
  }

  get dark() { return Boolean(this.darkening) }

  update(elapsed: number, time: number, camera: Camera, aspect: number) {
    this.uniforms.uTime.value = time
    this.uniforms.uAspect.value = aspect
    let dark = 0, reveal = -1, wash = 0, point: Vec3 | undefined
    if (this.darkening) {
      const state = this.darkening
      state.from += elapsed
      dark = Math.min(1, state.from / Math.min(0.22, state.until * 0.4))
      point = state.point
      // A missed impact event never leaves the arena black.
      if (state.from > state.until + 0.6) this.restore(state.point)
    }
    if (this.reveal) {
      const state = this.reveal
      state.age += elapsed
      point = state.point
      dark = 1
      reveal = 0.05 + Math.pow(state.age / 0.75, 1.4) * 3.2
      wash = Math.max(0, 1 - state.age / 1.6)
      if (state.age > 1.6) this.reveal = undefined
    }
    let flash = 0, heat = 0
    if (this.flashed) {
      const state = this.flashed
      state.age += elapsed
      flash = state.strength * (state.age < 0.05 ? 1 : Math.exp(-(state.age - 0.05) * 11))
      heat = state.strength * Math.exp(-state.age * 1.3)
      if (state.age > 3) this.flashed = undefined
    }
    this.uniforms.uFlash.value = flash
    this.uniforms.uHeat.value = heat
    this.mesh.visible = Boolean(point) || heat > 0.004
    if (!point) {
      this.uniforms.uDark.value = 0
      this.uniforms.uReveal.value = -1
      this.uniforms.uWash.value = 0
      return
    }
    const screen = new Vector3(point.x, point.y + 4, point.z).project(camera)
    // Behind the camera the wave rolls in from the middle of the screen.
    if (screen.z > 1) screen.set(0, 0, 0)
    this.uniforms.uCenter.value.set(Math.max(-1.4, Math.min(1.4, screen.x)), Math.max(-1.4, Math.min(1.4, screen.y)))
    this.uniforms.uDark.value = dark
    this.uniforms.uReveal.value = reveal
    this.uniforms.uWash.value = wash
  }

  clear() {
    this.darkening = this.reveal = this.flashed = undefined
    this.mesh.visible = false
  }
}

/** Drawn after the world; the beams and blasts draw over it and stay lit in the dark. */
const eclipseOrder = 100
const overEclipse = eclipseOrder + 10

// ---------------------------------------------------------------- The view

export interface OrbitalFrame {
  prism?: PrismState
  strikes: readonly StrikeState[]
  holes: readonly TerrainHole[]
  /** Pilots holding a barrage glitter red and gold so everyone knows whom to hunt. */
  holders: readonly Vec3[]
  /** Where the local holder's crosshair would call a strike. */
  preview?: Vec3
}

/** What the barrage sounds like: the reversed blast swelling as the beam falls, and each blast with its music. */
export interface OrbitalCues {
  descent(point: Vec3, impactIn: number): void
  boom(point: Vec3, first: boolean): void
}

export class OrbitalView {
  private readonly prism: PrismView
  private readonly marks = new Map<string, StrikeMark>()
  private preview?: StrikeMark
  private readonly blasts: Blast[] = []
  private readonly rims: { hole: TerrainHole; group: Group }[] = []
  private readonly rimTime = { value: 0 }
  private readonly field?: StageHeightfield
  private readonly eclipse: Eclipse
  private readonly glitter: Glitter
  private readonly effects: Effects
  /** Local clock time each mark's strike lands. */
  private readonly impacts = new Map<string, number>()
  /** Blasts until this time belong to the same barrage: no new blackout, a lighter BRAAAM. */
  private barrageUntil = -Infinity
  private time = 0
  private aura = 0
  private readonly eye = new Vector3()

  constructor(private readonly scene: Scene, private readonly sparkles: Sparkles, map: ArenaMap,
    private readonly terrain: () => RAPIER.World, private readonly cues: OrbitalCues) {
    this.prism = new PrismView(scene, sparkles)
    this.eclipse = new Eclipse(scene)
    this.glitter = new Glitter(scene)
    this.effects = { sparkles, glitter: this.glitter }
    this.field = map.solids.find((solid): solid is StageHeightfield => 'heights' in solid)
  }

  private ground = (x: number, z: number, from: number) => {
    const hit = stageSurface(this.terrain(), vec(x, from, z), down, from + 60, false)
    return hit ? from - hit.timeOfImpact : undefined
  }

  /** The ground before any strike, for the rim of a fresh shaft. */
  private authoredGround = (x: number, z: number) =>
    (this.field && sampleHeightfield(this.field, x, z)) ?? this.ground(x, z, 60) ?? 0

  update(frame: OrbitalFrame, elapsed: number, camera: Camera) {
    this.time += elapsed
    const time = this.time
    this.rimTime.value = time
    this.prism.update(frame.prism, elapsed, time, camera, point => this.ground(point.x, point.z, point.y))

    const live = new Set<string>()
    for (const strike of frame.strikes) {
      live.add(strike.id)
      let mark = this.marks.get(strike.id)
      if (!mark) {
        mark = new StrikeMark(this.scene, strike.position, strike.radius, strike.hole, this.ground, this.effects)
        this.marks.set(strike.id, mark)
        this.impacts.set(strike.id, time + Math.max(0, strike.delay - strike.time))
        this.sparkles.burst(vec(strike.position.x, strike.position.y + 30, strike.position.z), { count: 80, radius: strike.radius,
          speed: [1, 4], hue: 0.02, saturation: 0.85, size: [0.4, 0.9], life: [0.6, 1.6], gravity: 6, shape: 'ring' })
      }
      const remaining = (this.impacts.get(strike.id) ?? time) - time
      mark.update(time, Math.min(1, 1 - remaining / strike.delay), remaining, camera.getWorldPosition(this.eye))
      // The first beam of a barrage puts the whole world in the dark as it comes down.
      if (remaining <= beamDescent && remaining > 0 && !this.eclipse.dark && time > this.barrageUntil) {
        this.barrageUntil = time + remaining + 1
        this.eclipse.darken(strike.position, remaining)
        this.cues.descent(strike.position, remaining)
      }
    }
    for (const [id, mark] of this.marks) {
      if (live.has(id)) continue
      // A strike leaves the snapshot when it lands: its circles burst as the blast goes off.
      mark.dispose(true)
      this.marks.delete(id)
      this.impacts.delete(id)
    }
    this.eclipse.update(elapsed, time, camera, 'aspect' in camera ? camera.aspect as number : 16 / 9)
    this.glitter.update(elapsed)

    if (frame.preview) {
      if (!this.preview || length(minus(this.preview.point, frame.preview)) > 0.6) {
        this.preview?.dispose()
        this.preview = new StrikeMark(this.scene, frame.preview, orbitalBarrage.core.radius, orbitalBarrage.hole, this.ground)
      }
      this.preview.update(time, 0)
    } else if (this.preview) {
      this.preview.dispose()
      this.preview = undefined
    }

    for (let index = this.blasts.length - 1; index >= 0; index--) {
      if (!this.blasts[index].update(elapsed, time, camera)) this.blasts.splice(index, 1)
    }

    // A round reset restores the island; otherwise holes only accumulate.
    if (frame.holes.length < this.rims.length) {
      for (const rim of this.rims.splice(0)) this.disposeGroup(rim.group)
    }
    for (const hole of frame.holes.slice(this.rims.length)) {
      const group = holeRim(hole, this.authoredGround, time, this.rimTime)
      this.scene.add(group)
      this.rims.push({ hole, group })
      this.sparkles.burst(vec(hole.x, this.authoredGround(hole.x, hole.z) + 0.5, hole.z), { count: 160, radius: hole.radius,
        speed: [2, 9], hue: 0.05, hueJitter: 0.04, saturation: 0.9, size: [0.3, 0.7], life: [1, 2.5], gravity: -0.5, shape: 'up' })
    }

    this.aura += elapsed * 22
    for (; this.aura >= 1; this.aura--) {
      for (const holder of frame.holders) {
        const a = Math.random() * tau
        this.sparkles.emit(vec(holder.x + Math.cos(a) * 0.55, holder.y + 0.4 + Math.random() * 1.4, holder.z + Math.sin(a) * 0.55),
          vec(Math.cos(a) * 0.4, 1.2 + Math.random(), Math.sin(a) * 0.4),
          { hue: Math.random() < 0.6 ? 0.0 : 0.12, saturation: 0.85, size: [0.14, 0.3], life: [0.5, 1], gravity: 0, drag: 1 })
      }
    }
  }

  /** The strike landing: the full Explosion. The first of a barrage is the biggest and brings the music in. */
  impact(point: Vec3, radius: number) {
    // The first blast brings the color back and the music; the rest of the barrage hits under it.
    const first = this.eclipse.dark || this.time > this.barrageUntil
    this.blasts.push(new Blast(this.scene, point, radius, this.effects, first))
    if (this.eclipse.dark) this.eclipse.restore(point)
    this.eclipse.flash(first ? 0.9 : 0.4)
    this.barrageUntil = this.time + 6
    this.cues.boom(point, first)
  }

  /** The Prism breaking into a storm of rainbow glints. */
  shatter(point: Vec3) {
    const at = this.prism.position ? vec(this.prism.position.x, this.prism.position.y, this.prism.position.z) : point
    this.sparkles.burst(at, { count: 360, radius: prismRules.radius, speed: [6, 26], hue: 'rainbow', size: [0.35, 0.9],
      life: [0.8, 2.2], gravity: 3, drag: 1.3 })
    this.sparkles.burst(at, { count: 120, radius: 0.5, speed: [16, 34], hue: 0.15, saturation: 0.1, size: [0.5, 1.1],
      life: [0.3, 0.8], gravity: 0, drag: 3, twinkle: 40, shape: 'ring' })
  }

  /** Sparkles trail the Prism down from the sky as it arrives. */
  arrive(point: Vec3) {
    this.sparkles.burst(point, { count: 140, radius: 2, speed: [2, 10], hue: 'rainbow', size: [0.3, 0.7], life: [1, 2.4], gravity: 1 })
  }

  clear() {
    for (const mark of this.marks.values()) mark.dispose()
    this.marks.clear()
    this.impacts.clear()
    this.eclipse.clear()
    this.barrageUntil = -Infinity
    this.preview?.dispose()
    this.preview = undefined
    for (const blast of this.blasts.splice(0)) blast.dispose()
    for (const rim of this.rims.splice(0)) this.disposeGroup(rim.group)
    this.sparkles.clear()
    this.glitter.clear()
  }

  private disposeGroup(group: Group) {
    group.removeFromParent()
    group.traverse(node => {
      if (node instanceof Mesh) {
        node.geometry.dispose()
        ;(node.material as ShaderMaterial).dispose()
      }
    })
  }
}

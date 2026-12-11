import {
  AdditiveBlending, CircleGeometry, DoubleSide, DynamicDrawUsage, Euler, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh,
  Matrix4, Mesh, Quaternion, ShaderMaterial, SphereGeometry, Vector3, type BufferGeometry, type Camera, type Scene,
} from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { meteorEvent, meteorFlights, type MeteorSize } from '../../packages/content/match/meteor'
import { meteorPosition, type MeteorSequence, type MeteorStrike } from '../../packages/shared/match/meteor-event'
import { seededRandom } from '../../packages/shared/match/random'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { Quality } from './environment/palette'
import type { ExplosionKind } from './explosion-presets'
import { SmokeWake, type WakeStyle } from './rocket-wake-view'

export interface MeteorHooks {
  explode(kind: ExplosionKind, point: Vec3, radius: number, key: string): void
  /** Flash and kick for a landed strike. Returns how hard it should shake this viewer, 0 when out of reach. */
  impact(point: Vec3, size: MeteorSize): number
  fall(point: Vec3, size: MeteorSize): void
  warn(seconds: number): void
}

const blastKind: Record<MeteorSize, ExplosionKind> = { small: 'meteorSmall', large: 'meteorLarge', giant: 'meteorGiant' }
/** Seconds a ground circle shows before its meteor is even launched, so every circle reads for at least two seconds. */
const forewarn: Record<MeteorSize, number> = { small: 0.9, large: 0.5, giant: 0 }
const domeTime: Record<MeteorSize, number> = { small: 0.85, large: 1.3, giant: 2.8 }
const scorchTime: Record<MeteorSize, number> = { small: 9, large: 14, giant: 32 }
/**
 * Impact shake, after Sakurai: one shake at a time, biggest on the first frame, a few swings along the force
 * (meteors fall, so the view bobs vertically), then done. Heavier strikes swing slower and ring a little longer.
 */
const quakeShape: Record<MeteorSize, { duration: number; swings: number }> = {
  small: { duration: .16, swings: 13 }, large: { duration: .28, swings: 11 }, giant: { duration: .7, swings: 8 },
}
const chunks: Record<MeteorSize, number> = { small: 7, large: 14, giant: 44 }
const up = new Vector3(0, 1, 0)

// Soot, not exhaust: warm gray tops over brown-black shadows, hot only right behind the rock.
const soot = { lit: 0xd8c4b4, shade: 0x7a6260, deep: 0x3d2c30, hot: 0xff7a2a }
const meteorWake: WakeStyle = {
  capacity: 2.2, spacing: 2.6, interval: Infinity, life: [2.2, 3.4], size: [1.05, 1.7], stretch: [1.8, 2.6], relax: 1.1,
  girth: 1, drift: { side: 1.6, rise: 0.9, back: 2.2 }, shear: 0.9, lean: 0.4, heat: 0.32, erosion: 0.35, fade: 0.32,
  tatter: 0.18, colors: soot,
}
const giantWake: WakeStyle = {
  capacity: 0.5, spacing: 7, interval: 0.09, life: [6, 9], size: [4.2, 6.4], stretch: [1.4, 1.9], relax: 1.05,
  girth: 1, drift: { side: 2.5, rise: 2.2, back: 3 }, shear: 1.2, lean: 0.3, heat: 0.45, erosion: 0.3, fade: 0.4,
  tatter: 0.12, colors: soot,
}

/** A lumpy rock: noise lumps plus a few shallow dents, keyed by position so seams stay closed. */
function rockGeometry(detail: number, seed: number) {
  const geometry = mergeVertices(new IcosahedronGeometry(1, detail).deleteAttribute('normal').deleteAttribute('uv'))
  const random = seededRandom(seed)
  const dents = Array.from({ length: 5 }, () => new Vector3(random() - .5, random() - .5, random() - .5).normalize())
  const position = geometry.getAttribute('position')
  const point = new Vector3()
  for (let index = 0; index < position.count; index++) {
    point.fromBufferAttribute(position, index).normalize()
    const lumps = Math.sin(point.x * 3.1 + seed) * Math.sin(point.y * 2.7 + seed * 2) * Math.sin(point.z * 3.3 + seed * 3)
    const dent = dents.reduce((sum, center) => sum + Math.max(0, point.dot(center) - .82) * 1.3, 0)
    point.multiplyScalar(.9 + lumps * .14 + Math.sin(point.x * 9 + point.z * 7) * .025 - dent)
    position.setXYZ(index, point.x, point.y * .88, point.z)
  }
  geometry.computeVertexNormals()
  return geometry
}

const noise = /* glsl */ `
  vec3 hash3(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
    return fract(sin(p) * 43758.5453);
  }
  // Distance to the nearest Voronoi cell wall: zero along cracks.
  float cracks(vec3 p) {
    vec3 cell = floor(p), local = fract(p);
    float first = 8., second = 8.;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 offset = vec3(x, y, z);
      vec3 d = offset + hash3(cell + offset) - local;
      float distance = dot(d, d);
      if (distance < first) { second = first; first = distance; } else if (distance < second) second = distance;
    }
    return sqrt(second) - sqrt(first);
  }
  float lumps(vec3 p) {
    return sin(p.x * 1.7 + sin(p.z * 2.3)) * sin(p.y * 2.1 + sin(p.x * 1.3)) * .5 + .5;
  }
`

/** Basalt crust split by glowing seams, white-hot on the face that leads the fall. */
function rockMaterial() {
  return new ShaderMaterial({
    name: 'Meteor rock',
    uniforms: { time: { value: 0 }, heading: { value: new Vector3(0, -1, 0) }, heat: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vLocal, vNormal, vWorld;
      void main() {
        vLocal = position;
        vec4 world = modelMatrix * vec4(position, 1.);
        vWorld = world.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, heat;
      uniform vec3 heading;
      varying vec3 vLocal, vNormal, vWorld;
      ${noise}
      void main() {
        vec3 n = normalize(vNormal);
        vec3 view = normalize(cameraPosition - vWorld);
        float seam = 1. - smoothstep(.02, .14, cracks(vLocal * 2.6));
        float fine = 1. - smoothstep(.0, .06, cracks(vLocal * 6.1 + 3.));
        float lead = smoothstep(-.1, .85, dot(n, heading));
        float shade = dot(n, normalize(vec3(.3, .8, .4))) * .5 + .5;
        vec3 crust = mix(vec3(.07, .04, .04), vec3(.26, .14, .1), shade * lumps(vLocal * 4.));
        float pulse = .8 + .2 * sin(time * 6. + vLocal.y * 5.);
        vec3 lava = mix(vec3(1., .22, .02), vec3(1.9, 1.25, .45), lead);
        vec3 color = mix(crust, lava * pulse, max(seam, fine * .7) * heat);
        color = mix(color, vec3(2.2, 1.6, .8), lead * lead * .85 * heat);
        float rim = pow(1. - max(dot(n, view), 0.), 2.5);
        color += vec3(1., .32, .05) * rim * heat * 1.2;
        gl_FragColor = vec4(color, 1.);
      }
    `,
  })
}

/** A burning teardrop around the rock, streaming back up its path. Local +y points up the trail. */
function shroudMaterial() {
  return new ShaderMaterial({
    name: 'Meteor fire',
    uniforms: { time: { value: 0 } },
    transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vLocal, vNormal, vView;
      void main() {
        vec3 p = position;
        float tail = max(p.y, 0.);
        p.y += tail * tail * 3.6;
        p.xz *= 1. - tail * .55;
        vLocal = p;
        vec4 world = modelMatrix * vec4(p, 1.);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec3 vLocal, vNormal, vView;
      void main() {
        float along = clamp(vLocal.y / 4.6, 0., 1.);
        float facing = abs(dot(normalize(vNormal), vView));
        float edge = pow(1. - facing, 1.3);
        float lick = sin(vLocal.y * 3.2 - time * 22. + sin(atan(vLocal.x, vLocal.z) * 5. + time * 3.) * 1.6) * .5 + .5;
        float body = (.35 + .65 * edge) * (1. - along) * (.55 + .45 * lick);
        vec3 color = mix(vec3(1.6, .95, .35), vec3(1., .18, .02), smoothstep(.0, .55, along + edge * .3));
        gl_FragColor = vec4(color * body * 1.25, 1.);
      }
    `,
  })
}

/** The landing circle: soft red fill, a hard rim, and a ring that closes in toward the impact. */
function warningMaterial() {
  return new ShaderMaterial({
    name: 'Meteor warning',
    uniforms: { progress: { value: 0 }, time: { value: 0 }, opacity: { value: 1 } },
    transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4,
    vertexShader: /* glsl */ `
      varying vec2 vPlane;
      void main() { vPlane = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }
    `,
    fragmentShader: /* glsl */ `
      uniform float progress, time, opacity;
      varying vec2 vPlane;
      void main() {
        float r = length(vPlane);
        float aa = fwidth(r) * 1.5;
        float rim = smoothstep(.93 - aa, .93, r) * (1. - smoothstep(1. - aa, 1., r));
        float closing = 1. - progress;
        float ring = smoothstep(closing - .05 - aa, closing - .05, r) * (1. - smoothstep(closing - aa, closing, r));
        float swept = smoothstep(closing - aa, closing, r) * step(r, 1.);
        float fill = (.16 + .2 * swept) * step(r, 1.);
        float flash = .75 + .25 * sin(time * (8. + progress * 18.));
        vec3 color = mix(vec3(1., .16, .06), vec3(1., .78, .25), max(rim, ring));
        float alpha = max(fill, max(rim, ring * .9) * flash);
        gl_FragColor = vec4(color * (1. + ring * .6), alpha * opacity);
      }
    `,
  })
}

/** The molten dome thrown up at impact: white-hot, then cooling and tearing away in clumps. */
function domeMaterial() {
  return new ShaderMaterial({
    name: 'Meteor dome',
    uniforms: { age: { value: 0 }, seed: { value: 0 } },
    transparent: true, depthWrite: false, toneMapped: false, side: DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vLocal, vNormal, vView;
      void main() {
        vLocal = position;
        vec4 world = modelMatrix * vec4(position, 1.);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float age, seed;
      varying vec3 vLocal, vNormal, vView;
      ${noise}
      void main() {
        float seam = cracks(vLocal * 3.4 + seed);
        float clump = lumps(vLocal * 5. + seed) * .6 + seam * .8;
        if (clump < age * 1.5 - .25) discard;
        float facing = abs(dot(normalize(vNormal), vView));
        float heat = 1. - smoothstep(.0, .75, age);
        vec3 hot = mix(vec3(1., .3, .03), vec3(2.2, 1.7, .9), heat);
        vec3 cool = vec3(.32, .07, .03);
        vec3 color = mix(cool, hot, smoothstep(.0, .25, seam) * (.35 + heat));
        color += vec3(1., .45, .1) * pow(1. - facing, 2.) * heat;
        gl_FragColor = vec4(color, .92 - age * .35);
      }
    `,
  })
}

/** A charred crater floor whose cracks glow and then cool. */
function scorchMaterial() {
  return new ShaderMaterial({
    name: 'Meteor scorch',
    uniforms: { age: { value: 0 }, seed: { value: 0 } },
    transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3,
    vertexShader: /* glsl */ `
      varying vec2 vPlane;
      void main() { vPlane = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }
    `,
    fragmentShader: /* glsl */ `
      uniform float age, seed;
      varying vec2 vPlane;
      ${noise}
      void main() {
        float r = length(vPlane);
        float ragged = r + (lumps(vec3(vPlane * 6., seed)) - .5) * .25;
        float char = 1. - smoothstep(.55, 1., ragged);
        if (char <= .0) discard;
        float seam = 1. - smoothstep(.0, .09, cracks(vec3(vPlane * 5., seed)));
        float glow = seam * exp(-age * 3.2) * (1. - smoothstep(.2, .85, r));
        vec3 color = mix(vec3(.05, .03, .03), vec3(1.7, .5, .08), glow);
        float fade = 1. - smoothstep(.65, 1., age);
        gl_FragColor = vec4(color, char * .88 * fade);
      }
    `,
  })
}

/** Flung rock chunks: one instanced batch, glowing hot until they cool on the ground. */
function chunkMaterial() {
  return new ShaderMaterial({
    name: 'Meteor chunks',
    vertexShader: /* glsl */ `
      attribute float heat;
      varying float vHeat;
      varying vec3 vNormal;
      void main() {
        vHeat = heat;
        mat4 transform = modelMatrix * instanceMatrix;
        vNormal = normalize(mat3(transform) * normal);
        gl_Position = projectionMatrix * viewMatrix * transform * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vHeat;
      varying vec3 vNormal;
      void main() {
        float shade = dot(normalize(vNormal), normalize(vec3(.3, .8, .4))) * .5 + .5;
        vec3 crust = mix(vec3(.08, .05, .05), vec3(.3, .17, .12), shade);
        gl_FragColor = vec4(mix(crust, vec3(1.6, .55, .1), vHeat * (.5 + shade * .5)), 1.);
      }
    `,
  })
}

interface Falling { root: Group; rock: Mesh; shroud: Mesh; warning: Mesh; whistled: boolean }
interface Aftermath { dome: Mesh; scorch: Mesh; born: number; size: MeteorSize; column: string; point: Vector3 }
interface Chunk { born: number; life: number; position: Vector3; velocity: Vector3; spin: Vector3; angle: Vector3; size: number; floor: number }

const rocks = [rockGeometry(3, 1), rockGeometry(3, 2.3), rockGeometry(3, 3.7)]
const shroudShape = new SphereGeometry(1, 28, 18)
const disc = new CircleGeometry(1, 72).rotateX(-Math.PI / 2)
const dome = new SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI / 2)

/** All trails, warning graphics, craters and seen-impact caches live outside simulation. */
export class MeteorView {
  private readonly root = new Group()
  private readonly falling = new Map<string, Falling>()
  private readonly aftermath: Aftermath[] = []
  private readonly landed = new Set<string>()
  private readonly smoke: SmokeWake
  private readonly column: SmokeWake
  private readonly chunks: Chunk[]
  private readonly chunkMesh: InstancedMesh
  private readonly chunkHeat: InstancedBufferAttribute
  private chunkCursor = 0
  private readonly phase = document.getElementById('pilot-event')!
  private sequence?: string
  private time = 0
  /** Sky tint, eased both ways at the same rate so the end plays the start in reverse. */
  private sky = 0
  private storm = false
  private quake?: { start: number; strength: number; size: MeteorSize }
  private readonly matrix = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly euler = new Euler()
  private readonly vector = new Vector3()

  constructor(scene: Scene, tier: Quality, private readonly hooks: MeteorHooks) {
    scene.add(this.root)
    this.smoke = new SmokeWake(scene, tier, meteorWake)
    this.column = new SmokeWake(scene, tier, giantWake)
    const capacity = tier === 'low' ? 90 : 200
    this.chunks = Array.from({ length: capacity }, () => ({ born: -Infinity, life: 0, position: new Vector3(), velocity: new Vector3(),
      spin: new Vector3(), angle: new Vector3(), size: 0, floor: 0 }))
    // Faceted chips rather than smooth pebbles.
    const geometry = rockGeometry(1, 5).toNonIndexed() as BufferGeometry
    geometry.computeVertexNormals()
    this.chunkHeat = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage)
    geometry.setAttribute('heat', this.chunkHeat)
    this.chunkMesh = new InstancedMesh(geometry, chunkMaterial(), capacity)
    this.chunkMesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.chunkMesh.frustumCulled = false
    this.chunkMesh.count = 0
    this.root.add(this.chunkMesh)
  }

  /** Returns how far the sky should tint toward the shower. */
  update(sequence: MeteorSequence | undefined, tick: number, elapsed: number, camera: Camera) {
    this.time += elapsed
    if (sequence?.id !== this.sequence) {
      this.clearFalling()
      this.sequence = sequence?.id
      if (sequence && tick - sequence.start < 60) this.hooks.warn(meteorEvent.warning)
    }
    if (sequence) for (const strike of sequence.strikes) this.strike(strike, tick, sequence.id)
    const giant = sequence?.strikes.at(-1)
    this.storm = Boolean(sequence && giant && !this.landed.has(giant.id))
    const target = this.storm ? 1 : 0
    this.sky += Math.sign(target - this.sky) * Math.min(Math.abs(target - this.sky), elapsed / meteorEvent.skyFade)
    this.updateAftermath()
    this.updateChunks(elapsed)
    this.smoke.update(elapsed)
    this.smoke.endFrame()
    this.column.update(elapsed)
    this.column.endFrame()
    this.label(sequence, tick, camera)
    return this.sky
  }

  /** Pitches the camera for the current impact. Call after the view is placed, before render. */
  shake(camera: Camera, scale: number) {
    const quake = this.quake
    if (!quake) return
    const { duration, swings } = quakeShape[quake.size]
    const age = this.time - quake.start
    if (age >= duration) { this.quake = undefined; return }
    const left = 1 - age / duration
    // Starts fully displaced downward, then swings back and forth with shrinking reach.
    camera.rotateX(-Math.cos(age * swings * Math.PI * 2) * quake.strength * left * left * scale * .02)
  }

  private label(sequence: MeteorSequence | undefined, tick: number, camera: Camera) {
    const giant = sequence?.strikes.at(-1)
    let text = ''
    if (sequence && giant && !giant.impact) {
      const time = (tick - sequence.start) / 60
      if (time < meteorEvent.warning) text = `Meteor shower ${Math.ceil(meteorEvent.warning - time)}`
      else if (tick < giant.launch) text = 'Meteor shower'
      else {
        const distance = Math.round(this.vector.set(giant.position.x, giant.position.y, giant.position.z).distanceTo(camera.position))
        text = `Giant meteor · ${sequence.name} · ${distance} m`
      }
    }
    if (this.phase.textContent !== text) this.phase.textContent = text
  }

  private strike(strike: MeteorStrike, tick: number, sequence: string) {
    const show = tick >= strike.launch - forewarn[strike.size] * 60
    // The presented tick lags the newest snapshot: land when the view reaches the contact, never earlier.
    const landed = tick >= (strike.impact?.tick ?? strike.impactAt)
    let model = this.falling.get(strike.id)
    if (!model && show && !landed) model = this.create(strike)
    if (model && !landed) {
      const flight = meteorFlights[strike.size]
      const radius = flight.radius
      const left = Math.max(0, (strike.impactAt - tick) / 60)
      const total = (strike.impactAt - strike.launch) / 60 + forewarn[strike.size]
      const material = model.warning.material as ShaderMaterial
      material.uniforms.progress.value = Math.min(1, 1 - left / total)
      material.uniforms.time.value = this.time
      model.root.visible = tick >= strike.launch
      if (model.root.visible) {
        const at = meteorPosition(strike, left)
        model.root.position.set(at.x, at.y, at.z)
        model.rock.rotation.set(this.time * .7, this.time * 1.1, 0)
        const rock = model.rock.material as ShaderMaterial
        rock.uniforms.time.value = this.time
        ;(model.shroud.material as ShaderMaterial).uniforms.time.value = this.time
        // The soot leaves from just behind the rock, so the trail never covers its glowing face.
        const tail = this.vector.set(strike.direction.x, strike.direction.y, strike.direction.z).multiplyScalar(-radius * 1.1)
        const point = { x: at.x + tail.x, y: at.y + tail.y, z: at.z + tail.z }
        ;(strike.giant ? this.column : this.smoke).trace(strike.id, point, strike.direction)
        if (!model.whistled) {
          model.whistled = true
          this.hooks.fall(strike.position, strike.size)
        }
      }
    }
    if (landed && !this.landed.has(strike.id)) {
      this.landed.add(strike.id)
      // Joining mid-shower marks old impacts without replaying them.
      const fresh = strike.impact ? tick - strike.impact.tick < 45 : tick - strike.impactAt < 30
      if (fresh) this.land(strike, strike.impact?.position ?? strike.position, sequence)
    }
    if (landed && model) this.dispose(strike.id, model)
  }

  private create(strike: MeteorStrike) {
    const { radius, blast } = meteorFlights[strike.size]
    const root = new Group()
    const rockMat = rockMaterial()
    rockMat.uniforms.heading.value.set(strike.direction.x, strike.direction.y, strike.direction.z)
    const rock = new Mesh(rocks[Number(strike.id.split('/').at(-1)) % rocks.length], rockMat)
    rock.scale.setScalar(radius)
    const shroud = new Mesh(shroudShape, shroudMaterial())
    shroud.scale.setScalar(radius * 1.3)
    shroud.quaternion.setFromUnitVectors(up, this.vector.set(-strike.direction.x, -strike.direction.y, -strike.direction.z))
    shroud.renderOrder = 2
    root.add(rock, shroud)
    root.visible = false
    const warning = new Mesh(disc, warningMaterial())
    warning.scale.setScalar(blast?.radius ?? radius * 3)
    warning.position.set(strike.position.x, strike.position.y + .12, strike.position.z)
    warning.renderOrder = 1
    this.root.add(root, warning)
    const model = { root, rock, shroud, warning, whistled: false }
    this.falling.set(strike.id, model)
    return model
  }

  private land(strike: MeteorStrike, point: Vec3, sequence: string) {
    const blast = meteorFlights[strike.size].blast!.radius
    const key = strike.impact?.id ?? strike.id
    this.hooks.explode(blastKind[strike.size], point, blast, key)
    const strength = this.hooks.impact(point, strike.size)
    // The stronger shake wins; shakes never stack.
    const current = this.quake && this.time - this.quake.start < quakeShape[this.quake.size].duration
      ? this.quake.strength * (1 - (this.time - this.quake.start) / quakeShape[this.quake.size].duration) : 0
    if (strength > current) this.quake = { start: this.time, strength, size: strike.size }
    const center = new Vector3(point.x, point.y, point.z)
    const seed = Number(strike.id.split('/').at(-1)) * 1.37
    const domeMesh = new Mesh(dome, domeMaterial())
    ;(domeMesh.material as ShaderMaterial).uniforms.seed.value = seed
    domeMesh.position.copy(center)
    domeMesh.visible = false
    const scorch = new Mesh(disc, scorchMaterial())
    ;(scorch.material as ShaderMaterial).uniforms.seed.value = seed
    scorch.position.copy(center).y += .1
    scorch.scale.setScalar(blast * .7)
    this.root.add(domeMesh, scorch)
    this.aftermath.push({ dome: domeMesh, scorch, born: this.time, size: strike.size, column: `${sequence}/${strike.id}/column`, point: center })
    // Rock thrown out in a cone, biggest pieces from the biggest strikes.
    const random = seededRandom(Math.floor(seed * 1000) ^ 0x51ed)
    const scale = meteorFlights[strike.size].radius
    for (let index = 0; index < chunks[strike.size]; index++) {
      const chunk = this.chunks[this.chunkCursor]
      this.chunkCursor = (this.chunkCursor + 1) % this.chunks.length
      const angle = random() * Math.PI * 2
      const out = (.4 + random() * .8) * Math.sqrt(blast) * 3.2
      chunk.born = this.time
      chunk.life = 3.5 + random() * 2.5
      chunk.position.copy(center).y += .5
      chunk.velocity.set(Math.cos(angle) * out, (.8 + random() * 1.1) * Math.sqrt(blast) * 3.4, Math.sin(angle) * out)
      chunk.spin.set(random() - .5, random() - .5, random() - .5).multiplyScalar(14)
      chunk.angle.set(random() * 6, random() * 6, random() * 6)
      chunk.size = scale * (.12 + random() * .2)
      chunk.floor = center.y + chunk.size * .4
    }
  }

  private updateAftermath() {
    for (let index = this.aftermath.length - 1; index >= 0; index--) {
      const item = this.aftermath[index]
      const age = this.time - item.born
      const blast = meteorFlights[item.size].blast!.radius
      const domeAge = age / domeTime[item.size]
      item.dome.visible = domeAge < 1
      if (item.dome.visible) {
        ;(item.dome.material as ShaderMaterial).uniforms.age.value = domeAge
        const grow = 1 - Math.exp(-age * (item.size === 'giant' ? 4 : 9))
        const reach = blast * (item.size === 'giant' ? .62 : .5) * (.45 + .55 * grow)
        item.dome.scale.set(reach, reach * (.85 - domeAge * .25), reach)
      }
      // The giant's blast leaves a pillar of smoke climbing out of the crater.
      if (item.size === 'giant' && age < 4) {
        const rise = this.vector.copy(item.point).addScaledVector(up, 4 + age * 26)
        this.column.trace(item.column, rise, up)
      }
      const scorchAge = age / scorchTime[item.size]
      ;(item.scorch.material as ShaderMaterial).uniforms.age.value = scorchAge
      if (scorchAge >= 1) {
        item.dome.removeFromParent(); item.scorch.removeFromParent()
        ;(item.dome.material as ShaderMaterial).dispose(); (item.scorch.material as ShaderMaterial).dispose()
        this.aftermath.splice(index, 1)
      }
    }
  }

  private updateChunks(elapsed: number) {
    let count = 0
    const step = Math.min(elapsed, 1 / 20)
    for (const chunk of this.chunks) {
      const age = this.time - chunk.born
      if (age >= chunk.life) continue
      if (chunk.position.y > chunk.floor || chunk.velocity.y > 0) {
        chunk.velocity.y -= 34 * step
        chunk.position.addScaledVector(chunk.velocity, step)
        chunk.angle.addScaledVector(chunk.spin, step)
        if (chunk.position.y <= chunk.floor && chunk.velocity.y < 0) {
          chunk.position.y = chunk.floor
          chunk.velocity.set(0, 0, 0)
        }
      }
      const shrink = 1 - Math.max(0, (age - chunk.life + .6) / .6)
      this.turn.setFromEuler(this.euler.set(chunk.angle.x, chunk.angle.y, chunk.angle.z))
      this.matrix.compose(chunk.position, this.turn, this.vector.setScalar(chunk.size * shrink))
      this.chunkMesh.setMatrixAt(count, this.matrix)
      this.chunkHeat.setX(count++, Math.exp(-age * 1.1))
    }
    this.chunkMesh.count = count
    if (count) {
      this.chunkMesh.instanceMatrix.needsUpdate = true
      this.chunkHeat.needsUpdate = true
    }
  }

  private dispose(id: string, model: Falling) {
    model.root.removeFromParent(); model.warning.removeFromParent()
    ;(model.rock.material as ShaderMaterial).dispose()
    ;(model.shroud.material as ShaderMaterial).dispose()
    ;(model.warning.material as ShaderMaterial).dispose()
    this.falling.delete(id)
  }

  private clearFalling() {
    for (const [id, model] of this.falling) this.dispose(id, model)
    this.landed.clear()
  }

  clear() {
    this.clearFalling()
    for (const item of this.aftermath) {
      item.dome.removeFromParent(); item.scorch.removeFromParent()
      ;(item.dome.material as ShaderMaterial).dispose(); (item.scorch.material as ShaderMaterial).dispose()
    }
    this.aftermath.length = 0
    for (const chunk of this.chunks) chunk.born = -Infinity
    this.chunkMesh.count = 0
    this.smoke.clear()
    this.column.clear()
    this.quake = undefined
    this.sky = 0
    this.phase.textContent = ''
  }
}

import {
  AnimationMixer, BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, LatheGeometry,
  Matrix4, Mesh, MeshBasicMaterial, type Object3D, Quaternion, ShaderMaterial, SphereGeometry, TorusGeometry, UniformsLib,
  UniformsUtils, Vector2, Vector3, type Scene,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { GravityField } from '../../packages/shared/combat/abilities'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { explosionLightingGLSL, explosionLightUniforms } from './explosion-lighting'
import { style, type Quality } from './environment/palette'
import { animationClips, model } from './assets/models'

/**
 * The gunbot's ability forms as toy props: Twister's striped funnel, the Big Wheel's glossy balloon tire around a
 * rolling pilot, the Wild Goose's flapping flamingo with googly eyes (the gunbot rides on its back), and the Boombox
 * speaker cone. Cel shaded like the Dodgeball, with a plastic highlight on glossy parts, so they sit with the cast.
 */
const up = new Vector3(0, 1, 0)
const wheelRadius = 1.15

/** Vertex-colored cel shading: two tones under the sun, a cool shadow and a narrow rim. */
function toonMaterial() {
  return new ShaderMaterial({
    fog: true,
    toneMapped: false,
    vertexColors: true,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), ...explosionLightUniforms, sun: { value: new Vector3(...style.sun.direction) } },
    vertexShader: /* glsl */ `
      attribute float gloss;
      varying vec3 paint, worldNormal, worldPoint;
      varying float shine;
      #include <fog_pars_vertex>
      void main() {
        paint = color;
        shine = gloss;
        worldNormal = mat3(modelMatrix) * normal;
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 sun;
      varying vec3 paint, worldNormal, worldPoint;
      varying float shine;
      #include <fog_pars_fragment>
      ${explosionLightingGLSL}
      void main() {
        vec3 normal = normalize(worldNormal);
        float incidence = dot(normal, sun);
        float edge = fwidth(incidence) * 0.5 + 0.015;
        float lit = smoothstep(0.19 - edge, 0.19 + edge, incidence);
        vec3 shadow = paint * vec3(0.38, 0.45, 0.62) + vec3(0.004, 0.007, 0.016);
        vec3 light = paint * vec3(1.14, 1.09, 1.03) + vec3(0.012);
        float facing = dot(normal, normalize(cameraPosition - worldPoint));
        float rim = 1.0 - smoothstep(0.14, 0.24, facing);
        vec3 body = mix(mix(shadow, light, lit), vec3(0.95, 0.97, 1.0), rim * 0.22);
        // Toy plastic: a hard-edged white highlight on glossy parts.
        vec3 halfway = normalize(sun + normalize(cameraPosition - worldPoint));
        float specular = pow(max(dot(normal, halfway), 0.0), 48.0);
        body = mix(body, vec3(1.0), smoothstep(0.45, 0.52, specular) * shine * 0.9);
        // A dark ink line where the surface turns away from the camera.
        body = mix(body, vec3(0.08, 0.06, 0.1), 1.0 - smoothstep(0.05, 0.11, facing));
        gl_FragColor = vec4(body + explosionLight(worldPoint, normal, paint), 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
}

/** A geometry with every vertex painted one color, glossy (1) or matte (0). */
function painted(geometry: BufferGeometry, hex: number, gloss = 0) {
  const color = new Color(hex)
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const count = flat.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) colors.set([color.r, color.g, color.b], i * 3)
  flat.setAttribute('color', new BufferAttribute(colors, 3))
  flat.setAttribute('gloss', new BufferAttribute(new Float32Array(count).fill(gloss), 1))
  flat.deleteAttribute('uv')
  return flat
}

/**
 * A giant toy balloon tire around the pilot: a fat rounded rubber profile with chunky chevron treads, a glossy candy
 * rim band, white sidewall stripes and gold bolts. The middle stays open so the pilot runs inside it. The axle is Z.
 */
function wheelGeometry() {
  const tint = pilotAbilities.wheel.color
  const center = wheelRadius - 0.3, radial = 0.3, axial = 0.44
  // A superellipse cross-section: flat across the tread, round at the shoulders.
  const profile: Vector2[] = []
  for (let i = 0; i <= 32; i++) {
    const t = -Math.PI / 2 + i / 32 * Math.PI * 2
    const c = Math.cos(t), s = Math.sin(t)
    profile.push(new Vector2(center + radial * Math.sign(c) * Math.abs(c) ** 0.45, axial * Math.sign(s) * Math.abs(s) ** 0.45))
  }
  const parts: BufferGeometry[] = [painted(new LatheGeometry(profile, 56).rotateX(Math.PI / 2), 0x2a2531, 0.35)]
  for (let i = 0; i < 22; i++) {
    const angle = i / 22 * Math.PI * 2
    const at = center + radial + 0.04
    for (const side of [-1, 1]) {
      parts.push(painted(new BoxGeometry(0.13, 0.14, 0.4).rotateY(side * 0.55).translate(0.06, 0, side * 0.17)
        .rotateZ(angle).translate(Math.cos(angle) * at, Math.sin(angle) * at, 0), 0x3b3445, 0.2))
    }
  }
  const rim = center - radial + 0.02
  parts.push(painted(new CylinderGeometry(rim + 0.06, rim + 0.06, axial * 1.5, 48, 1, true).rotateX(Math.PI / 2), tint, 1))
  for (const side of [-1, 1]) {
    parts.push(painted(new TorusGeometry(rim + 0.06, 0.07, 10, 48).translate(0, 0, side * axial * 0.75), tint, 1))
    parts.push(painted(new TorusGeometry(center + 0.05, 0.035, 6, 56).translate(0, 0, side * (axial - 0.02)), 0xfff6e6, 0.6))
    for (let i = 0; i < 8; i++) {
      const angle = (i + 0.5) / 8 * Math.PI * 2
      parts.push(painted(new SphereGeometry(0.07, 8, 6).scale(1, 1, 0.6)
        .translate(Math.cos(angle) * (rim + 0.06), Math.sin(angle) * (rim + 0.06), side * (axial * 0.75 + 0.04)), 0xffd34a, 1))
    }
  }
  return mergeGeometries(parts)!
}

/** The flamingo's size in model units to metres: a 2.6 m bird. Its beak points +Z. */
const flamingoScale = 0.0148
const flamingoMaterial = { eye: new MeshBasicMaterial({ color: 0xffffff }), ink: new MeshBasicMaterial({ color: 0x120c16 }) }
interface Bird { root: Group; mixer: AnimationMixer; pupils: Object3D[] }

/** The Wild Goose: a flapping flamingo with googly eyes and angry brows, built in model units from its head. */
function flamingo(): Bird {
  const root = new Group()
  const body = model('flamingo')
  body.scale.setScalar(flamingoScale)
  let mesh: Object3D = body
  body.traverse(node => { if ((node as Mesh).isMesh) mesh = node })
  const eyeball = new SphereGeometry(5.2, 14, 10)
  const pupil = new SphereGeometry(2.5, 10, 8)
  const brow = new BoxGeometry(8, 1.8, 2.4)
  const pupils: Object3D[] = []
  for (const side of [-1, 1]) {
    const eye = new Mesh(eyeball, flamingoMaterial.eye)
    eye.position.set(side * 5.2, 10, 82)
    const dot = new Mesh(pupil, flamingoMaterial.ink)
    dot.position.set(side * 1.5, 0, 3.6)
    eye.add(dot)
    pupils.push(dot)
    const furrow = new Mesh(brow, flamingoMaterial.ink)
    furrow.position.set(side * 5.5, 16.5, 83)
    // Inner ends down: furious.
    furrow.rotation.z = -side * 0.42
    body.add(eye, furrow)
  }
  root.add(body)
  const mixer = new AnimationMixer(mesh)
  const flap = mixer.clipAction(animationClips('flamingo')[0])
  flap.timeScale = 1.8
  flap.play()
  return { root, mixer, pupils }
}

/** The Boombox: a pink speaker cone the gunbot opens toward the aim. Forward is +Z. */
function speakerGeometry() {
  const tint = pilotAbilities.boombox.color
  return mergeGeometries([
    painted(new CylinderGeometry(0.5, 0.16, 0.5, 22, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.28), tint),
    painted(new CylinderGeometry(0.3, 0.3, 0.06, 18).rotateX(Math.PI / 2).translate(0, 0, 0.06), 0x2c2733),
    painted(new TorusGeometry(0.5, 0.05, 6, 24).translate(0, 0, 0.53), 0xfff1d2),
  ])!
}

/** Twister's funnel: a widening lathe with candy stripes that wind upward. */
function funnelMaterial(tint: number, speed: number) {
  return new ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), time: { value: 0 }, tint: { value: new Color(tint) },
      opacity: { value: 1 }, speed: { value: speed } },
    vertexShader: /* glsl */ `
      varying vec2 surfaceUv;
      varying float facing;
      #include <fog_pars_vertex>
      void main() {
        surfaceUv = uv;
        vec3 worldNormal = normalize(mat3(modelMatrix) * normal);
        vec3 worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        facing = abs(dot(worldNormal, normalize(cameraPosition - worldPoint)));
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, opacity, speed;
      uniform vec3 tint;
      varying vec2 surfaceUv;
      varying float facing;
      #include <fog_pars_fragment>
      void main() {
        float swirl = fract(surfaceUv.x * 4.0 - surfaceUv.y * 1.7 + time * speed);
        float band = smoothstep(0.0, 0.05, swirl) * (1.0 - smoothstep(0.3, 0.4, swirl));
        float ends = smoothstep(0.0, 0.16, surfaceUv.y) * (1.0 - smoothstep(0.8, 1.0, surfaceUv.y));
        float silhouette = 1.0 - smoothstep(0.15, 0.45, facing);
        vec3 color = mix(tint * 0.72, vec3(1.0), band * 0.8 + silhouette * 0.25);
        gl_FragColor = vec4(color, (0.12 + band * 0.5 + silhouette * 0.3) * ends * opacity);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
}

function funnelGeometry(radius: number, below: number, above: number) {
  const points: Vector2[] = []
  const height = below + above
  for (let i = 0; i <= 14; i++) {
    const t = i / 14
    points.push(new Vector2(0.3 + (radius - 0.3) * Math.pow(t, 1.5), -below + height * t))
  }
  return new LatheGeometry(points, 28)
}

interface Spin { angle: number; x: number; z: number; heading: number; lean: number; squash: number; grounded: boolean }

export class GunbotForms {
  private readonly toon = toonMaterial()
  private readonly wheels: Mesh[] = []
  private readonly geese: Bird[] = []
  private readonly speakers: Mesh[] = []
  private readonly funnels: { outer: Mesh; inner: Mesh }[] = []
  private readonly wheelShape = wheelGeometry()
  private readonly speakerShape = speakerGeometry()
  private readonly funnelShape
  private readonly innerShape
  private readonly spins = new Map<string, Spin>()
  private elapsed = 0
  private readonly basis = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly forward = new Vector3()
  private readonly right = new Vector3()
  private readonly target = new Vector3()
  private wheelCount = 0
  private gooseCount = 0
  private speakerCount = 0
  private funnelCount = 0
  private clock = 0

  constructor(private readonly scene: Scene, private readonly tier: Quality) {
    const { radius, below, above } = pilotAbilities.twister
    this.funnelShape = funnelGeometry(radius, below, above)
    this.innerShape = funnelGeometry(radius * 0.55, below * 0.9, above * 0.85)
  }

  begin(elapsed: number) {
    this.clock += elapsed
    this.elapsed = elapsed
    this.wheelCount = this.gooseCount = this.speakerCount = this.funnelCount = 0
  }

  actor(actor: PilotViewState) {
    const drone = actor.drone
    if (drone?.phase === 'deployed' && actor.health > 0) {
      if (drone.ability === 'wheel') this.drawWheel(actor)
      else if (drone.ability === 'goose') this.drawGoose(drone.position, drone.facing)
      else if (drone.ability === 'boombox') this.drawSpeaker(drone.position, actor)
    }
    for (const field of actor.fields) if (field.cue === 'twister') this.drawFunnel(field)
  }

  finish() {
    const hide = (meshes: { visible: boolean }[], from: number) => { for (let i = from; i < meshes.length; i++) meshes[i].visible = false }
    hide(this.wheels, this.wheelCount)
    hide(this.speakers, this.speakerCount)
    for (let i = this.gooseCount; i < this.geese.length; i++) this.geese[i].root.visible = false
    for (let i = this.funnelCount; i < this.funnels.length; i++) this.funnels[i].outer.visible = this.funnels[i].inner.visible = false
    for (const id of this.spins.keys()) if (!this.wheels.some(wheel => wheel.visible && wheel.userData.id === id)) this.spins.delete(id)
  }

  private drawWheel(actor: PilotViewState) {
    let mesh = this.wheels[this.wheelCount]
    if (!mesh) {
      mesh = new Mesh(this.wheelShape, this.toon)
      mesh.frustumCulled = false
      this.wheels.push(mesh)
      this.scene.add(mesh)
    }
    this.wheelCount++
    mesh.visible = true
    mesh.userData.id = actor.id
    const { position, velocity, aim } = actor
    const speed = Math.hypot(velocity.x, velocity.z)
    if (speed > 0.5) this.forward.set(velocity.x / speed, 0, velocity.z / speed)
    else this.forward.set(-Math.sin(aim.yaw), 0, -Math.cos(aim.yaw))
    this.right.crossVectors(this.forward, up).normalize()
    // Roll by the ground covered: a wheel of this radius turns one radian per radius travelled.
    const heading = Math.atan2(this.forward.x, this.forward.z)
    const spin = this.spins.get(actor.id)
      ?? { angle: 0, x: position.x, z: position.z, heading, lean: 0, squash: 0, grounded: actor.grounded }
    spin.angle -= Math.hypot(position.x - spin.x, position.z - spin.z) / wheelRadius
    spin.x = position.x
    spin.z = position.z
    // Lean into turns like a toy on its rubber, and squash flat on landings, then spring back.
    let turn = heading - spin.heading
    turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    const rate = this.elapsed > 0 ? turn / this.elapsed : 0
    spin.lean += (Math.max(-0.4, Math.min(0.4, -rate * 0.09)) - spin.lean) * Math.min(1, this.elapsed * 10)
    spin.heading = heading
    if (actor.grounded && !spin.grounded) spin.squash = 1
    spin.grounded = actor.grounded
    spin.squash *= Math.exp(-this.elapsed * 9)
    this.spins.set(actor.id, spin)
    const squash = spin.squash * Math.cos(this.clock * 40) * 0.28 + (actor.grounded ? 0 : -0.04)
    mesh.position.set(position.x, position.y + wheelRadius * (1 - squash * 0.5) + 0.12, position.z)
    mesh.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.forward, up, this.right))
      .multiply(this.turn.setFromAxisAngle(new Vector3(1, 0, 0), spin.lean))
      .multiply(this.turn.setFromAxisAngle(new Vector3(0, 0, 1), spin.angle))
    mesh.scale.set(1 + squash, 1 - squash, 1)
  }

  private drawGoose(position: { x: number; y: number; z: number }, facing: { x: number; y: number; z: number }) {
    let goose = this.geese[this.gooseCount]
    if (!goose) {
      goose = flamingo()
      goose.root.traverse(node => { node.frustumCulled = false })
      this.geese.push(goose)
      this.scene.add(goose.root)
    }
    this.gooseCount++
    const { root, mixer, pupils } = goose
    root.visible = true
    // The gunbot rides on its back.
    root.position.set(position.x, position.y - 0.34, position.z)
    root.lookAt(this.target.set(position.x + facing.x, position.y - 0.34 + facing.y, position.z + facing.z))
    root.rotateZ(Math.sin(this.clock * 7) * 0.16)
    root.rotateX(Math.sin(this.clock * 11) * 0.05)
    mixer.update(this.elapsed)
    // Googly eyes rattle in their sockets.
    pupils.forEach((dot, i) => {
      dot.position.x = (i ? 1 : -1) * 1.5 + Math.sin(this.clock * 17 + i * 2.1) * 1.6
      dot.position.y = Math.cos(this.clock * 13 + i * 1.3) * 1.6
    })
  }

  private drawSpeaker(position: { x: number; y: number; z: number }, actor: PilotViewState) {
    let mesh = this.speakers[this.speakerCount]
    if (!mesh) {
      mesh = new Mesh(this.speakerShape, this.toon)
      mesh.frustumCulled = false
      this.speakers.push(mesh)
      this.scene.add(mesh)
    }
    this.speakerCount++
    mesh.visible = true
    const { yaw, pitch } = actor.aim
    mesh.position.set(position.x, position.y, position.z)
    mesh.lookAt(this.target.set(position.x - Math.sin(yaw) * Math.cos(pitch), position.y + Math.sin(pitch),
      position.z - Math.cos(yaw) * Math.cos(pitch)))
    const thump = 1 + Math.max(0, Math.sin(this.clock * 38)) * 0.18
    mesh.scale.set(thump, thump, 1 / thump)
  }

  private drawFunnel(field: GravityField) {
    let funnel = this.funnels[this.funnelCount]
    if (!funnel) {
      const { color } = pilotAbilities.twister
      funnel = { outer: new Mesh(this.funnelShape, funnelMaterial(color, 1.6)), inner: new Mesh(this.innerShape, funnelMaterial(0xffffff, 2.6)) }
      for (const mesh of [funnel.outer, funnel.inner]) {
        mesh.frustumCulled = false
        mesh.renderOrder = 3
        this.scene.add(mesh)
      }
      this.funnels.push(funnel)
    }
    this.funnelCount++
    const wobble = this.tier === 'low' ? 0 : 0.12
    for (const [index, mesh] of [funnel.outer, funnel.inner].entries()) {
      mesh.visible = true
      mesh.position.set(field.point.x, field.point.y, field.point.z)
      mesh.rotation.set(Math.sin(this.clock * 3.1 + index) * wobble, -this.clock * (index ? 9 : 5.5), Math.cos(this.clock * 2.7) * wobble)
      const material = mesh.material as ShaderMaterial
      material.uniforms.time.value = this.clock
      material.uniforms.opacity.value = index ? 0.55 : 1
    }
  }
}

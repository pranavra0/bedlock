import {
  BoxGeometry, BufferAttribute, type BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, LatheGeometry,
  Matrix4, Mesh, Quaternion, Shape, ShapeGeometry, ShaderMaterial, SphereGeometry, TorusGeometry, UniformsLib, UniformsUtils,
  Vector2, Vector3, type Scene,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { GravityField } from '../../packages/shared/combat/abilities'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { explosionLightingGLSL, explosionLightUniforms } from './explosion-lighting'
import { style, type Quality } from './environment/palette'

/**
 * The gunbot's ability forms as toy props: Twister's striped funnel, the Big Wheel tire around a rolling pilot,
 * the Wild Goose's paper wings and beak, and the Boombox speaker cone. Built from primitives and cel shaded like
 * the Dodgeball, so they sit with the rest of the cast.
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
      varying vec3 paint, worldNormal, worldPoint;
      #include <fog_pars_vertex>
      void main() {
        paint = color;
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
        // A dark ink line where the surface turns away from the camera.
        body = mix(body, vec3(0.08, 0.06, 0.1), 1.0 - smoothstep(0.05, 0.11, facing));
        gl_FragColor = vec4(body + explosionLight(worldPoint, normal, paint), 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
}

/** A geometry with every vertex painted one color. */
function painted(geometry: BufferGeometry, hex: number) {
  const color = new Color(hex)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) colors.set([color.r, color.g, color.b], i * 3)
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry.index ? geometry.toNonIndexed() : geometry
}

/** A chunky toy tire around the pilot: dark rubber with blocky treads, two yellow rims, cream spokes and a hub. */
function wheelGeometry() {
  const tint = pilotAbilities.wheel.color
  const parts: BufferGeometry[] = [painted(new TorusGeometry(wheelRadius, 0.3, 10, 40), 0x2c2733)]
  for (let i = 0; i < 18; i++) {
    const angle = i / 18 * Math.PI * 2
    parts.push(painted(new BoxGeometry(0.2, 0.3, 0.78).rotateZ(angle)
      .translate(Math.cos(angle) * (wheelRadius + 0.27), Math.sin(angle) * (wheelRadius + 0.27), 0), 0x3d3646))
  }
  for (const side of [-1, 1]) parts.push(painted(new TorusGeometry(wheelRadius - 0.3, 0.075, 8, 36).translate(0, 0, side * 0.2), tint))
  for (let i = 0; i < 3; i++) parts.push(painted(new BoxGeometry((wheelRadius - 0.3) * 2, 0.11, 0.11).rotateZ(i * Math.PI / 3), 0xfff1d2))
  parts.push(painted(new CylinderGeometry(0.24, 0.24, 0.7, 18).rotateX(Math.PI / 2), tint))
  parts.push(painted(new CylinderGeometry(0.15, 0.15, 0.74, 14).rotateX(Math.PI / 2), 0xff5a4a))
  return mergeGeometries(parts)!
}

/** Paper wings, an orange beak and a tuft for the gunbot as a Wild Goose. Forward is +Z. */
function gooseGeometry() {
  const wing = new Shape([new Vector2(0, -0.12), new Vector2(0.55, -0.02), new Vector2(1.05, 0.12), new Vector2(0.8, 0.26),
    new Vector2(0.42, 0.3), new Vector2(0, 0.22)])
  const left = painted(new ShapeGeometry(wing).rotateX(-Math.PI / 2).translate(0.16, 0, 0), 0xfaf7ee)
  const right = painted(new ShapeGeometry(wing).rotateX(-Math.PI / 2).scale(-1, 1, 1).translate(-0.16, 0, 0), 0xfaf7ee)
  const tip = (side: number) => painted(new ConeGeometry(0.09, 0.32, 6).rotateZ(-side * Math.PI / 2).translate(side * 1.12, 0, -0.1), 0x2b2a30)
  const beak = painted(new ConeGeometry(0.11, 0.36, 10).rotateX(Math.PI / 2).translate(0, -0.02, 0.48), 0xff9a2e)
  const tuft = painted(new SphereGeometry(0.1, 8, 6).scale(1, 1.6, 0.6).translate(0, 0.32, 0.05), 0xfaf7ee)
  return { left, right, rest: mergeGeometries([tip(1), tip(-1), beak, tuft])! }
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

interface Spin { angle: number; x: number; z: number }

export class GunbotForms {
  private readonly toon = toonMaterial()
  private readonly wheels: Mesh[] = []
  private readonly geese: { body: Mesh; left: Mesh; right: Mesh }[] = []
  private readonly speakers: Mesh[] = []
  private readonly funnels: { outer: Mesh; inner: Mesh }[] = []
  private readonly wheelShape = wheelGeometry()
  private readonly gooseShape = gooseGeometry()
  private readonly speakerShape = speakerGeometry()
  private readonly funnelShape
  private readonly innerShape
  private readonly spins = new Map<string, Spin>()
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
    for (let i = this.gooseCount; i < this.geese.length; i++) this.geese[i].body.visible = false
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
    const spin = this.spins.get(actor.id) ?? { angle: 0, x: position.x, z: position.z }
    spin.angle -= Math.hypot(position.x - spin.x, position.z - spin.z) / wheelRadius
    spin.x = position.x
    spin.z = position.z
    this.spins.set(actor.id, spin)
    mesh.position.set(position.x, position.y + wheelRadius + 0.12, position.z)
    mesh.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.forward, up, this.right))
      .multiply(this.turn.setFromAxisAngle(new Vector3(0, 0, 1), spin.angle))
    // Squash a little on landings and lean into turns, like a toy.
    const bounce = actor.grounded ? 1 : 1.04
    mesh.scale.set(bounce, 1 / bounce, 1)
  }

  private drawGoose(position: { x: number; y: number; z: number }, facing: { x: number; y: number; z: number }) {
    let goose = this.geese[this.gooseCount]
    if (!goose) {
      const { left, right, rest } = this.gooseShape
      goose = { body: new Mesh(rest, this.toon), left: new Mesh(left, this.toon), right: new Mesh(right, this.toon) }
      goose.body.add(goose.left, goose.right)
      goose.body.frustumCulled = goose.left.frustumCulled = goose.right.frustumCulled = false
      this.geese.push(goose)
      this.scene.add(goose.body)
    }
    this.gooseCount++
    goose.body.visible = true
    goose.body.position.set(position.x, position.y, position.z)
    goose.body.lookAt(this.target.set(position.x + facing.x, position.y + facing.y, position.z + facing.z))
    goose.body.scale.setScalar(1.35)
    const flap = Math.sin(this.clock * 15) * 0.55
    goose.left.rotation.z = flap
    goose.right.rotation.z = -flap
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

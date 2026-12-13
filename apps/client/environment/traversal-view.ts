import { AdditiveBlending, BoxGeometry, CylinderGeometry, DoubleSide, Group, Mesh, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three'
import { cannonVelocity, type Gadget, type RailKind, type RailLine, type TraversalNetwork } from '../../../packages/content/traversal/network'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { pilotMovement } from '../../../packages/shared/movement/pilot'
import { fieldFogGLSL, fieldFogUniforms } from './field-fog'
import type { EnvironmentKit } from './kit'
import type { EnvironmentMaterials, Finish } from './materials'

/**
 * Draws a map's traversal network: round rails on sleepers
 * (express red, urban and subway steel, sky white with gold, stunt yellow), chevron boost plates, launch pads with
 * glowing direction markers, turbines with spinning fans, and updrafts with rising streaks. Static parts go in the kit.
 * Animated meshes are added after the bake.
 */
const railLook: Record<RailKind, { tube: Finish; sleeper: Finish }> = {
  express: { tube: 'railRed', sleeper: 'railWhite' },
  urban: { tube: 'railSteel', sleeper: 'railWhite' },
  subway: { tube: 'steel', sleeper: 'railGold' },
  sky: { tube: 'railWhite', sleeper: 'railGold' },
  stunt: { tube: 'railYellow', sleeper: 'railRed' },
}

const up = new Vector3(0, 1, 0)
const forward = new Vector3(0, 0, 1)
const v3 = ({ x, y, z }: Vec3) => new Vector3(x, y, z)

/** A closed ring of `segments` points of `radius` around `center`, in the plane normal to `axis`. */
function ringPoints(center: Vector3, axis: Vector3, radius: number, segments: number) {
  const side = new Vector3().crossVectors(axis, Math.abs(axis.y) > 0.95 ? forward : up).normalize()
  const lift = new Vector3().crossVectors(side, axis).normalize()
  return Array.from({ length: segments }, (_, index) => {
    const angle = index / segments * Math.PI * 2
    return center.clone().addScaledVector(side, Math.cos(angle) * radius).addScaledVector(lift, Math.sin(angle) * radius)
  })
}

/** A tube of `radius` through `points`. */
function tube(kit: EnvironmentKit, finish: Finish, points: readonly Vector3[], radius: number, loop = false, segments = 6) {
  const vertices: Vec3[] = []
  const faces: number[] = []
  const count = points.length
  for (let i = 0; i < count; i++) {
    const before = points[loop ? (i - 1 + count) % count : Math.max(0, i - 1)]
    const after = points[loop ? (i + 1) % count : Math.min(count - 1, i + 1)]
    const axis = after.clone().sub(before).normalize()
    for (const point of ringPoints(points[i], axis, radius, segments)) vertices.push(point)
  }
  const spans = loop ? count : count - 1
  for (let i = 0; i < spans; i++) {
    const a = i * segments, b = ((i + 1) % count) * segments
    for (let k = 0; k < segments; k++) {
      const next = (k + 1) % segments
      faces.push(a + k, b + k, a + next, a + next, b + k, b + next)
    }
  }
  kit.hull(finish, { vertices, faces })
}

/** A flat disc, `thickness` deep, its top at `center.y`. */
function disc(kit: EnvironmentKit, finish: Finish, center: Vec3, radius: number, thickness = 0.06, segments = 20) {
  const vertices: Vec3[] = []
  const faces: number[] = []
  for (const y of [center.y, center.y - thickness]) {
    vertices.push({ x: center.x, y, z: center.z })
    for (let k = 0; k < segments; k++) {
      const angle = k / segments * Math.PI * 2
      vertices.push({ x: center.x + Math.cos(angle) * radius, y, z: center.z + Math.sin(angle) * radius })
    }
  }
  const bottom = segments + 1
  for (let k = 0; k < segments; k++) {
    const a = 1 + k, b = 1 + (k + 1) % segments
    faces.push(0, b, a, bottom, bottom + a, bottom + b, a, b, bottom + a, b, bottom + b, bottom + a)
  }
  kit.hull(finish, { vertices, faces })
}

/** An open cone shell from `from` (radius `r0`) to `to` (radius `r1`), faced both ways so it reads from inside too. */
function shell(kit: EnvironmentKit, finish: Finish, from: Vector3, to: Vector3, r0: number, r1: number, segments = 24) {
  const axis = to.clone().sub(from).normalize()
  const vertices = [...ringPoints(from, axis, r0, segments), ...ringPoints(to, axis, r1, segments)]
  const faces: number[] = []
  for (let k = 0; k < segments; k++) {
    const next = (k + 1) % segments
    faces.push(k, segments + k, next, next, segments + k, segments + next)
    faces.push(k, next, segments + k, next, segments + next, segments + k)
  }
  kit.hull(finish, { vertices, faces })
}

function torus(kit: EnvironmentKit, finish: Finish, center: Vector3, axis: Vector3, radius: number, thickness: number) {
  tube(kit, finish, ringPoints(center, axis.clone().normalize(), radius, 28), thickness, true, 6)
}

function addRail(kit: EnvironmentKit, rail: RailLine) {
  const look = railLook[rail.kind]
  const points = rail.path.map(v3)
  tube(kit, look.tube, points, 0.2, rail.loop, 8)
  // Sleepers every couple of units read the line's direction and speed.
  const spacing = 2.6
  let travelled = 0, next = spacing / 2
  const segments = rail.loop ? points.length : points.length - 1
  for (let i = 0; i < segments; i++) {
    const a = points[i], b = points[(i + 1) % points.length]
    const span = a.distanceTo(b)
    const along = b.clone().sub(a).normalize()
    while (span > 0 && next <= travelled + span) {
      const at = a.clone().addScaledVector(along, next - travelled)
      const turn = new Quaternion().setFromUnitVectors(forward, along)
      kit.frame(at.x, at.y - 0.24, at.z, turn).part(look.sleeper, [0, 0, 0], [0.95, 0.12, 0.28])
      next += spacing
    }
    travelled += span
  }
}

/** Three gold chevrons on a boost plate, pointing along `direction`. */
function addChevrons(kit: EnvironmentKit, position: Vec3, direction: Vec3, radius: number) {
  const heading = new Quaternion().setFromAxisAngle(up, Math.atan2(direction.x, direction.z))
  for (const offset of [-0.42, 0, 0.42]) {
    for (const side of [-1, 1]) {
      // Each arm leans back from the chevron's tip at +z.
      const arm = new Vector3(side * radius * 0.2, 0, (offset - 0.12) * radius).applyQuaternion(heading)
      const lean = heading.clone().multiply(new Quaternion().setFromAxisAngle(up, side * 0.7))
      kit.frame(position.x + arm.x, position.y + 0.04, position.z + arm.z, lean).part('railGold', [0, 0, 0], [radius * 0.55, 0.03, 0.32])
    }
  }
}

type LaunchGadget = Extract<Gadget, { kind: 'launch' | 'cannon' }>

function addLaunchBase(kit: EnvironmentKit, { position, radius }: LaunchGadget) {
  disc(kit, 'steel', { ...position, y: position.y + 0.035 }, radius, 0.12, 32)
  disc(kit, 'railRed', { ...position, y: position.y + 0.12 }, radius * 0.97, 0.085, 32)
  disc(kit, 'railWhite', { ...position, y: position.y + 0.19 }, radius * 0.87, 0.07, 32)
  disc(kit, 'railGold', { ...position, y: position.y + 0.22 }, radius * 0.72, 0.035, 32)
}

function addGadget(kit: EnvironmentKit, gadget: Gadget) {
  switch (gadget.kind) {
    case 'boost':
      disc(kit, 'railWhite', gadget.position, gadget.radius)
      addChevrons(kit, gadget.position, gadget.direction, gadget.radius)
      break
    case 'launch':
    case 'cannon':
      addLaunchBase(kit, gadget)
      break
    case 'ring': {
      // A turbine: a gold intake lip in front, a white cowl, and a red exhaust narrowing behind, so the way it throws
      // reads from any side. Its fan spins in `addTraversalStreams`.
      const axis = v3(gadget.axis).normalize(), center = v3(gadget.position), r = gadget.radius
      const intake = center.clone().addScaledVector(axis, -1.4), exhaust = center.clone().addScaledVector(axis, 1.2)
      torus(kit, 'railGold', intake, axis, r + 0.1, 0.32)
      shell(kit, 'railWhite', intake, exhaust, r + 0.2, r)
      shell(kit, 'railRed', exhaust, exhaust.clone().addScaledVector(axis, 1.6), r, r * 0.78)
      torus(kit, 'railRed', exhaust.clone().addScaledVector(axis, 1.6), axis, r * 0.78, 0.16)
      // A pylon down from the cowl: turbines are mounted, never floated.
      const foot = center.clone().addScaledVector(up, -(r + 0.2))
      kit.frame(foot.x, foot.y - 0.9, foot.z).part('steel', [0, 0, 0], [0.5, 1.8, 0.9])
      break
    }
    case 'stream':
      disc(kit, 'steel', { ...gadget.from, y: Math.max(gadget.from.y, 0.02) }, gadget.radius * 0.35)
      break
  }
}

export function addTraversal(kit: EnvironmentKit, network: TraversalNetwork) {
  for (const rail of network.rails) addRail(kit, rail)
  for (const gadget of network.gadgets) addGadget(kit, gadget)
}

const streamShader = {
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying float vDistance;
    void main() {
      vUv = uv;
      vec4 view = modelViewMatrix * vec4(position, 1.0);
      vDistance = -view.z;
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: /* glsl */ `
    ${fieldFogGLSL}
    uniform float uTime;
    uniform float uLength;
    uniform float uSpeed;
    varying vec2 vUv;
    varying float vDistance;
    float hash(float n) { return fract(sin(n * 91.345) * 47453.21); }
    void main() {
      float lane = floor(vUv.x * 30.0);
      float offset = hash(lane) * 40.0;
      float travel = vUv.y * uLength - uTime * uSpeed * (0.7 + hash(lane + 3.0) * 0.6) + offset;
      float streak = fract(travel / 9.0);
      float body = smoothstep(0.0, 0.12, streak) * (1.0 - smoothstep(0.32, 0.5, streak));
      float lit = step(0.45, hash(lane + 7.0));
      float ends = smoothstep(0.0, 0.06, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
      // Streaks thin out with distance, so a long stream reads as air up close rather than a ribbon from afar.
      float near = 1.0 - smoothstep(30.0, 95.0, vDistance);
      float visibility = 1.0 - fieldFogOpacity(vDistance);
      gl_FragColor = vec4(vec3(1.0, 0.98, 0.92), body * lit * ends * 0.4 * near * visibility);
    }`,
}

const launchGlow = /* glsl */ `
  float y = vUv.y;
  float lane = vUv.x * 16.0;
  float phase = fract(y - uTime * 0.85 + hash(floor(lane)));
  float stroke = 1.0 - smoothstep(0.025, 0.14, abs(fract(lane) - 0.5));
  float streak = stroke * smoothstep(0.25, 0.48, phase) * (1.0 - smoothstep(0.52, 0.64, phase));
  float lip = smoothstep(0.955, 0.983, y) * (1.0 - smoothstep(0.992, 1.0, y));
  float glow = 0.23 * exp(-5.0 * y) + 0.56 * lip + 0.35 * streak * sin(y * 3.14159);
  gl_FragColor = vec4(mix(vec3(1.0, 0.48, 0.06), vec3(1.0, 0.93, 0.53), lip), glow * visibility);
`

const launchChevron = /* glsl */ `
  vec2 point = vUv - 0.5;
  float edge = abs(point.y + 1.15 * abs(point.x) - 0.2);
  float mark = (1.0 - smoothstep(0.061, 0.076, edge)) * (1.0 - smoothstep(0.345, 0.36, abs(point.x)));
  float glow = exp(-20.0 * edge) * (1.0 - smoothstep(0.34, 0.5, abs(point.x)));
  gl_FragColor = vec4(1.0, 0.88, 0.42, (0.87 * mark + 0.22 * glow) * visibility);
`

function addLaunchGlow(root: Group, materials: EnvironmentMaterials, gadget: LaunchGadget) {
  const { radius } = gadget
  const velocity = gadget.kind === 'cannon' ? cannonVelocity(gadget, pilotMovement.gravity) : gadget.velocity
  const axis = v3(velocity).normalize()
  const base = v3(gadget.position).addScaledVector(up, 0.24)
  const height = radius * 0.94
  const glow = new Mesh(new CylinderGeometry(radius * 0.79, radius * 0.58, height, 32, 1, true), new ShaderMaterial({
    vertexShader: streamShader.vertexShader,
    fragmentShader: launchFragment(launchGlow),
    uniforms: { ...fieldFogUniforms, uTime: materials.atmosphere.uTime },
    side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
  }))
  glow.position.copy(base).addScaledVector(axis, height * 0.5)
  glow.quaternion.setFromUnitVectors(up, axis)
  glow.name = 'Launch glow ' + gadget.id
  glow.renderOrder = 6
  root.add(glow)

  const mark = new Mesh(new PlaneGeometry(radius * 0.94, radius * 0.75), new ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vDistance;
      uniform vec3 uAxis;
      void main() {
        vUv = uv;
        vec3 center = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 rise = normalize(mat3(viewMatrix) * uAxis);
        vec3 across = cross(rise, -center);
        if (dot(across, across) < 0.0001) across = cross(rise, vec3(1.0, 0.0, 0.0));
        vec3 view = center + normalize(across) * position.x + rise * position.y;
        vDistance = -view.z;
        gl_Position = projectionMatrix * vec4(view, 1.0);
      }`,
    fragmentShader: launchFragment(launchChevron),
    uniforms: { ...fieldFogUniforms, uAxis: { value: axis } },
    side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
  }))
  mark.position.copy(base).addScaledVector(axis, height * 0.57)
  mark.name = 'Launch chevron ' + gadget.id
  mark.renderOrder = 7
  root.add(mark)
}

function launchFragment(shape: string) {
  return /* glsl */ `
    ${fieldFogGLSL}
    varying vec2 vUv;
    varying float vDistance;
    uniform float uTime;
    float hash(float n) { return fract(sin(n * 91.345) * 47453.21); }
    void main() {
      float visibility = 1.0 - fieldFogOpacity(vDistance);
      ${shape}
    }
  `
}

/** A turbine's fan: blades round the rim, leaving the middle open, spinning faster for a faster throw. */
function addFan(root: Group, materials: EnvironmentMaterials, gadget: Extract<Gadget, { kind: 'ring' }>) {
  const mount = new Group()
  mount.position.copy(v3(gadget.position))
  mount.quaternion.setFromUnitVectors(forward, v3(gadget.axis).normalize())
  const fan = new Group()
  const length = gadget.radius * 0.42
  const blade = new BoxGeometry(0.34, length, 0.08)
  const material = materials.get('railWhite')
  for (let k = 0; k < 8; k++) {
    const mesh = new Mesh(blade, material)
    const angle = k / 8 * Math.PI * 2
    mesh.position.set(Math.cos(angle) * (gadget.radius - length / 2 - 0.15), Math.sin(angle) * (gadget.radius - length / 2 - 0.15), -0.6)
    mesh.rotation.set(0, 0.5, angle - Math.PI / 2)
    fan.add(mesh)
  }
  const spin = gadget.speed * 0.12
  fan.children[0].onBeforeRender = () => { fan.rotation.z = performance.now() / 1000 * spin % (Math.PI * 2) }
  mount.add(fan)
  mount.name = 'Turbine fan ' + gadget.id
  root.add(mount)
}

/** Updrafts and wind tunnels: open cylinders of rising streaks, plus animated launch-pad glow and turbine fans. */
export function addTraversalStreams(root: Group, materials: EnvironmentMaterials, network: TraversalNetwork) {
  for (const gadget of network.gadgets) {
    if (gadget.kind === 'ring') addFan(root, materials, gadget)
    if (gadget.kind === 'launch' || gadget.kind === 'cannon') addLaunchGlow(root, materials, gadget)
    if (gadget.kind !== 'stream') continue
    const from = v3(gadget.from), to = v3(gadget.to)
    const span = from.distanceTo(to)
    const geometry = new CylinderGeometry(gadget.radius, gadget.radius, span, 32, 1, true)
    const material = new ShaderMaterial({
      ...streamShader, transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      uniforms: { ...fieldFogUniforms, uTime: materials.atmosphere.uTime, uLength: { value: span }, uSpeed: { value: gadget.speed * 0.6 } },
    })
    const mesh = new Mesh(geometry, material)
    mesh.position.copy(from).add(to).multiplyScalar(0.5)
    mesh.quaternion.setFromUnitVectors(up, to.clone().sub(from).normalize())
    mesh.renderOrder = 6
    mesh.name = 'Air stream ' + gadget.id
    root.add(mesh)
  }
}

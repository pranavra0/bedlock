import {
  AdditiveBlending, DoubleSide, Group, MathUtils, Mesh, PlaneGeometry, ShaderMaterial, Vector3, type PerspectiveCamera, type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'

export const railgunMuzzle = 1.85
/** Move the local cannon toward the lower-right shoulder in screen space. */
export function railgunViewOffset(camera: PerspectiveCamera, origin: Vec3, projected: Vector3, offset: Vector3) {
  camera.updateMatrixWorld()
  projected.copy(origin).project(camera)
  if (projected.z < -1 || projected.z > 1) return offset.set(0, 0, 0)
  return offset.set(Math.max(projected.x, Math.min(.9 / camera.aspect, .67)), Math.min(projected.y, -.14), projected.z)
    .unproject(camera).sub(origin).clampLength(0, 1.65)
}

const plane = new PlaneGeometry(1, 1)
const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

/** Broken brush circles and a five-petal crest, drawn on a plane normal to the shot. */
export function railgunSeal() {
  return new Mesh(plane, new ShaderMaterial({
    vertexShader, side: DoubleSide, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { time: { value: 0 }, strength: { value: 0 }, petals: { value: 1 } },
    fragmentShader: /* glsl */ `
      uniform float time, strength, petals;
      varying vec2 vUv;
      float stroke(float d, float width) {
        return 1.0 - smoothstep(width, width + max(.003, fwidth(d)), abs(d));
      }
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = atan(p.y, p.x + .00001);
        float taper = pow(.5 + .5 * sin(a * 3.0 + time), 2.0);
        float brush = stroke(r - .72 - .016 * sin(a * 17.0 + time), .008 + .038 * taper);
        float trim = stroke(r - .83, .006) * smoothstep(-.35, .12, sin(a * 10.0 - time));
        float flower = stroke(r - (.41 + .095 * cos(a * 5.0 + time)), .008) * petals;
        float dots = stroke(r - .91, .009) * smoothstep(.83, .97, cos(a * 20.0 + time));
        vec3 ink = mix(vec3(.23, .72, 1.0), vec3(1.0, .19, .52), taper);
        vec3 emission = ink * (brush + trim * .55 + flower * .8 + dots * .7);
        gl_FragColor = vec4(emission, strength);
        #include <colorspace_fragment>
      }
    `,
  }))
}

function discharge() {
  const root = new Group()
  const uniforms = { age: { value: 0 }, reach: { value: 0 } }
  const material = new ShaderMaterial({
    vertexShader, uniforms, side: DoubleSide, blending: AdditiveBlending,
    transparent: true, depthWrite: false, toneMapped: false,
    fragmentShader: /* glsl */ `
      uniform float age, reach;
      varying vec2 vUv;
      float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      float filament(float x, float width) {
        return 1.0 - smoothstep(width, width + max(.002, fwidth(x)), abs(x));
      }
      void main() {
        float x = vUv.x * 2.0 - 1.0;
        float z = vUv.y * reach;
        float shock = exp(-age * 10.0);
        float tail = 1.0 - smoothstep(.22, .68, age);
        float taper = mix(.5, 1.0, smoothstep(0.0, 2.0, z));
        float width = (.12 * (1.0 - smoothstep(.17, .57, age)) + .105 * shock + .025) * taper;
        float core = filament(x, width * .62);
        float sheath = filament(x, width * 1.6) * (.72 + .28 * sin(z * 1.25 - age * 74.0));
        float halo = exp(-abs(x) * (5.0 + age * 12.0)) * (.2 + shock * .38);
        float wave = z * .67 - age * 36.0;
        float cell = floor(wave);
        float jagged = mix(hash(cell), hash(cell + 1.0), fract(wave)) - .5;
        float fork = (.16 + .24 * exp(-age * 4.0)) * sin(z * .55 - age * 18.0 + .7 * sin(z * .29)) + jagged * .27;
        float arc = filament(x - fork, .008 + .016 * shock);
        float counter = filament(x + fork * .79 + .1 * sin(z * 2.4), .009);
        float grit = filament(x - (hash(cell + 19.0) - .5) * 1.6, .009) *
          smoothstep(.2, .8, fract(wave)) * hash(cell + 3.0);
        float ends = smoothstep(0.0, .06, z) * smoothstep(0.0, .16, reach - z);
        vec3 light = vec3(.78, .94, 1.0) * core + vec3(.02, .32, .93) * sheath * .64 + vec3(.12, .23, 1.0) * halo
          + vec3(.19, .8, 1.0) * arc * .4 + vec3(1.0, .17, .56) * counter * .36
          + vec3(1.0, .65, .42) * grit * .26;
        float edge = 1.0 - smoothstep(.65, 1.0, abs(x));
        gl_FragColor = vec4(light, ends * tail * edge);
        #include <colorspace_fragment>
      }
    `,
  })
  for (const angle of [0, Math.PI / 2]) {
    const sheet = new Mesh(plane, material)
    sheet.rotation.set(Math.PI / 2, 0, angle, 'ZYX')
    root.add(sheet)
  }
  const rings = Array.from({ length: 2 }, () => railgunSeal())
  root.add(...rings)
  return { root, sheets: root.children.slice(0, 2), rings, uniforms, age: Infinity }
}

export class RailgunEffects {
  private readonly shots: ReturnType<typeof discharge>[] = []
  private readonly axis = new Vector3()
  private readonly target = new Vector3()

  constructor(private readonly scene: Scene) {}

  fire(muzzle: Vec3, to: Vec3, radius: number) {
    this.axis.copy(to).sub(muzzle)
    const distance = this.axis.length()
    if (distance < .05) return
    const reach = distance
    let shot = this.shots.find(candidate => !candidate.root.visible)
    if (!shot) {
      shot = discharge()
      this.shots.push(shot)
      this.scene.add(shot.root)
    }
    shot.root.visible = true
    shot.root.position.copy(muzzle)
    shot.root.lookAt(this.target.copy(to))
    shot.uniforms.reach.value = reach
    for (const sheet of shot.sheets) {
      sheet.position.z = reach * .5
      sheet.scale.set(radius * 3.5, reach, 1)
    }
    this.animate(shot, 0)
  }

  update(elapsed: number) {
    for (const shot of this.shots) if (shot.root.visible) this.animate(shot, shot.age + elapsed)
  }

  clear() {
    for (const shot of this.shots) shot.root.visible = false
  }

  private animate(shot: ReturnType<typeof discharge>, age: number) {
    shot.age = age
    shot.root.visible = age < .7
    shot.uniforms.age.value = age
    const reach = shot.uniforms.reach.value
    for (const [i, ring] of shot.rings.entries()) {
      const t = age - i * .025
      ring.visible = t >= 0 && t < .44
      if (!ring.visible) continue
      ring.position.z = Math.min(reach * .98, (i ? i * 2.6 : .05) + t * (i ? 29 : 2))
      ring.scale.setScalar(1.1 + i * .32 + Math.sqrt(t) * (i ? 3.1 : 4.8))
      ring.material.uniforms.time.value = i * 2.4 + t * 6
      ring.material.uniforms.strength.value = (1 - MathUtils.smoothstep(t, .025, .44)) * .66
      ring.material.uniforms.petals.value = 0
    }
  }
}

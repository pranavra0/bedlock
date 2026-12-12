import {
  Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial,
  type Object3D,
} from 'three'
import { atmosphereGLSL, type EnvironmentMaterials } from './materials'
import type { Quality } from './palette'

const vents = [
  { root: [-76, 57, -139], rise: 18, width: 6.7, drift: 14, density: .58, steam: 1, salt: 12.6 },
  { root: [-31, 57, -139], rise: 15, width: 5.7, drift: 9, density: .49, steam: 1, salt: 9.4 },
  { root: [102, 39, -122], rise: 42, width: 12.0, drift: 22, density: .91, steam: 0, salt: .25 },
  { root: [113, 29, -122], rise: 25, width: 6.5, drift: 16, density: .65, steam: 0, salt: 4.3 },
  { root: [65.8, -3.9, -83.2], rise: 5.5, width: 6.7, drift: 11, density: .49, steam: 1, salt: 7.4 },
  { root: [-91.6, -4.8, -66.2], rise: 6.8, width: 7.4, drift: 15, density: .43, steam: 1, salt: 10.2 },
] as const

export function addSluiceSteam(root: Object3D, materials: EnvironmentMaterials, quality: Quality) {
  const plane = new PlaneGeometry(2, 2)
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position', plane.getAttribute('position'))
  const count = quality === 'low' ? 6 : 8
  const emitters: number[] = [], motions: number[] = [], pigments: number[] = []
  for (const { root, rise, width, drift, density, steam, salt } of vents) {
    if (!steam) {
      emitters.push(...root, -1)
      motions.push(rise, width, drift, salt)
      pigments.push(density, steam)
    }
    for (let i = 0; i < count; i++) {
      emitters.push(...root, i / count)
      motions.push(rise, width, drift, salt + i * 2.19)
      pigments.push(density, steam)
    }
  }
  geometry.instanceCount = pigments.length / 2
  geometry.setAttribute('emitter', new InstancedBufferAttribute(new Float32Array(emitters), 4))
  geometry.setAttribute('motion', new InstancedBufferAttribute(new Float32Array(motions), 4))
  geometry.setAttribute('pigment', new InstancedBufferAttribute(new Float32Array(pigments), 2))
  const smoke = new Mesh(geometry, new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: {
      ...materials.atmosphere,
      uInk: { value: new Color(0x493f57) },
      uAsh: { value: new Color(0x887687) },
      uMist: { value: new Color(0xbbc8d0) },
      uMistLight: { value: new Color(0xe9e0d3) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 emitter, motion;
      attribute vec2 pigment;
      ${atmosphereGLSL}
      varying vec2 vBrush, vKey;
      varying vec3 vAir;
      varying vec4 vPuff;
      varying float vAge, vVisibility;
      void main() {
        bool source = emitter.w < 0.0;
        float life = source ? .025 + .008 * sin(uTime * 2.2 + motion.w)
          : fract(emitter.w + uTime * mix(.068, .128, pigment.y));
        float drift = pow(life, mix(1.57, .89, pigment.y));
        float turn = motion.w * .94 + life * 3.8;
        float curl = sin(life * 9.0 + emitter.x) * smoothstep(.04, .33, life);
        float downwind = drift * motion.z * mix(-.31, .37, pigment.y);
        vec3 center = emitter.xyz + vec3(motion.z * drift + curl * motion.y * .23,
          life * motion.x, downwind + cos(turn) * motion.y * life * .24);
        float radius = motion.y * (.18 + .78 * smoothstep(.0, .86, life)) * (.89 + .15 * sin(motion.w));
        float angle = .34 * sin(turn) - drift * .44 * (1.0 - pigment.y);
        vec2 p = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * position.xy;
        vec4 cameraPuff = viewMatrix * vec4(center, 1.0);
        vec3 ray = center - cameraPosition;
        float distanceToEye = length(ray);
        vVisibility = 1.0 - fieldFogOpacity(distanceToEye);
        float air = veil(cameraPosition, center, distanceToEye);
        vAir = horizonColor(ray / max(distanceToEye, .01));
        vKey = normalize((mat3(viewMatrix) * uSun).xy + vec2(0.0, .001));
        float span = source ? .77 : smoothstep(0.0, .047, life) * (1.0 - smoothstep(.61, .99, life));
        float aspect = mix(1.27 - .25 * life, .48 - .16 * life, pigment.y);
        cameraPuff.xy += p * radius * vec2(1.0, aspect);
        gl_Position = projectionMatrix * cameraPuff;
        vBrush = position.xy;
        vPuff = vec4(motion.w + life * .78, span * pigment.x, pigment.y, air);
        vAge = life;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk, uAsh, uMist, uMistLight;
      uniform sampler2D uSurfaceNoise;
      varying vec2 vBrush, vKey;
      varying vec3 vAir;
      varying vec4 vPuff;
      varying float vAge, vVisibility;

      float lobe(vec2 p, vec2 center, float radius) {
        vec2 q = p - center;
        return radius * radius - dot(q, q);
      }

      void main() {
        vec2 p = vBrush;
        float curl = sin(vPuff.x * 1.8);
        float body = max(max(lobe(p, vec2(-.24, -.17), .59), lobe(p, vec2(.25, .10), .53)),
          lobe(p, vec2(.30 * curl, .34), .46));
        float stray = lobe(p, vec2(-.51 * curl, .58), .24 + .06 * curl);
        vec2 brush = (p * 4.2 + vec2(vPuff.x, -vPuff.x * .62)) / 32.0;
        float grain = texture2D(uSurfaceNoise, brush).r - .5;
        float age = smoothstep(.63, .97, vAge);
        float edge = max(body - age * .23, stray - .14 + age * .17) + grain * .31;
        float aa = clamp(fwidth(edge) * .68, .006, .056);
        float core = smoothstep(-aa, aa, edge);
        float soft = smoothstep(-.13, .14, edge);
        float opacity = mix(core, mix(soft, core, .22), vPuff.z) * vPuff.y * vVisibility;
        if (opacity < .008) discard;
        float light = dot(p, vKey) + grain * .66 - smoothstep(.04, .40, edge) * .21;
        float plane = smoothstep(.16, .21, light);
        float veilLight = smoothstep(-.06, .43, light);
        vec3 ink = mix(uInk, uMist, vPuff.z);
        vec3 ash = mix(uAsh, uMistLight, vPuff.z);
        vec3 color = mix(ink, ash, mix(plane * .69, veilLight * .76, vPuff.z));
        color = mix(color, vAir, vPuff.w * mix(.46, .74, vPuff.z));
        gl_FragColor = vec4(color, opacity * (1.0 - vPuff.w * mix(.21, .48, vPuff.z)));
        #include <colorspace_fragment>
      }
    `,
  }))
  smoke.name = 'Windblown outfalls and stack exhaust'
  smoke.frustumCulled = false
  root.add(smoke)
}

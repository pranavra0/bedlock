import {
  BackSide, BufferAttribute, BufferGeometry, Color, Mesh, Points, ShaderMaterial, SphereGeometry,
  type Camera, type Scene,
} from 'three'
import { atmosphereGLSL, type EnvironmentMaterials } from './materials'
import type { KitFrame } from './kit'
import { palette } from './palette'

export function addAtmosphere(scene: Scene, materials: EnvironmentMaterials) {
  const sky = new Mesh(new SphereGeometry(1, 32, 16), new ShaderMaterial({
    side: BackSide, depthWrite: false, toneMapped: false,
    uniforms: {
      ...materials.atmosphere,
      uZenith: { value: new Color(palette.skyZenith) },
      uBelow: { value: new Color(palette.skyBelow) },
      uSunColor: { value: new Color(palette.cloudLight) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${atmosphereGLSL}
      varying vec3 vRay;
      uniform vec3 uZenith, uBelow, uSunColor;

      void main() {
        vec3 ray = normalize(vRay);
        vec3 hue = horizonColor(ray);
        hue = mix(hue, uZenith, smoothstep(0.02, 0.83, ray.y));
        hue = mix(hue, uBelow, smoothstep(0.05, 0.58, -ray.y));
        float angle = max(0.0, dot(ray, uSun));
        hue = mix(hue, uSunColor, pow(angle, 22.0) * 0.25 + smoothstep(0.9996, 0.99976, angle) * 0.58);
        gl_FragColor = vec4(hue, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }))
  sky.scale.setScalar(150)
  sky.renderOrder = -10
  sky.frustumCulled = false
  scene.add(sky)

  const time = { value: 0 }
  const dust = makeDust(time)
  scene.add(dust)

  return {
    update(camera: Camera, now: number) {
      sky.position.copy(camera.position)
      time.value = now / 1000
    },
  }
}

function makeDust(time: { value: number }) {
  const geometry = new BufferGeometry()
  const count = 144
  const positions = new Float32Array(count * 3)
  const grains = new Float32Array(count)
  let seed = 627
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  for (let i = 0; i < count; i++) {
    positions.set([random() * 76 - 38, random() ** 1.4 * 15 + 0.2, random() * 77 - 50], i * 3)
    grains[i] = random()
  }
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('grain', new BufferAttribute(grains, 1))
  const dust = new Points(geometry, new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { time, tint: { value: new Color(palette.cloudLight) } },
    vertexShader: /* glsl */ `
      uniform float time;
      attribute float grain;
      varying float opacity, softness;
      void main() {
        float phase = grain * 34.0;
        vec3 p = position + vec3(sin(time * 0.38 + phase) * 0.8, sin(time * 0.54 + phase) * 0.65,
          cos(time * 0.30 + phase) * 0.7);
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        float d = length(view.xyz);
        softness = step(0.8, grain);
        gl_PointSize = clamp((12.0 + grain * 38.0) / max(d, 1.0), 1.0, 5.5) + softness * 1.4;
        opacity = smoothstep(1.25, 4.0, d) * (1.0 - smoothstep(20.0, 53.0, d))
          * (0.14 + grain * 0.29) * (0.72 + 0.28 * sin(phase + time * 0.67));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      varying float opacity, softness;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float alpha = (1.0 - smoothstep(0.12, 1.0, r)) * opacity;
        gl_FragColor = vec4(tint, alpha * mix(0.85, 0.46, softness));
        #include <colorspace_fragment>
      }
    `,
  }))
  dust.frustumCulled = false
  return dust
}

export function addCloudBank(frame: KitFrame, width: number, height: number, depth: number, roll: number, scale: number) {
  frame.part('cloud', [-width * 0.19, 0, 0], [width * 0.63, height * 0.50, depth], 'cloud', [0.13, 0.1, roll])
  frame.part('cloud', [-width * 0.32, height * 0.29, 0], [width * 0.32, height * 0.79, depth * 0.87], 'cloud', [0.28, 0, roll])
  frame.part('cloud', [width * 0.05, height * 0.61, -depth * 0.18], [width * 0.36, height * scale, depth], 'cloud', [-0.13, 0, roll])
  frame.part('cloud', [width * 0.37, height * 0.28, 0], [width * 0.34, height * 0.66, depth * 0.77], 'cloud', [0, 0, roll])
  frame.part('cloud', [width * 0.51, -height * 0.12, -depth * 0.27], [width * 0.45, height * 0.32, depth * 0.67], 'cloud', [0, 0.22, roll])
  frame.part('cloud', [-width * 0.54, -height * 0.15, -depth * 0.3], [width * 0.26, height * 0.28, depth * 0.71], 'cloud', [-0.4, 0.10, roll])
  if (scale > 0.93) {
    frame.part('cloud', [width * 0.19, height * 0.89, -depth * 0.32], [width * 0.19, height * 0.93, depth * 0.79], 'cloud', [0.14, 0.24, roll])
  }
}

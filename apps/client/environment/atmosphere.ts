import {
  BackSide, Color, Mesh, ShaderMaterial, SphereGeometry,
  type Camera, type Scene,
} from 'three'
import { atmosphereGLSL, type EnvironmentMaterials } from './materials'
import { palette } from './palette'

export function addAtmosphere(scene: Scene, materials: EnvironmentMaterials) {
  const sky = new Mesh(new SphereGeometry(1, 32, 16), new ShaderMaterial({
    side: BackSide, depthWrite: false, toneMapped: false,
    uniforms: {
      ...materials.atmosphere,
      uZenith: { value: new Color(palette.skyZenith) },
      uBelow: { value: new Color(palette.skyBelow) },
      uCloud: { value: new Color(palette.cloud) },
      uCloudLight: { value: new Color(palette.cloudLight) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${atmosphereGLSL}
      varying vec3 vRay;
      uniform vec3 uZenith, uBelow, uCloud, uCloudLight;

      float lobe(vec2 p, vec2 center, vec2 span) {
        return 1.0 - length((p - center) / span);
      }

      vec2 cloud(vec2 point, vec2 center, vec2 scale, float tilt) {
        vec2 p = (point - center) / scale;
        p.y -= p.x * tilt;
        float cap = max(lobe(p, vec2(-0.38, 0.02), vec2(0.64, 0.26)),
          lobe(p, vec2(0.08, 0.14), vec2(0.48, 0.45)));
        cap = max(cap, lobe(p, vec2(0.43, 0.04), vec2(0.43, 0.27)));
        cap = max(cap, lobe(p, vec2(0.81, -0.12), vec2(0.38, 0.14)));
        float base = p.y + 0.22 + 0.023 * sin(17.0 * p.x);
        float edge = min(cap + 0.045 * sin(p.x * 29.0 + p.y * 11.0), base * 3.0);
        float coverage = smoothstep(-0.037, 0.037, edge);
        float bounce = smoothstep(-0.015, 0.025, p.y + 0.1 * p.x + 0.06 * sin(p.x * 11.0));
        return vec2(coverage, bounce);
      }

      vec3 paintCloud(vec3 sky, vec2 mask, float elevation) {
        vec3 pigment = mix(uCloud, uCloudLight, mask.y * 0.85);
        return mix(sky, pigment, mask.x * smoothstep(-0.01, 0.13, elevation) * 0.87);
      }

      void main() {
        vec3 ray = normalize(vRay);
        vec3 hue = horizonColor(ray);
        hue = mix(hue, uZenith, smoothstep(0.02, 0.83, ray.y));
        hue = mix(hue, uBelow, smoothstep(0.05, 0.58, -ray.y));
        float elevation = asin(ray.y);
        float heading = atan(ray.x, -ray.z);
        vec2 p = vec2(heading, elevation);
        hue = paintCloud(hue, cloud(p, vec2(-0.67, 0.30), vec2(0.55, 0.38), 0.26), elevation);
        hue = paintCloud(hue, cloud(p, vec2(0.81, 0.16), vec2(0.52, 0.16), -0.13), elevation);
        hue = paintCloud(hue, cloud(p, vec2(1.8, 0.48), vec2(0.75, 0.39), 0.21), elevation);
        p.x = mod(heading + 1.7 + 3.141593, 6.283185) - 3.141593;
        hue = paintCloud(hue, cloud(p, vec2(0.02, 0.16), vec2(0.48, 0.17), -0.11), elevation);
        hue = paintCloud(hue, cloud(p, vec2(-1.20, 0.39), vec2(0.73, 0.42), -0.19), elevation);
        gl_FragColor = vec4(hue, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }))
  sky.scale.setScalar(150)
  sky.renderOrder = 100
  sky.frustumCulled = false
  scene.add(sky)

  return {
    update(camera: Camera) {
      sky.position.copy(camera.position)
    },
  }
}

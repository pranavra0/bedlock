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
      uniform vec3 uZenith, uBelow;

      void main() {
        vec3 ray = normalize(vRay);
        vec3 hue = horizonColor(ray);
        hue = mix(hue, uZenith, smoothstep(0.02, 0.83, ray.y));
        hue = mix(hue, uBelow, smoothstep(0.05, 0.58, -ray.y));
        gl_FragColor = vec4(hue, 1.0);
        #include <colorspace_fragment>
      }
    `,
  }))
  sky.scale.setScalar(150)
  sky.renderOrder = -10
  sky.frustumCulled = false
  scene.add(sky)

  return {
    update(camera: Camera) {
      sky.position.copy(camera.position)
    },
  }
}

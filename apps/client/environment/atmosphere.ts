import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, type Camera, type Scene } from 'three'
import { makeCloudBanks } from './clouds'
import { atmosphereGLSL, type EnvironmentMaterials } from './materials'
import { palette } from './palette'

const skyColor = /* glsl */ `
  ${atmosphereGLSL}
  varying vec3 vRay;
  uniform vec3 uZenith, uBelow, uCloudLight;

  vec3 skyGradient(vec3 ray) {
    vec3 horizon = horizonColor(ray);
    vec3 hue = mix(horizon, uZenith, smoothstep(-.045, .51, ray.y));
    float solarVeil = smoothstep(.72, .995, dot(ray, uSun));
    hue = mix(hue, uSkyWarm, .23 * solarVeil);
    return mix(hue, uBelow, smoothstep(.05, .64, -ray.y));
  }
`

export function addAtmosphere(scene: Scene, materials: EnvironmentMaterials) {
  const uniforms = {
    ...materials.atmosphere,
    uZenith: { value: new Color(palette.skyZenith) },
    uBelow: { value: new Color(palette.skyBelow) },
    uCloud: { value: new Color(palette.cloud) },
    uCloudLight: { value: new Color(palette.cloudLight) },
  }
  const sky = new Mesh(new SphereGeometry(1, 32, 16), new ShaderMaterial({
    side: BackSide, depthWrite: false, toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${skyColor}
      void main() {
        gl_FragColor = vec4(skyGradient(normalize(vRay)), 1.0);
        #include <colorspace_fragment>
      }
    `,
  }))
  // The cloud contours live on a second dome, generated from the same billows and
  // distance fields as their interior shading. Only covered pixels run this shader.
  const clouds = new Mesh(makeCloudBanks(), new ShaderMaterial({
    depthWrite: false, transparent: true, toneMapped: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      varying vec4 vBrush, vPigment;
      attribute vec4 pigment;
      attribute vec4 brush;
      uniform float uTime;
      void main() {
        float drift = .013 * sin(uTime * .022);
        vRay = vec3(position.x + position.z * drift, position.y, position.z - position.x * drift);
        vPigment = pigment;
        vBrush = brush;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(vRay, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${skyColor}
      uniform vec3 uCloud;
      varying vec4 vBrush, vPigment;
      void main() {
        vec3 ray = normalize(vRay);
        float aa = clamp(fwidth(vBrush.x) * .69, .0025, .032);
        float cover = smoothstep(-aa, aa, vBrush.x) * smoothstep(.01, .105, ray.y);
        cover *= mix(smoothstep(-.014, .095, vBrush.x) * .82, 1.0, vPigment.w);
        if (cover < .006) discard;
        float rimWidth = mix(-.023, .008, smoothstep(.23, .65, vPigment.z));
        float silver = (1.0 - smoothstep(rimWidth - aa, rimWidth + aa, vBrush.y))
          * smoothstep(.19, .44, vPigment.z) * smoothstep(-.28, -.03, vBrush.z);
        float fold = vBrush.w;
        float face = smoothstep(.065, .105, vBrush.z) * (1.0 - smoothstep(-.016, .018, fold));
        vec3 cloudShadow = uCloud * vec3(.71, .79, 1.06);
        vec3 cloudFace = mix(uCloud, uCloudLight, .17);
        vec3 pigment = mix(cloudShadow, cloudFace, face);
        float crest = (1.0 - smoothstep(.006, .031, abs(fold))) * smoothstep(.015, .14, vBrush.z)
          * smoothstep(.042, .13, vBrush.x) * smoothstep(.38, .62, vPigment.z);
        pigment = mix(pigment, uCloudLight, max(silver * .94, crest * .76) * vPigment.y);
        pigment = mix(mix(uCloud, uCloudLight, .64), pigment, vPigment.w);
        float baseHaze = (1.0 - smoothstep(-.48, -.10, vBrush.z)) * .26 * vPigment.w;
        pigment = mix(pigment, skyGradient(ray), mix(vPigment.x, 1.0, baseHaze));
        gl_FragColor = vec4(pigment, cover);
        #include <colorspace_fragment>
      }
    `,
  }))
  sky.scale.setScalar(150)
  sky.renderOrder = 100
  sky.frustumCulled = false
  clouds.renderOrder = -100
  clouds.frustumCulled = false
  sky.add(clouds)
  scene.add(sky)
  return { update(camera: Camera) { sky.position.copy(camera.position) } }
}

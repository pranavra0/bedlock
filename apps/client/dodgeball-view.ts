import {
  Mesh, ShaderMaterial, SphereGeometry, SRGBColorSpace, TextureLoader, UniformsLib, UniformsUtils, Vector3,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { explosionLightingGLSL, explosionLightUniforms } from './explosion-lighting'
import { readQuality, style } from './environment/palette'

export async function loadDodgeball() {
  const texture = await new TextureLoader().loadAsync(import.meta.env.BASE_URL + 'textures/dodgeball.webp')
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  const material = new ShaderMaterial({
    fog: true,
    toneMapped: false,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      ...explosionLightUniforms,
      rubber: { value: texture },
      expiryFlash: { value: 0 },
      sun: { value: new Vector3(...style.sun.direction) },
    },
    vertexShader: /* glsl */ `
      varying vec2 surfaceUv;
      varying vec3 worldNormal, worldPoint;
      #include <fog_pars_vertex>

      void main() {
        surfaceUv = uv;
        worldNormal = mat3(modelMatrix) * normal;
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D rubber;
      uniform vec3 sun;
      uniform float expiryFlash;
      varying vec2 surfaceUv;
      varying vec3 worldNormal, worldPoint;
      #include <fog_pars_fragment>
      ${explosionLightingGLSL}

      void main() {
        vec3 paint = texture2D(rubber, surfaceUv).rgb;
        vec3 normal = normalize(worldNormal);
        float incidence = dot(normal, sun);
        float edge = fwidth(incidence) * 0.5 + 0.015;
        float lit = smoothstep(0.19 - edge, 0.19 + edge, incidence);
        vec3 shadow = paint * vec3(0.36, 0.44, 0.60) + vec3(0.003, 0.006, 0.014);
        vec3 light = paint * vec3(1.16, 1.10, 1.03) + vec3(0.011, 0.011, 0.013);
        float facing = dot(normal, normalize(cameraPosition - worldPoint));
        float rim = (1.0 - smoothstep(0.16, 0.25, facing)) * smoothstep(0.34, 0.56, incidence);
        vec3 body = mix(mix(shadow, light, lit), vec3(0.87, 0.92, 0.95), rim * 0.18);
        gl_FragColor = vec4(mix(body + explosionLight(worldPoint, normal, paint), vec3(1.0, 0.88, 0.82), expiryFlash), 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  const tier = readQuality(location.search)
  const segments = tier === 'low' ? 24 : tier === 'medium' ? 32 : 40
  const mesh = new Mesh(new SphereGeometry(pilotAbilities.dodgeball.radius, segments, Math.round(segments * .6)), material)
  return { mesh, texture }
}

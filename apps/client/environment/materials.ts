import {
  Color, Matrix4, MeshToonMaterial, ShaderMaterial, Vector3, Vector4, type DepthTexture, type MeshToonMaterialParameters,
} from 'three'
import { characterLightingGLSL, characterUniforms, type CharacterFinish } from '../character/lighting'
import { palette, style } from './palette'

export const staticShadowLayer = 1

const surfaces = {
  pavement: { color: palette.pavement },
  bank: { color: palette.bank },
  concrete: { color: palette.concrete },
  steel: { color: palette.steel, rim: 0.18 },
  ramp: { color: palette.roof },
  trim: { color: palette.trim },
  facade: { color: palette.facade },
  recess: { color: 0x283741 },
  hazard: { color: palette.hazard, rim: 0.16 },
  lane: { color: palette.lane },
} satisfies Record<string, { color: number; rim?: number }>

export type Finish = keyof typeof surfaces

export const atmosphereGLSL = /* glsl */ `
  uniform vec3 uSun, uSkyHorizon, uSkyWarm;
  uniform vec4 uFog;
  uniform float uFogMax, uSunWarmth;

  float sunward(vec3 ray) {
    vec3 horizonRay = normalize(vec3(ray.x, max(ray.y * 0.5, 0.0001), ray.z));
    vec3 sunRay = normalize(vec3(uSun.x, uSun.y * 0.5, uSun.z));
    return pow(max(0.0, dot(horizonRay, sunRay)), 5.0);
  }

  vec3 horizonColor(vec3 ray) {
    return mix(uSkyHorizon, uSkyWarm, sunward(ray) * uSunWarmth);
  }

  float veil(vec3 start, vec3 end, float distanceToEye) {
    vec3 h = max(vec3(start.y, (start.y + end.y) * 0.5, end.y) - uFog.y, 0.0);
    vec3 density = exp(-h * uFog.z);
    float heightDensity = dot(density, vec3(0.16667, 0.66666, 0.16667));
    float opticalDepth = distanceToEye * uFog.x * mix(0.29, 1.12, heightDensity);
    return min(uFogMax, 1.0 - exp(-opticalDepth)) * smoothstep(uFog.w, uFog.w + 22.0, distanceToEye);
  }
`

const atmosphere = {
  uSun: { value: new Vector3(...style.sun.direction).normalize() },
  uSkyHorizon: { value: new Color(palette.skyHorizon) },
  uSkyWarm: { value: new Color(palette.skyWarm) },
  uFog: { value: new Vector4(style.fog.density, style.fog.baseHeight, style.fog.falloff, style.fog.near) },
  uFogMax: { value: style.fog.max },
  uSunWarmth: { value: style.fog.sunWarmth },
}

const lighting = {
  ...atmosphere,
  uShadowTint: { value: new Color(palette.shadow) },
  uSunTint: { value: new Color(palette.sun) },
  uRimTint: { value: new Color(palette.rim) },
  uThreshold: { value: style.sun.threshold as number },
  uRimWidth: { value: style.rim.threshold },
  uRimStrength: { value: style.rim.strength as number },
  uShade: { value: style.shadow.tint as number },
  uSunDepth: { value: null as DepthTexture | null },
  uSunMatrix: { value: new Matrix4() },
  uShadowBias: { value: style.shadow.bias },
  uShadowTexel: { value: 1 / style.shadow.resolution },
}

const lightingGLSL = /* glsl */ `
  ${atmosphereGLSL}
  uniform vec3 uShadowTint, uSunTint, uRimTint;
  uniform float uThreshold, uRimWidth, uRimStrength, uRimScale, uShade, uShadowBias, uShadowTexel;
  uniform sampler2D uSunDepth;
  uniform mat4 uSunMatrix;

  float castLight(vec3 world, vec3 normal, float incidence) {
    vec3 coord = (uSunMatrix * vec4(world + normal * 0.065, 1.0)).xyz * 0.5 + 0.5;
    if (any(lessThan(coord, vec3(0.0))) || any(greaterThan(coord, vec3(1.0)))) return 1.0;
    float slope = sqrt(max(0.0, 1.0 - incidence * incidence)) / max(incidence, 0.25);
    float depth = coord.z - max(uShadowBias, slope * uShadowTexel * 0.85);
    vec2 offset = vec2(uShadowTexel * 0.72, 0.0);
    return (step(depth, texture2D(uSunDepth, coord.xy + offset).r)
      + step(depth, texture2D(uSunDepth, coord.xy - offset).r)
      + step(depth, texture2D(uSunDepth, coord.xy + offset.yx).r)
      + step(depth, texture2D(uSunDepth, coord.xy - offset.yx).r)) * 0.25;
  }

  vec3 cel(vec3 paint, vec3 world, vec3 normal, vec3 eye) {
    float incidence = dot(normal, uSun);
    float aa = clamp(fwidth(incidence), 0.012, 0.09);
    float lit = smoothstep(uThreshold - aa, uThreshold + aa, incidence);
    if (lit > 0.0) lit *= castLight(world, normal, incidence);
    vec3 shadow = mix(paint * 0.45, uShadowTint, uShade);
    vec3 sun = paint * mix(vec3(1.15), uSunTint * 1.15, 0.27) + uSunTint * 0.012;
    float edge = abs(dot(normal, eye));
    float rim = (1.0 - smoothstep(uRimWidth * 0.62, uRimWidth, edge)) * smoothstep(0.17, 0.66, incidence);
    return mix(mix(shadow, sun, lit), uRimTint, rim * uRimStrength * uRimScale);
  }

  vec3 aerial(vec3 paint, vec3 world, vec3 ray, float distanceToEye) {
    return mix(paint, horizonColor(ray), veil(cameraPosition, world, distanceToEye));
  }
`

export class CelMaterial extends MeshToonMaterial {
  constructor(parameters?: MeshToonMaterialParameters, private readonly finish: number | CharacterFinish = 1) {
    super(parameters)
    this.fog = false
    this.toneMapped = false
  }

  override onBeforeCompile(shader: Parameters<MeshToonMaterial['onBeforeCompile']>[0]) {
    const actor = typeof this.finish !== 'number'
    Object.assign(shader.uniforms, actor ? { ...atmosphere, ...characterUniforms(this.finish as CharacterFinish) }
      : { ...lighting, uRimScale: { value: this.finish } })
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_toon_pars_fragment>',
        (actor ? atmosphereGLSL + characterLightingGLSL : lightingGLSL) + '\nvarying vec3 vViewPosition;')
      .replace(/#include <lights_toon_fragment>[\s\S]*?(?=#include <opaque_fragment>)/, /* glsl */ `
        mat3 toWorld = transpose(mat3(viewMatrix));
        vec3 fromEye = toWorld * -vViewPosition;
        float distanceToEye = length(fromEye);
        vec3 world = cameraPosition + fromEye;
        vec3 ray = fromEye / max(distanceToEye, 0.001);
        vec3 worldNormal = normalize(toWorld * normal);
        ${actor ? /* glsl */ `
          vec3 outgoingLight = mix(shadeActor(diffuseColor.rgb, worldNormal, -ray) + totalEmissiveRadiance,
            horizonColor(ray), 0.16 * veil(cameraPosition, world, distanceToEye));
        ` : /* glsl */ `
          vec3 outgoingLight = aerial(cel(diffuseColor.rgb, world, worldNormal, -ray)
            + totalEmissiveRadiance, world, ray, distanceToEye);
        `}
      `)
  }

  override customProgramCacheKey() {
    return typeof this.finish !== 'number' ? 'cel-actor' : 'cel-world'
  }
}

export class EnvironmentMaterials {
  readonly atmosphere = atmosphere
  private readonly cache = new Map<Finish, ShaderMaterial>()

  constructor(soft = false) {
    lighting.uThreshold.value = soft ? 0.15 : style.sun.threshold
    lighting.uRimStrength.value = soft ? 0.31 : style.rim.strength
    lighting.uShade.value = soft ? 0.48 : style.shadow.tint
  }

  get(finish: Finish) {
    const cached = this.cache.get(finish)
    if (cached) return cached
    const surface = surfaces[finish]
    const material = new ShaderMaterial({
      toneMapped: false,
      defines: { PAVEMENT: Number(finish === 'pavement'), CONCRETE: Number(finish === 'concrete' || finish === 'facade') },
      uniforms: {
        ...lighting,
        uColor: { value: new Color(surface.color) },
        uRimScale: { value: 'rim' in surface ? surface.rim : 0 },
      },
      vertexShader, fragmentShader,
    })
    this.cache.set(finish, material)
    return material
  }

  setSunDepth(depth: DepthTexture, matrix: Matrix4) {
    lighting.uSunDepth.value = depth
    lighting.uShadowTexel.value = 1 / (depth.image.width ?? style.shadow.resolution)
    lighting.uSunMatrix.value.copy(matrix)
  }
}

const vertexShader = /* glsl */ `
  varying vec3 vWorld, vNormal;

  void main() {
    mat4 transform = modelMatrix;
    #ifdef USE_INSTANCING
      transform *= instanceMatrix;
    #endif
    mat3 basis = mat3(transform);
    vec3 scaleSquared = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
    vNormal = normalize(basis * (normal / scaleSquared));
    vWorld = (transform * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  ${lightingGLSL}
  uniform vec3 uColor;
  varying vec3 vWorld, vNormal;

  void main() {
    vec3 toEye = cameraPosition - vWorld;
    float distanceToEye = length(toEye);
    vec3 eye = toEye / max(distanceToEye, 0.001);
    vec3 normal = normalize(vNormal);
    vec3 paint = uColor;
    #if PAVEMENT == 1
      vec2 slab = (vWorld.xz + vec2(0.75, 1.2)) / vec2(8.4, 6.5);
      slab.x += mod(floor(slab.y), 2.0) * 0.5;
      vec2 edge = 0.5 - abs(fract(slab) - 0.5);
      float seam = min(edge.x, edge.y);
      float contrast = 1.0 - smoothstep(20.0, 55.0, distanceToEye);
      float mottling = fract(sin(dot(floor(slab), vec2(127.1, 311.7))) * 43758.55);
      paint *= 0.94 + mottling * 0.11 - (1.0 - smoothstep(0.0, 0.005 + fwidth(seam), seam)) * contrast * 0.22;
    #elif CONCRETE == 1
      if (abs(normal.y) < 0.65 && distanceToEye < 48.0) {
        float across = abs(normal.z) > 0.71 ? vWorld.x : vWorld.z;
        float joint = abs(fract((across + 0.18) / 4.8) - 0.5);
        float seam = smoothstep(0.487 - fwidth(joint), 0.498, joint);
        float runoff = sin(across * 0.49) * sin(across * 1.29 + vWorld.y * 0.26);
        float stains = smoothstep(0.38, 0.8, runoff) * (1.0 - smoothstep(-0.5, 5.0, vWorld.y));
        float damp = 1.0 - smoothstep(0.05, 0.73, vWorld.y);
        paint *= 1.0 - (seam * 0.18 + stains * 0.17 + damp * 0.10) * (1.0 - smoothstep(24.0, 48.0, distanceToEye));
      }
    #endif
    gl_FragColor = vec4(aerial(cel(paint, vWorld, normal, eye), vWorld, -eye, distanceToEye), 1.0);
    #include <colorspace_fragment>
  }
`

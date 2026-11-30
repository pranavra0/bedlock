import {
  Color, Matrix4, ShaderMaterial, Vector2, Vector3, Vector4, type DepthTexture, type Texture,
} from 'three'
import { palette, style } from './palette'

export const staticShadowLayer = 1
export const emissionLayer = 2

const pattern = { plain: 0, slabs: 1, facade: 2, panels: 3, tread: 4 } as const
type Surface = {
  color: number
  pattern?: keyof typeof pattern
  edge?: number
  emit?: number
  unlit?: boolean
  cloud?: boolean
}
const surfaces = {
  pavement: { color: palette.pavement, pattern: 'slabs' },
  concrete: { color: palette.concrete, pattern: 'panels', edge: 0.8 },
  slate: { color: palette.slate, edge: 0.7 },
  steel: { color: palette.steel, pattern: 'panels', edge: 0.8 },
  roof: { color: palette.roof, edge: 1 },
  ramp: { color: palette.roof, pattern: 'tread', edge: 0.8 },
  trim: { color: palette.trim, edge: 0.45 },
  recess: { color: palette.recess },
  facade: { color: palette.facade, pattern: 'facade', edge: 0.72 },
  distance: { color: palette.distance, edge: 0.32 },
  hazard: { color: palette.hazard, edge: 0.31 },
  lane: { color: palette.lane },
  amber: { color: palette.amber, emit: style.emission.fixture },
  window: { color: palette.amber, emit: style.emission.distantWindow },
  lamp: { color: palette.lampCore, emit: style.emission.fixture },
  relic: { color: palette.relic, emit: style.emission.landmark },
  objective: { color: palette.signInk, edge: 0.66, emit: style.emission.landmark },
  cloud: { color: palette.cloud, cloud: true },
  sign: { color: palette.signInk, unlit: true },
} as const satisfies Record<string, Surface>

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

export class EnvironmentMaterials {
  readonly atmosphere = {
    uSun: { value: new Vector3(...style.sun.direction).normalize() },
    uSkyHorizon: { value: new Color(palette.skyHorizon) },
    uSkyWarm: { value: new Color(palette.skyWarm) },
    uFog: { value: new Vector4(style.fog.density, style.fog.baseHeight, style.fog.falloff, style.fog.near) },
    uFogMax: { value: style.fog.max },
    uSunWarmth: { value: style.fog.sunWarmth },
  }

  private readonly shared = {
    ...this.atmosphere,
    uShadowTint: { value: new Color(palette.shadow) },
    uSunTint: { value: new Color(palette.sun) },
    uRimTint: { value: new Color(palette.rim) },
    uWindow: { value: new Color(palette.amber) },
    uCloudLight: { value: new Color(palette.cloudLight) },
    uBands: { value: new Vector2(...style.sun.bands) },
    uRim: { value: new Vector4(style.rim.threshold, style.rim.inner, style.rim.strength, style.rim.width) },
    uShade: { value: style.shadow.tint },
    uSunDepth: { value: null as DepthTexture | null },
    uSunMatrix: { value: new Matrix4() },
    uShadowBias: { value: style.shadow.bias },
    uShadowTexel: { value: 1 / style.shadow.resolution },
    uSceneDepth: { value: null as DepthTexture | null },
    uViewport: { value: new Vector2() },
    uEmissionPass: { value: false },
  }

  private readonly cache = new Map<Finish, ShaderMaterial>()

  get(finish: Finish) {
    const cached = this.cache.get(finish)
    if (cached) return cached
    const material = this.create(surfaces[finish])
    this.cache.set(finish, material)
    return material
  }

  sign(ink: Texture) {
    const material = this.create(surfaces.sign)
    material.defines.INK = 1
    material.uniforms.uInk = { value: ink }
    return material
  }

  emits(finish: Finish) {
    return 'emit' in surfaces[finish]
  }

  setSunDepth(depth: DepthTexture, matrix: Matrix4) {
    this.shared.uSunDepth.value = depth
    this.shared.uShadowTexel.value = 1 / (depth.image.width ?? style.shadow.resolution)
    this.shared.uSunMatrix.value.copy(matrix)
  }

  setViewport(width: number, height: number) {
    this.shared.uViewport.value.set(width, height)
  }

  emissionPass(depth: DepthTexture | null) {
    // Keep the sampler unbound when this texture is the active depth attachment.
    this.shared.uSceneDepth.value = depth
    this.shared.uEmissionPass.value = depth !== null
    for (const material of this.cache.values()) {
      if (material.uniforms.uEmit.value > 0) material.uniformsNeedUpdate = true
    }
  }

  private create(surface: Surface) {
    return new ShaderMaterial({
      toneMapped: false,
      defines: {
        PATTERN: pattern[surface.pattern ?? 'plain'], CLOUD: Number(!!surface.cloud),
        UNLIT: Number(!!surface.unlit), EMITTER: Number(!!surface.emit),
      },
      uniforms: {
        ...this.shared,
        uColor: { value: new Color(surface.color) },
        uEdge: { value: surface.edge ?? 0 },
        uEmit: { value: surface.emit ?? 0 },
      },
      vertexShader, fragmentShader,
    })
  }
}

const vertexShader = /* glsl */ `
  varying vec3 vWorld, vNormal, vLocal, vLocalNormal;
  flat varying vec3 vSize, vAnchor;
  varying vec2 vUv;
  varying vec3 vDye;

  void main() {
    mat4 transform = modelMatrix;
    #ifdef USE_INSTANCING
      transform = transform * instanceMatrix;
    #endif
    mat3 basis = mat3(transform);
    vec3 scaleSquared = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
    vSize = sqrt(scaleSquared);
    #if CLOUD == 1
      vNormal = normalize(basis * (normal / vSize));
    #else
      vNormal = normalize(basis * (normal / scaleSquared));
    #endif
    vDye = vec3(1.0);
    #ifdef USE_INSTANCING_COLOR
      vDye = instanceColor;
    #endif
    vLocal = position;
    vLocalNormal = normal;
    vWorld = (transform * vec4(position, 1.0)).xyz;
    vAnchor = transform[3].xyz;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  ${atmosphereGLSL}
  uniform vec3 uColor, uShadowTint, uSunTint, uRimTint, uWindow, uCloudLight;
  uniform vec2 uBands, uViewport;
  uniform vec4 uRim;
  uniform float uShade, uEdge, uEmit, uShadowBias, uShadowTexel;
  uniform bool uEmissionPass;
  uniform sampler2D uSunDepth, uSceneDepth;
  uniform mat4 uSunMatrix;
  #ifdef INK
    uniform sampler2D uInk;
  #endif
  varying vec3 vWorld, vNormal, vLocal, vLocalNormal;
  flat varying vec3 vSize, vAnchor;
  varying vec2 vUv;
  varying vec3 vDye;

  float boxMask(vec2 point, vec2 halfSize) {
    vec2 edge = abs(point) - halfSize;
    float width = max(0.004, max(fwidth(point.x), fwidth(point.y)));
    return 1.0 - smoothstep(-width * 0.45, width * 0.45, max(edge.x, edge.y));
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float sunlight(vec3 normal, float incidence) {
    vec3 coord = (uSunMatrix * vec4(vWorld + normal * 0.065, 1.0)).xyz * 0.5 + 0.5;
    if (any(lessThan(coord, vec3(0.0))) || any(greaterThan(coord, vec3(1.0)))) return 1.0;
    float depth = coord.z - uShadowBias;
    vec2 offset = vec2(uShadowTexel * 0.62, 0.0);
    float light = step(depth, texture2D(uSunDepth, coord.xy + offset).r)
      + step(depth, texture2D(uSunDepth, coord.xy - offset).r)
      + step(depth, texture2D(uSunDepth, coord.xy + offset.yx).r)
      + step(depth, texture2D(uSunDepth, coord.xy - offset.yx).r);
    return mix(1.0, light * 0.25, smoothstep(0.02, 0.25, incidence));
  }

  void main() {
    vec3 toEye = cameraPosition - vWorld;
    float distanceToEye = length(toEye);
    vec3 ray = -toEye / max(distanceToEye, 0.001);
    float mist = veil(cameraPosition, vWorld, distanceToEye);
    vec3 emission = uColor * vDye * uEmit;

    #if EMITTER == 1
      if (uEmissionPass) {
        float depth = texture2D(uSceneDepth, gl_FragCoord.xy / uViewport).r;
        if (gl_FragCoord.z - 0.0000015 > depth) discard;
        gl_FragColor = vec4(emission * (1.0 - mist), 1.0);
        return;
      }
    #endif

    vec3 normal = normalize(vNormal);
    float incidence = dot(normal, uSun);
    float fresnel = 1.0 + dot(normal, ray);
    float middle = step(uBands.x, incidence);
    float lit = step(uBands.y, incidence);
    vec3 paint = uColor * vDye;
    vec3 localAxis = abs(vLocalNormal);
    vec3 metric = (vLocal + 0.5) * vSize;
    vec2 face = abs(vLocalNormal.x) > 0.5 ? metric.zy : metric.xy;
    bool vertical = localAxis.y < 0.5;

    #if PATTERN == 1
      if (!vertical) {
        vec2 slab = (vWorld.xz + vec2(0.75, 1.2)) / vec2(5.5, 5.8);
        slab.x += mod(floor(slab.y), 2.0) * 0.48;
        vec2 cell = fract(slab) - 0.5;
        float detail = 1.0 - smoothstep(23.0, 58.0, distanceToEye);
        float seam = 1.0 - boxMask(cell, vec2(0.494, 0.492));
        paint *= 1.0 + (hash(floor(slab)) - 0.5) * 0.13 - seam * detail * 0.23;
      }
    #elif PATTERN == 2
      if (vertical) {
        vec2 bay = (face + vec2(0.21, 0.0)) / vec2(2.35, 3.5);
        vec2 cell = fract(bay) - 0.5;
        float detail = 1.0 - smoothstep(42.0, 105.0, distanceToEye);
        float pilaster = 1.0 - boxMask(vec2(cell.x, 0.0), vec2(0.445, 1.0));
        float belt = 1.0 - boxMask(vec2(0.0, cell.y), vec2(1.0, 0.446));
        float recess = boxMask(cell - vec2(0.0, 0.04), vec2(0.30, 0.32));
        float pane = boxMask(cell - vec2(0.0, 0.05), vec2(0.228, 0.241));
        float mullion = boxMask(vec2(cell.x, 0.0), vec2(0.031, 1.0));
        float occupied = step(0.83, hash(floor(bay) + floor(vAnchor.xz * 0.87 + 0.4)));
        paint *= 1.0 + detail * (pilaster * 0.12 - belt * 0.11 - recess * 0.39);
        paint = mix(paint, uWindow * 0.35, occupied * pane * (1.0 - mullion) * detail * 0.65);
      }
    #elif PATTERN == 3
      if (vertical) {
        vec2 bay = face / vec2(1.85, max(vSize.y, 0.1));
        float inset = boxMask(fract(bay) - 0.5, vec2(0.43, 0.31));
        paint *= 1.0 - (1.0 - smoothstep(18.0, 47.0, distanceToEye)) * inset * 0.20;
      }
    #elif PATTERN == 4
      if (!vertical) {
        float joint = 1.0 - boxMask(vec2(fract(metric.z / 0.78) - 0.5, 0.0), vec2(0.477, 1.0));
        paint *= 1.0 - joint * 0.18 * (1.0 - smoothstep(17.0, 39.0, distanceToEye));
      }
    #endif

    #ifdef INK
      paint *= texture2D(uInk, vUv).rgb;
    #endif

    #if CLOUD == 1
      float cap = step(-0.34, incidence) * 0.37 + step(0.13, incidence) * 0.49;
      paint = mix(paint * 0.64, uCloudLight, cap);
      float lip = step(0.77, fresnel) * step(-0.37, incidence);
      paint = mix(paint, uCloudLight, lip * 0.53);
      mist *= 0.32;
    #elif UNLIT == 0
      float reach = middle > 0.0 ? sunlight(normal, incidence) : 0.0;
      vec3 shadow = mix(paint * 0.69, uShadowTint, uShade);
      vec3 halfTone = mix(paint, uShadowTint, 0.12);
      vec3 sunlightColor = paint * mix(vec3(1.33), uSunTint * 1.33, 0.28) + uSunTint * 0.018;
      paint = mix(shadow, mix(halfTone, sunlightColor, lit), middle * reach);
      if (vertical && uEdge > 0.0) {
        float top = vSize.y - metric.y;
        float silhouette = step(top, uRim.w) * step(0.64, fresnel + 0.25);
        float base = 1.0 - smoothstep(0.0, min(vSize.y * 0.24, 1.55), metric.y);
        paint *= 1.0 - base * 0.28;
        paint = mix(paint, uRimTint, silhouette * uEdge * (0.28 + lit * 0.10) * (1.0 - smoothstep(39.0, 100.0, distanceToEye)));
      }
      float rim = step(1.0 - uRim.x, fresnel) * 0.45 + step(1.0 - uRim.y, fresnel) * 0.55;
      float facingSun = 0.26 + 0.74 * smoothstep(-0.05, 0.64, incidence);
      paint = mix(paint, uRimTint, rim * facingSun * uRim.z * uEdge);
    #endif

    gl_FragColor = vec4(mix(paint + emission, horizonColor(ray), mist), 1.0);
    #include <colorspace_fragment>
  }
`

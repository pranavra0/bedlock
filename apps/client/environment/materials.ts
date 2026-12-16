import { salvageDeck } from '../../../packages/content/maps/salvage'
import { regions, type RegionId } from '../../../packages/content/maps/paradiso/plan'
import type { SalvagePose } from '../../../packages/shared/combat/salvage'
import {
  Color, DoubleSide, FrontSide, Matrix4, Mesh, MeshToonMaterial, ShaderMaterial, Vector2, Vector3, Vector4, type DepthTexture, type MeshToonMaterialParameters,
} from 'three'
import { characterLightingGLSL, characterUniforms, type CharacterFinish } from '../character/lighting'
import { explosionLightingGLSL, explosionLightUniforms } from '../explosion-lighting'
import { palette, style, type Quality } from './palette'
import { makeSurfaceNoise, paintNoiseGLSL } from './noise'
import { illustratedKind, illustratedMaterialsGLSL } from './illustrated-materials'
import { fieldFogGLSL, fieldFogUniforms } from './field-fog'
import { submergedGLSL, waterCausticGLSL, waterGLSL, waterPaint, waterRippleCount, waterSurface, type WaterOptions, type WaterShape } from './water'

export const staticShadowLayer = 1

/** Shafts burned through the arena by orbital strikes. The environment shaders cut them out of everything. */
export const maxHoles = 32
export const holeUniforms = {
  uHoles: { value: Array.from({ length: maxHoles }, () => new Vector4()) },
  uHoleCount: { value: 0 },
}

export function setHoles(holes: readonly { x: number; z: number; radius: number }[]) {
  holeUniforms.uHoleCount.value = Math.min(maxHoles, holes.length)
  holes.slice(0, maxHoles).forEach((hole, index) =>
    holeUniforms.uHoles.value[index].set(hole.x, hole.z, hole.radius, (hole.x * 12.9898 + hole.z * 78.233) % 6.2832))
}

/** True where a fragment lies inside a burned shaft, with a broken, rocky edge. */
export const holeGLSL = /* glsl */ `
  uniform vec4 uHoles[${maxHoles}];
  uniform int uHoleCount;

  /** Inside any shaft but the one centered on \`self\`: a rim uses it so overlapping shafts read as one hole. */
  bool burnedAwayBesides(vec3 world, vec2 self) {
    for (int i = 0; i < ${maxHoles}; i++) {
      if (i >= uHoleCount) break;
      vec4 hole = uHoles[i];
      vec2 d = world.xz - hole.xy;
      float reach = hole.z + .6;
      if (dot(d, d) > reach * reach) continue;
      vec2 own = hole.xy - self;
      if (dot(own, own) < 1e-4) continue;
      float a = atan(d.y, d.x);
      float edge = hole.z + sin(a * 7. + hole.w) * .22 + sin(a * 13. + hole.w * 2.3) * .14 + sin(a * 23. - hole.w) * .07;
      if (length(d) < edge) return true;
    }
    return false;
  }

  bool burnedAway(vec3 world) { return burnedAwayBesides(world, vec2(1e9)); }
`

/** One of a Paradiso region's broad plane colors from the world plan, in the plain painted finish. */
const regionPlane = (id: RegionId, index: number) => ({ color: regions.find(region => region.id === id)!.palette.planes[index], kind: 11 })

const interiorKind = 23

const surfaces = {
  sunburst0: regionPlane('sunburst', 0), sunburst1: regionPlane('sunburst', 1), sunburst2: regionPlane('sunburst', 2),
  peak0: regionPlane('peak', 0), peak1: regionPlane('peak', 1), peak2: regionPlane('peak', 3),
  highlands0: regionPlane('highlands', 0), highlands1: regionPlane('highlands', 3), highlands2: regionPlane('highlands', 1),
  bloom0: regionPlane('bloom', 3), bloom1: regionPlane('bloom', 2), bloom2: regionPlane('bloom', 1),
  ruins0: regionPlane('ruins', 0), ruins1: regionPlane('ruins', 1), ruins2: regionPlane('ruins', 3),
  sandstone: { color: 0xc38156, kind: illustratedKind.sandstone },
  sandstoneBand: { color: 0xeaad77, kind: illustratedKind.sandstone },
  sandstoneDark: { color: 0xae6d4c, kind: illustratedKind.sandstone },
  cloudport0: regionPlane('cloudport', 0), cloudport1: regionPlane('cloudport', 1), cloudport2: regionPlane('cloudport', 2),
  garden0: regionPlane('garden', 0), garden1: regionPlane('garden', 1), garden2: regionPlane('garden', 2),
  pavement: { color: palette.pavement, kind: 1 },
  asphalt: { color: palette.asphalt, kind: 10 },
  roadConcrete: { color: palette.roadConcrete, kind: 3 },
  roadPaint: { color: palette.roadPaint, kind: 6 },
  bank: { color: palette.bank, kind: 2 },
  concrete: { color: palette.concrete, kind: 3 },
  steel: { color: palette.steel, rim: 0.26, kind: 4 },
  ramp: { color: palette.roof, kind: 4 },
  trim: { color: palette.trim, kind: 0 },
  facade: { color: palette.facade, kind: 3 },
  recess: { color: 0x283741, kind: 0 },
  hazard: { color: palette.hazard, rim: 0.16, kind: 4 },
  plainFacade: { color: palette.facade, kind: 11 },
  plainOxide: { color: palette.hazard, rim: 0.16, kind: illustratedKind.enamel },
  plainSteel: { color: palette.steel, rim: 0.26, kind: illustratedKind.metal },
  plainRamp: { color: palette.roof, kind: 11 },
  plainRoadConcrete: { color: palette.roadConcrete, kind: 11 },
  lane: { color: palette.lane, kind: 6 },
  terrain: { color: palette.terrainGrass, kind: 12 },
  // Scenery models supply their own paint colors.
  toy: { color: 0xffffff, kind: 0 },
  paintedToy: { color: 0xffffff, kind: illustratedKind.enamel },
  metalToy: { color: 0xffffff, kind: illustratedKind.metal },
  // The toy town's decks and bridges in cream concrete, its ramps in road blue-gray.
  townDeck: { color: 0xeadfc8, kind: 11 },
  towerConcrete: { color: 0xbab9b2, kind: 3 },
  towerInk: { color: 0x29213d, kind: 0 },
  towerPlum: { color: 0xc13d76, kind: illustratedKind.enamel },
  towerPorcelain: { color: 0xfff7e9, kind: illustratedKind.porcelain },
  towerApricot: { color: 0xffac69, kind: illustratedKind.porcelain },
  towerRose: { color: 0xff7191, kind: illustratedKind.porcelain },
  towerIndigo: { color: 0x343884, kind: illustratedKind.porcelain },
  towerMarigold: { color: 0xffb524, kind: illustratedKind.enamel },
  towerTwilight: { color: 0x482168, kind: illustratedKind.glass },
  towerGlass: { color: 0x1854aa, kind: illustratedKind.glass },
  towerLip: { color: 0xfa5850, kind: illustratedKind.enamel },
  towerLight: { color: 0xfff5c7, kind: 15 },
  townRamp: { color: 0x8e97aa, kind: 11 },
  // Dusty stone paths over indigo rock.
  caveFloor: { color: 0xad94a0, kind: interiorKind },
  caveWall: { color: 0x334373, kind: interiorKind },
  caveStone: { color: 0x645984, kind: interiorKind },
  caveLedge: { color: 0x383163, kind: interiorKind },
  toyGlow: { color: 0xffffff, kind: 15 },
  // Paradiso's ground: the color carries zone weights per vertex (desert, paving, cool rock), not a paint.
  islandGround: { color: 0xffffff, kind: 16 },
  cliff: { color: palette.cliffWarm, kind: 13 },
  stone: { color: palette.rock, kind: 14 },
  water: { color: 0x698f9a, kind: 7 },
  cascade: { color: 0xcdddcf, kind: 8 },
  ridge: { color: 0x778e99, kind: 5 },
  leaf: { color: 0xffffff, rim: 0.22, kind: 9 },
  // Traversal infrastructure shares white, red and gold, so it never takes a pickup's or ability's hue.
  railRed: { color: 0xd8443c, rim: 0.2, kind: illustratedKind.enamel },
  railWhite: { color: 0xf2efe6, kind: illustratedKind.enamel },
  railSteel: { color: palette.steel, rim: 0.26, kind: illustratedKind.metal },
  railGold: { color: 0xe8b84a, rim: 0.2, kind: illustratedKind.metal },
  railYellow: { color: 0xf2cf3a, rim: 0.2, kind: illustratedKind.enamel },
} satisfies Record<string, { color: number; kind: number; rim?: number }>

export type Finish = keyof typeof surfaces
type MaterialFinish = Finish | 'architecture'

function glslColor(hex: number) {
  const { r, g, b } = new Color(hex)
  return [r, g, b].map(value => value.toFixed(4)).join(', ')
}

export function surfaceAppearance(finish: Finish) {
  const surface = surfaces[finish]
  return { color: new Color(surface.color), kind: surface.kind, rim: 'rim' in surface ? surface.rim : 0 }
}

/**
 * The painted Dunes ground, shared by the terrain and the grass blades so blades grow out of
 * the color beneath them. Needs `surfaceNoise` and `hash21` in scope.
 */
export const groundGLSL = /* glsl */ `
  const vec3 grassDeep = vec3(${glslColor(palette.grassDeep)});
  const vec3 grassFresh = vec3(${glslColor(palette.grassFresh)});
  const vec3 grassWarm = vec3(${glslColor(palette.grassWarm)});
  const vec3 grassTip = vec3(${glslColor(palette.grassTip)});
  const vec3 groundSand = vec3(${glslColor(palette.terrainSand)});
  const vec3 groundDamp = vec3(${glslColor(palette.sandDamp)});
  const vec3 groundRock = vec3(${glslColor(palette.rock)});

  /** Signed distance, in slope units, past the grass line. Positive grows grass. */
  float grassMargin(vec2 p, float up) {
    float wash = surfaceNoise(p * .043);
    float tuft = surfaceNoise(p * .37 + 7.3);
    return up + (wash - .5) * .10 + (tuft - .5) * .05 - .885;
  }

  /**
   * Leaf-shaped brush dabs on a jittered grid, mostly lying with the wind. Returns coverage and
   * a per-dab random, so overlapping dabs read as painted strokes with hard edges.
   */
  vec2 dabs(vec2 p, float size, float density, float seed) {
    vec2 q = p / size, base = floor(q);
    vec2 hit = vec2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 c = base + vec2(i, j) + seed;
        if (hash21(c) > density) continue;
        vec2 d = q - (base + vec2(i, j) + .5 + (vec2(hash21(c + 1.7), hash21(c + 4.3)) - .5) * .8);
        float a = .45 + (hash21(c + 9.1) - .5) * .8;
        vec2 r = vec2(cos(a) * d.x + sin(a) * d.y, cos(a) * d.y - sin(a) * d.x);
        float len = .55 + .35 * hash21(c + 2.2);
        float shape = abs(r.y) / (len * .36) + (r.x / len) * (r.x / len);
        if (shape < 1.0) hit = vec2(1.0, hash21(c + 6.6));
      }
    }
    return hit;
  }

  /** Meadow color in flat painted steps: two base greens, big and small dabs on top, deeper in the hollows. */
  vec3 meadow(vec2 p, float height) {
    vec3 green = surfaceNoise(p * .019 + 3.1) > .5 ? grassFresh : mix(grassDeep, grassFresh, .4);
    vec2 big = dabs(p, 7.5, .5, 1.0);
    green = mix(green, big.y > .55 ? grassWarm : mix(grassDeep, green, .35), big.x * .85);
    vec2 small = dabs(p, 2.4, .32, 7.0);
    green = mix(green, small.y > .5 ? mix(green, grassWarm, .55) : green * .86, small.x);
    return height < -1.6 ? mix(green, grassDeep, .35) : green;
  }

  /** Bare ground: sand, damp in the low places, stone where it gets steep. */
  vec3 bareGround(vec2 p, float up, float height) {
    float wash = surfaceNoise(p * .09 + 5.0);
    vec3 sand = mix(groundSand, groundDamp, step(.66, wash) * .45 + step(height, -2.0) * .35);
    float stone = smoothstep(.70, .54, up + (wash - .5) * .10);
    float strata = surfaceNoise(vec2(p.x + p.y, height * .12) * vec2(.06, 1.0));
    return mix(sand, groundRock * (.86 + .2 * strata), stone);
  }
`

/**
 * Paradiso's zones over the Dunes ground: a toy desert of peach sand and coral rock, cream town paving, and
 * the cooler rock of the Peak and the Highlands. Needs groundGLSL in scope.
 */
export const islandGLSL = /* glsl */ `
  const vec3 desertSand = vec3(${glslColor(0xf2c58e)});
  const vec3 desertWarm = vec3(${glslColor(0xe9a96e)});
  const vec3 desertBandA = vec3(${glslColor(0xe08a64)});
  const vec3 desertBandB = vec3(${glslColor(0xf4c48e)});
  const vec3 desertBandC = vec3(${glslColor(0xcf7a5c)});
  const vec3 pavingCream = vec3(${glslColor(0xf1e2c4)});
  const vec3 pavingWarm = vec3(${glslColor(0xeacb9f)});
  const vec3 pavingJoint = vec3(${glslColor(0xc9b38c)});
  const vec3 coolRock = vec3(${glslColor(0x9fa3b0)});

  vec3 desertGround(vec2 p, float up, float height, float close) {
    float wash = surfaceNoise(p * .07 + 2.0);
    vec3 sand = mix(desertSand, desertWarm, step(.62, wash) * .55 + step(height, -6.0) * .25);
    float drift = dot(p, vec2(.83, .55)) * 2.1 + surfaceNoise(p * .23) * 3.4;
    sand *= 1.0 - smoothstep(.55, .95, sin(drift * 3.14159)) * .06 * close;
    float steep = 1.0 - smoothstep(.62, .80, up + (wash - .5) * .08);
    float mineral = surfaceNoise(p * .097 + height * vec2(.026,-.043));
    vec3 band = mix(desertBandC, desertBandA, smoothstep(.22,.62,mineral));
    band = mix(band, desertBandB, smoothstep(.62,.68,mineral) * .58);
    return mix(sand, band, steep);
  }

  vec3 paving(vec2 p, float close) {
    vec2 tile = p / 3.0;
    vec2 f = abs(fract(tile) - .5);
    float joint = smoothstep(.465, .49, max(f.x, f.y)) * close;
    vec3 stone = mix(pavingCream, pavingWarm, step(.72, hash21(floor(tile))) * .6);
    return mix(stone, pavingJoint, joint * .7);
  }

  /** Zones: x desert or negative lake bed, y paving, z cool rock. */
  vec3 islandGround(vec3 zone, vec2 p, vec3 normal, float height, float close) {
    float wash = surfaceNoise(p * .031 + 11.0);
    float margin = grassMargin(p, normal.y);
    float edge = clamp(fwidth(margin) * .9, .004, .04);
    float grass = smoothstep(-edge, edge, margin);
    float lip = grass * (1.0 - smoothstep(.0, .022 + edge, margin));
    vec3 bare = bareGround(p, normal.y, height);
    float stone = 1.0 - smoothstep(.54, .72, normal.y + (wash - .5) * .10);
    float strata = surfaceNoise(vec2(p.x + p.y, height * .11) * vec2(.05, 1.0));
    bare = mix(bare, coolRock * (.92 + .1 * strata), zone.z * stone * .8);
    vec3 green = mix(bare, meadow(p, height), grass) * (1.0 - lip * .22);
    float desert = smoothstep(.40, .60, zone.x + (wash - .5) * .35);
    vec3 paint = mix(green, desertGround(p, normal.y, height, close), desert);
    float paved = smoothstep(.45, .55, zone.y) * smoothstep(.86, .93, normal.y);
    paint = mix(paint, paving(p, close), paved);
    if (zone.x < -.001) {
      vec3 sand = vec3(${glslColor(palette.waterBedSand)});
      vec3 gravel = vec3(${glslColor(palette.waterBedStone)});
      float deposits = surfaceNoise(p * .83);
      float grit = surfaceNoise(p * 10.0);
      float pebbles = smoothstep(.67, .81, grit) * smoothstep(.44, .79, deposits) * close;
      vec3 bed = mix(sand * (.89 + .18 * deposits), gravel, pebbles * .81 + stone * .24);
      paint = mix(paint, bed, min(1.0, -zone.x));
    }
    // Broken snow line and long blue facets on the high peak.
    if (height > 32.0) {
      float flutes = surfaceNoise(p * .18 + height * .009);
      float snow = smoothstep(78.0, 80.0, height + 23.0 * (flutes - .5) + 9.0 * normal.y);
      vec3 crag = mix(vec3(.19,.21,.48), vec3(.36,.48,.76), step(.47, flutes));
      crag *= .82 + .28 * step(.48, wash) + .15 * strata;
      paint = mix(paint, mix(crag, vec3(.87,.96,1.), snow), smoothstep(32.0, 55.0, height));
    }
    return paint;
  }
`

export const atmosphereGLSL = /* glsl */ `
  uniform vec3 uSun, uSkyHorizon, uSkyWarm;
  uniform vec4 uFog;
  uniform float uFogMax, uSunWarmth, uTime;
  ${submergedGLSL}
  ${fieldFogGLSL}

  float sunward(vec3 ray) {
    float glance = max(0.0, dot(ray.xz, normalize(uSun.xz)));
    float square = glance * glance;
    return square * square * glance;
  }

  /** Linear-light saturation around Rec. 709 luminance. */
  vec3 chroma(vec3 color, float amount) {
    float luma = dot(color, vec3(.2126, .7152, .0722));
    return max(vec3(0.0), mix(vec3(luma), color, amount));
  }

  /** Saturation that favors muted colors, so pastels gain hue while already-vivid paint holds. */
  vec3 vibrance(vec3 color, float amount) {
    float high = max(color.r, max(color.g, color.b));
    float low = min(color.r, min(color.g, color.b));
    return chroma(color, 1.0 + amount * (1.0 - (high - low) / max(high, 1e-4)));
  }

  vec3 horizonColor(vec3 ray) {
    // Blue and peach cancel to grey when mixed directly. Lift the middle of the blend so the sun side glows instead.
    float warm = sunward(ray) * uSunWarmth;
    return mix(uSkyHorizon, uSkyWarm, warm) + warm * (1.0 - warm) * vec3(.16, .11, .02);
  }

  /** Distant haze: the horizon color held slightly richer, so distance turns blue rather than milky. */
  vec3 hazeColor(vec3 ray) {
    return chroma(horizonColor(ray), 1.18);
  }

  float veil(vec3 start, vec3 end, float distanceToEye) {
    float middle = max((start.y + end.y) * .5 - uFog.y, 0.0);
    float lowPoint = max(min(start.y, end.y) - uFog.y, 0.0);
    float heightDensity = exp(-mix(middle, lowPoint, .23) * uFog.z);
    float opticalDepth = distanceToEye * uFog.x * mix(0.18, 1.20, heightDensity);
    return min(uFogMax, 1.0 - exp(-opticalDepth)) * smoothstep(uFog.w, uFog.w + 52.0, distanceToEye);
  }
`

const atmosphere = {
  ...fieldFogUniforms,
  uTime: { value: 0 },
  uSun: { value: new Vector3(...style.sun.direction).normalize() },
  uSkyHorizon: { value: new Color(palette.skyHorizon) },
  uSkyWarm: { value: new Color(palette.skyWarm) },
  uFog: { value: new Vector4(style.fog.density, style.fog.baseHeight, style.fog.falloff, style.fog.near) },
  uFogMax: { value: style.fog.max },
  uSunWarmth: { value: style.fog.sunWarmth },
  uWaterCamera: { value: new Vector2() },
  uWaterHaze: { value: new Color(palette.waterHaze) },
}

const lighting = {
  ...atmosphere,
  ...explosionLightUniforms,
  ...holeUniforms,
  uShadowTint: { value: new Color(palette.shadow) },
  uSunTint: { value: new Color(palette.sun) },
  uRimTint: { value: new Color(palette.rim) },
  uThreshold: { value: style.sun.threshold as number },
  uRimWidth: { value: style.rim.threshold },
  uRimStrength: { value: style.rim.strength as number },
  uShade: { value: style.shadow.tint as number },
  /** How dark the drifting cloud shadows are. Zero turns them off. */
  uCloudShade: { value: 0 },
  uGroundShade: { value: new Color(palette.groundShade) },
  uSkyFill: { value: new Color(palette.skyFill) },
  uBounceFill: { value: new Color(palette.bounceFill) },
  uSalvagePlane: { value: new Vector4() },
  uSalvageSine: { value: 0 },
  uSalvageActive: { value: 0 },
  uSunDepth: { value: null as DepthTexture | null },
  uSunMatrix: { value: new Matrix4() },
  uShadowBias: { value: style.shadow.bias },
  uShadowTexel: { value: 1 / style.shadow.resolution },
}

export const lightingGLSL = /* glsl */ `
  ${waterCausticGLSL}
  #ifndef SHADOW_TAPS
    #define SHADOW_TAPS 4
  #endif
  ${holeGLSL}
  ${atmosphereGLSL}
  ${explosionLightingGLSL}
  uniform vec3 uShadowTint, uSunTint, uRimTint;
  uniform float uThreshold, uRimWidth, uRimStrength, uRimScale, uShade, uShadowBias, uShadowTexel, uCloudShade;
  uniform vec3 uGroundShade, uSkyFill, uBounceFill;
  uniform sampler2D uSunDepth;
  uniform mat4 uSunMatrix;
  uniform vec4 uSalvagePlane;
  uniform float uSalvageActive, uSalvageSine;

  float salvageLight(vec3 world) {
    if (uSalvageActive < .5 || world.y >= uSalvagePlane.y - .05) return 1.;
    float travel = (uSalvagePlane.y - world.y) / uSun.y;
    vec2 relative = world.xz + travel * uSun.xz - uSalvagePlane.xz;
    float c = uSalvagePlane.w, s = uSalvageSine;
    vec2 local = vec2(c * relative.x - s * relative.y, s * relative.x + c * relative.y);
    vec2 edge = abs(local) - vec2(${salvageDeck.size.x / 2}, ${salvageDeck.size.z / 2});
    return smoothstep(-.055, .095, max(edge.x, edge.y));
  }

  float castLight(vec3 world, vec3 normal, float incidence) {
    vec3 coord = (uSunMatrix * vec4(world + normal * 0.065, 1.0)).xyz * 0.5 + 0.5;
    if (any(lessThan(coord, vec3(0.0))) || any(greaterThan(coord, vec3(1.0)))) return 1.0;
    float slope = sqrt(max(0.0, 1.0 - incidence * incidence)) / max(incidence, 0.25);
    float depth = coord.z - max(uShadowBias, slope * uShadowTexel * 0.85);
    #if SHADOW_TAPS == 1
      return step(depth, texture2D(uSunDepth, coord.xy).r);
    #elif SHADOW_TAPS == 2
      vec2 offset = vec2(uShadowTexel * .58);
      return (step(depth, texture2D(uSunDepth, coord.xy + offset).r)
        + step(depth, texture2D(uSunDepth, coord.xy - offset).r)) * .5;
    #else
      vec2 cell = coord.xy / uShadowTexel - .5;
      vec2 center = (floor(cell) + .5) * uShadowTexel;
      vec2 weight = fract(cell);
      vec2 offset = vec2(uShadowTexel, 0.0);
      float rowA = mix(step(depth, texture2D(uSunDepth, center).r),
        step(depth, texture2D(uSunDepth, center + offset).r), weight.x);
      float rowB = mix(step(depth, texture2D(uSunDepth, center + offset.yx).r),
        step(depth, texture2D(uSunDepth, center + vec2(uShadowTexel)).r), weight.x);
      return mix(rowA, rowB, weight.y);
    #endif
  }

  float cloudHash(vec2 q) {
    vec3 p = fract(vec3(q.xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float cloudNoise(vec2 q) {
    vec2 i = floor(q), f = fract(q);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(cloudHash(i), cloudHash(i + vec2(1, 0)), f.x), mix(cloudHash(i + vec2(0, 1)), cloudHash(i + 1.0), f.x), f.y);
  }

  /** Sunlight left after the drifting cloud shadows: broad soft-edged patches sliding downwind. */
  float cloudLight(vec3 world) {
    if (uCloudShade <= 0.0) return 1.0;
    // Follow the sun ray up to the cloud deck, so the patches sit where the clouds would cast them.
    vec2 q = (world.xz + uSun.xz / max(uSun.y, .2) * (60.0 - world.y)) * .0105 + vec2(uTime * .028, uTime * .011);
    float cover = cloudNoise(q) * .65 + cloudNoise(q * 2.3 + 4.1) * .35;
    return 1.0 - uCloudShade * smoothstep(.585, .600, cover);
  }

  /**
   * Ground in three flat tones, like a painted background: a cool shadow that keeps its hue,
   * a lit tone, and a warm highlight band on crests that face the sun. Edges are hard.
   */
  vec3 celGround(vec3 paint, vec3 world, vec3 normal) {
    float incidence = dot(normal, uSun);
    float aa = clamp(fwidth(incidence), .008, .05);
    float lit = smoothstep(uThreshold - aa, uThreshold + aa, incidence);
    if (lit > 0.0) lit *= castLight(world, normal, incidence) * salvageLight(world) * cloudLight(world);
    float crest = smoothstep(.74 - aa, .74 + aa, incidence) * step(.999, lit);
    vec3 shade = mix(paint * vec3(.62, .63, .9), uGroundShade * (.55 + .45 * dot(paint, vec3(.33))), .15) * .9;
    shade = vibrance(chroma(shade, 1.45), .9);
    vec3 sun = vibrance(paint, .25) * mix(vec3(1.06), uSunTint * 1.08, .36) + uSunTint * .014;
    sun = mix(sun, sun * vec3(1.14, 1.12, .92) + uSunTint * .03, crest);
    return mix(shade, sun, lit);
  }

  /**
   * Painted architecture: the lit side takes the warm sun and steps brighter on faces turned to it, so planes
   * separate. The shadow side keeps the paint's hue, cooled by the sky above and warmed by bounce below,
   * with a richer core band where the light turns away.
   */
  float surfaceDaylight(vec3 world, vec3 normal, float incidence) {
    float aa = clamp(fwidth(incidence), 0.012, 0.09);
    float lit = smoothstep(uThreshold - aa, uThreshold + aa, incidence);
    if (lit > 0.0) lit *= castLight(world, normal, incidence) * salvageLight(world) * cloudLight(world);
    return lit;
  }

  vec3 celWithDaylight(vec3 paint, vec3 normal, vec3 eye, float rimScale, float incidence, float lit) {
    vec3 fill = mix(uBounceFill, uSkyFill, smoothstep(-.9, .3, normal.y));
    // Treat the sky and bounce swatches as a tint over neutral indirect light.
    fill = mix(vec3(1.0), fill, .40);
    float wall = 1.0 - smoothstep(.35, .85, abs(normal.y));
    vec3 shadow = vibrance(vibrance(paint, .4) * fill, .6) * .55 + uShadowTint * .012;
    shadow = mix(shadow, chroma(paint * fill, .87) * .55 + uShadowTint * .012, wall);
    float core = smoothstep(uThreshold - .45, uThreshold - .05, incidence) * (1.0 - lit);
    shadow = mix(shadow, mix(vibrance(shadow, 1.2), chroma(shadow, .7), wall) * vec3(1.0, .9, 1.04), core * .5);
    // The soft review light keeps its flatter, tinted shadow.
    shadow = mix(shadow, mix(paint * vec3(0.24, 0.29, 0.43), uShadowTint, uShade), max(0.0, uShade - .33) * 2.0);
    float face = smoothstep(uThreshold, .95, incidence);
    vec3 sun = vibrance(paint, .3) * mix(vec3(1.0), uSunTint, .3) * mix(.95, 1.1, face) + uSunTint * 0.01;
    float edge = abs(dot(normal, eye));
    float rim = (1.0 - smoothstep(uRimWidth * 0.62, uRimWidth, edge)) * smoothstep(0.17, 0.66, incidence);
    return mix(mix(shadow, sun, lit), uRimTint, rim * uRimStrength * rimScale);
  }

  vec3 cel(vec3 paint, vec3 world, vec3 normal, vec3 eye, float rimScale) {
    float incidence = dot(normal, uSun);
    return celWithDaylight(paint, normal, eye, rimScale, incidence, surfaceDaylight(world, normal, incidence));
  }

  vec3 aerial(vec3 paint, vec3 world, vec3 ray, float distanceToEye) {
    if (uWaterCamera.y > 0.0) {
      float below = cameraPosition.y + uWaterCamera.x - world.y;
      float reach = smoothstep(.02, .14, below) * (1.0 - smoothstep(.4, 2.8, below));
      paint *= 1.0 + .36 * waterCaustic(world.xz + world.y * uSun.xz, uTime) * reach * uWaterCamera.y;
    }
    vec3 hazed = mix(paint, hazeColor(ray), veil(cameraPosition, world, distanceToEye));
    return waterVeil(throughFieldFog(hazed, distanceToEye), ray, distanceToEye);
  }
`

// Both the illustrated architecture and the pilot materials sample the same fixtures.
const indoorBoxCount = 84
const indoorFixtureCount = 16
const indoor = {
  uIndoor: { value: false },
  uPool: { value: Array.from({ length: indoorFixtureCount }, () => new Vector3()) },
  uLamp: { value: Array.from({ length: 2 }, () => new Vector4()) },
  uBeam: { value: Array.from({ length: 2 }, () => new Vector4()) },
  uFlare: { value: Array.from({ length: 8 }, () => new Vector4()) },
  uSignature: { value: Array.from({ length: 2 }, () => new Vector4()) },
  uOccluderCount: { value: 0 },
  uOccluderMin: { value: Array.from({ length: indoorBoxCount }, () => new Vector3()) },
  uOccluderMax: { value: Array.from({ length: indoorBoxCount }, () => new Vector3()) },
  uOptics: { value: 0 },
  uDarkAdaptation: { value: 0 },
}
const indoorGLSL = /* glsl */ `
  uniform bool uIndoor;
  uniform int uOptics, uOccluderCount;
  uniform float uDarkAdaptation;
  uniform vec3 uPool[${indoorFixtureCount}], uOccluderMin[${indoorBoxCount}], uOccluderMax[${indoorBoxCount}];
  uniform vec4 uLamp[2], uBeam[2], uFlare[8], uSignature[2];

  bool indoorShadow(vec3 from, vec3 to) {
    vec3 ray = to - from;
    vec3 inverseRay = 1. / (sign(ray + 1e-6) * max(abs(ray), vec3(1e-6)));
    for (int i = 0; i < ${indoorBoxCount}; i++) {
      if (i >= uOccluderCount) break;
      vec3 a = (uOccluderMin[i] - from) * inverseRay;
      vec3 b = (uOccluderMax[i] - from) * inverseRay;
      vec3 lo = min(a,b), hi = max(a,b);
      float enter = max(lo.x, max(lo.y, lo.z)), exit = min(hi.x, min(hi.y, hi.z));
      if (enter < .995 && exit > max(.005, enter)) return true;
    }
    return false;
  }

  vec3 museumLight(vec3 p, vec3 n, vec3 paint, vec3 base) {
    vec3 samplePoint = p + n * .035;
    float adjusted = uDarkAdaptation * (1. - smoothstep(.4, 3.3, distance(p, cameraPosition)));
    vec3 lit = base * (.009 + .012 * max(n.y, 0.) + adjusted * .033) + vec3(.00022, .00025, .00028);
    for (int i = 0; i < ${indoorFixtureCount}; i++) {
      vec3 ray = uPool[i] - p;
      float d = max(.01, length(ray));
      if (d >= 5.5 || indoorShadow(samplePoint, uPool[i])) continue;
      float pool = (1. - .86 * smoothstep(1.6, 5.5, d)) * (.10 + .90 * max(0., dot(n, ray/d)));
      vec3 tint = i < 4 ? vec3(1., .61, .31) : vec3(.35, .82, .71);
      lit += tint * (paint + .10) * pool * 1.6;
    }
    for (int i = 0; i < 2; i++) {
      vec3 delta = p - uLamp[i].xyz;
      float d = max(length(delta), .001);
      if (d >= uLamp[i].w) continue;
      float cone = smoothstep(uBeam[i].w, uBeam[i].w + .045, dot(delta/d, uBeam[i].xyz));
      if (cone <= .001 || indoorShadow(samplePoint, uLamp[i].xyz)) continue;
      float facing = .14 + .86 * max(0., dot(n, -delta/d));
      lit += vec3(1., .90, .71) * (paint + .13) * cone * facing * pow(1. - d/uLamp[i].w, 1.6) * 1.6;
    }
    for (int i = 0; i < 8; i++) {
      vec3 ray = uFlare[i].xyz - p;
      float d = max(length(ray), .001);
      if (d >= uFlare[i].w || indoorShadow(samplePoint, uFlare[i].xyz)) continue;
      lit += vec3(1., .36, .10) * (paint + .12) * (.19 + .81 * max(0., dot(n, ray/d))) *
        (1. - smoothstep(.2, uFlare[i].w, d));
    }
    float luma = dot(lit, vec3(.22, .70, .08));
    if (uOptics == 1) return vec3(.39, .90, .63) * (luma * .42 + dot(paint, vec3(.16,.34,.04)) + .013);
    if (uOptics == 2) return vec3(.38, .49, .58) * (luma * .22 + dot(paint, vec3(.04,.055,.02)) + .004);
    if (uOptics == 3) return vec3(.55, .79, 1.) * (luma + .009);
    if (uOptics == 4) return vec3(1., .62, .27) * (luma * .75 + .012);
    return lit;
  }
`

export class CelMaterial extends MeshToonMaterial {
  readonly damageTint = { value: new Color() }
  readonly damageFlash = { value: 0 }

  constructor(parameters?: MeshToonMaterialParameters, private readonly finish: number | CharacterFinish = 1) {
    super(parameters)
    this.fog = false
    this.toneMapped = false
  }

  override onBeforeCompile(shader: Parameters<MeshToonMaterial['onBeforeCompile']>[0]) {
    const actor = typeof this.finish !== 'number'
    Object.assign(shader.uniforms, actor ? { ...indoor, ...atmosphere, ...explosionLightUniforms, ...characterUniforms(this.finish as CharacterFinish),
      uDamageTint: this.damageTint, uDamageFlash: this.damageFlash }
      : { ...lighting, uRimScale: { value: this.finish } })
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_toon_pars_fragment>',
        (actor ? indoorGLSL + atmosphereGLSL + characterLightingGLSL + explosionLightingGLSL : lightingGLSL) + '\nvarying vec3 vViewPosition;')
      .replace(/#include <lights_toon_fragment>[\s\S]*?(?=#include <opaque_fragment>)/, /* glsl */ `
        mat3 toWorld = transpose(mat3(viewMatrix));
        vec3 fromEye = toWorld * -vViewPosition;
        float distanceToEye = length(fromEye);
        vec3 world = cameraPosition + fromEye;
        vec3 ray = fromEye / max(distanceToEye, 0.001);
        vec3 worldNormal = normalize(toWorld * normal);
        vec3 blast = explosionLight(world, worldNormal, diffuseColor.rgb);
        ${actor ? /* glsl */ `
          vec3 actorShade = ${this.finish === 'cloth' ? 'shadeCloth' : 'shadeActor'}(diffuseColor.rgb, worldNormal, -ray);
          if (uIndoor) {
            actorShade = museumLight(world, worldNormal, diffuseColor.rgb, actorShade);
            for (int i = 0; i < 2; i++) {
              if (uSignature[i].w <= 0. || distance(world, uSignature[i].xyz) > uSignature[i].w) continue;
              vec3 signal = uOptics == 2 ? vec3(.78,.22,.05) : uOptics == 3 ? vec3(.53,.29,.20) : vec3(.20,.43,.54);
              actorShade = mix(actorShade, signal * (.23 + .77 * abs(dot(worldNormal, ray))), .78);
            }
          }
          vec3 outgoingLight = uIndoor ? actorShade : mix(actorShade + totalEmissiveRadiance + blast,
            horizonColor(ray), 0.16 * veil(cameraPosition, world, distanceToEye));
          outgoingLight = waterVeil(outgoingLight, ray, distanceToEye);
          outgoingLight = mix(outgoingLight, uDamageTint, uIndoor ? 0. : uDamageFlash);
          outgoingLight = throughFieldFog(outgoingLight, distanceToEye);
        ` : /* glsl */ `
          vec3 outgoingLight = aerial(cel(diffuseColor.rgb, world, worldNormal, -ray, uRimScale)
            + totalEmissiveRadiance + blast, world, ray, distanceToEye);
        `}
      `)
  }

  override customProgramCacheKey(): string {
    if (this.finish === 'cloth') return 'cel-cloth'
    return typeof this.finish !== 'number' ? 'cel-actor' : 'cel-world'
  }

  override clone() {
    const copy = new CelMaterial(undefined, this.finish)
    copy.copy(this)
    copy.damageFlash.value = 0
    return copy as this
  }
}

export class EnvironmentMaterials {
  readonly atmosphere: typeof atmosphere & { uSurfaceNoise: { value: ReturnType<typeof makeSurfaceNoise> } }
  private readonly cache = new Map<MaterialFinish, ShaderMaterial>()

  constructor(soft = false, private readonly quality: Quality = 'high', private readonly layered = true) {
    this.atmosphere = { ...atmosphere, uSurfaceNoise: { value: makeSurfaceNoise(quality === 'low') } }
    lighting.uThreshold.value = soft ? 0.15 : style.sun.threshold
    lighting.uRimStrength.value = soft ? 0.31 : style.rim.strength
    lighting.uShade.value = soft ? 0.48 : style.shadow.tint
  }

  /** Indoor palette and two moving cones on the same batched, illustrated surfaces. */
  nightLighting(pools: readonly Vector3[]) {
    const material = this.get('architecture')
    material.defines.NIGHT = 1
    indoor.uIndoor.value=true
    indoor.uPool.value = Array.from({ length: indoorFixtureCount }, (_, i) => pools[i] ?? new Vector3(0, -100, 0))
    Object.assign(material.uniforms,indoor)
    const lamps=indoor.uLamp.value, directions=indoor.uBeam.value
    material.uniforms.uShadowTint = { value: new Color(0x7960c6) }
    material.uniforms.uRimTint = { value: new Color(0x82dfff) }
    material.needsUpdate = true
    return {
      lamps, directions, optics: indoor.uOptics, adaptation: indoor.uDarkAdaptation, flares: indoor.uFlare.value, signatures: indoor.uSignature.value,
      setOccluders(boxes: readonly { center: { x: number; y: number; z: number }; size: { x: number; y: number; z: number } }[]) {
        indoor.uOccluderCount.value = Math.min(boxes.length, indoorBoxCount)
        boxes.slice(0, indoorBoxCount).forEach(({ center: c, size: s }, i) => {
          indoor.uOccluderMin.value[i].set(c.x - s.x / 2, c.y - s.y / 2, c.z - s.z / 2)
          indoor.uOccluderMax.value[i].set(c.x + s.x / 2, c.y + s.y / 2, c.z + s.z / 2)
        })
      },
    }
  }

  get(finish: MaterialFinish) {
    const cached = this.cache.get(finish)
    if (cached) return cached
    const surface = finish === 'architecture' ? { color: new Color(0xffffff), kind: 0, rim: 0 } : surfaceAppearance(finish)
    const material = new ShaderMaterial({
      toneMapped: false,
      vertexColors: finish === 'leaf' || finish === 'architecture',
      side: finish === 'leaf' || finish === 'cascade' ? DoubleSide : FrontSide,
      transparent: finish === 'cascade',
      forceSinglePass: finish === 'cascade',
      depthWrite: finish !== 'cascade',
      defines: {
        SHADOW_TAPS: this.quality === 'low' ? 1 : this.quality === 'medium' ? 2 : 4,
        LOW_DETAIL: Number(this.quality === 'low'),
        LAYERED: Number(this.layered),
        BATCHED: Number(finish === 'architecture'),
        SURFACE_KIND: surface.kind,
      },
      uniforms: {
        ...lighting,
        uColor: { value: surface.color },
        uSurfaceNoise: this.atmosphere.uSurfaceNoise,
        uRimScale: { value: surface.rim },
      },
      vertexShader, fragmentShader,
    })
    this.cache.set(finish, material)
    return material
  }

  water(shape: WaterShape, options: WaterOptions) {
    const { geometry, field } = waterSurface(shape, options)
    const material = new ShaderMaterial({
      toneMapped: false,
      side: DoubleSide,
      transparent: true,
      forceSinglePass: true,
      depthWrite: false,
      defines: {
        SHADOW_TAPS: this.quality === 'low' ? 1 : this.quality === 'medium' ? 2 : 4,
        ...(field && { WATER_SHORE: 1 }),
        ...(options.channel && { WATER_CHANNEL: 1 }),
      },
      uniforms: {
        ...this.lighting,
        uColor: { value: new Color(options.color ?? waterPaint.color) },
        uWaterBlue: { value: new Color(waterPaint.blue) },
        uWaterDeep: { value: new Color(palette.waterDeep) },
        uWaterReflection: { value: new Color(waterPaint.reflection) },
        uWaterFoam: { value: new Color(waterPaint.foam) },
        uWaterScale: { value: options.scale ?? 1 },
        uWaterFlow: { value: new Vector2(...(options.flow ?? (options.channel ? waterPaint.channelFlow : waterPaint.flow))) },
        uWaterShore: { value: field?.texture },
        uWaterShoreBounds: { value: field?.bounds },
        uWaterRipples: { value: Array.from({ length: waterRippleCount }, () => new Vector4()) },
      },
      vertexShader: waterVertexShader,
      fragmentShader: waterFragmentShader,
    })
    geometry.addEventListener('dispose', () => material.dispose())
    return new Mesh(geometry, material)
  }

  setSalvageShadow(pose?: SalvagePose) {
    lighting.uSalvageActive.value = Number(Boolean(pose))
    if (pose) {
      const { x, y, z } = pose.position
      lighting.uSalvagePlane.value.set(x, y, z, Math.cos(pose.yaw))
      lighting.uSalvageSine.value = Math.sin(pose.yaw)
    }
  }

  /** Uniforms for shaders outside this cache that light like the arena, such as grass. */
  get lighting() {
    return { ...lighting, uSurfaceNoise: this.atmosphere.uSurfaceNoise }
  }

  setCloudShade(strength: number) {
    lighting.uCloudShade.value = strength
  }

  setSunDepth(depth: DepthTexture, matrix: Matrix4) {
    lighting.uSunDepth.value = depth
    lighting.uShadowTexel.value = 1 / (depth.image.width ?? style.shadow.resolution)
    lighting.uSunMatrix.value.copy(matrix)
  }
}

const vertexShader = /* glsl */ `
  varying vec3 vWorld, vNormal;
  #if LAYERED == 1
    varying vec3 vSurfacePoint, vSurfaceNormal;
  #endif
  #ifdef USE_COLOR
    varying vec3 vTint;
  #endif

  #if BATCHED == 1
    attribute vec3 finishStyle;
    varying vec3 vFinishStyle;
  #endif

  void main() {
    #if BATCHED == 1
      vFinishStyle = finishStyle;
    #endif
    #ifdef USE_COLOR
      vTint = color;
    #endif
    mat4 transform = modelMatrix;
    #ifdef USE_INSTANCING
      transform *= instanceMatrix;
      mat3 basis = mat3(transform);
      vec3 scaleSquared = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
      vNormal = normalize(basis * (normal / scaleSquared));
    #else
      vNormal = mat3(modelMatrix) * normal;
    #endif
    #if LAYERED == 1
      // Batches have their placement baked into the vertices. The same coordinates stay
      // attached to a moving deck when its model matrix changes after detachment.
      #ifdef USE_INSTANCING
        vSurfacePoint = (instanceMatrix * vec4(position, 1.0)).xyz;
        vSurfaceNormal = vNormal;
      #else
        vSurfacePoint = position;
        vSurfaceNormal = normal;
      #endif
    #endif
    vWorld = (transform * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  #ifdef NIGHT
    ${indoorGLSL}
  #endif
  ${lightingGLSL}
  #if LAYERED == 1
    ${illustratedMaterialsGLSL}
  #endif
  ${paintNoiseGLSL}
  uniform vec3 uColor;
  uniform sampler2D uSurfaceNoise;

  float surfaceNoise(vec2 p) {
    return texture2D(uSurfaceNoise, (p + .5) / 32.0).r;
  }
  ${groundGLSL}
  ${islandGLSL}
  varying vec3 vWorld, vNormal;
  #if LAYERED == 1
    varying vec3 vSurfacePoint, vSurfaceNormal;
  #endif
  #ifdef USE_COLOR
    varying vec3 vTint;
  #endif

  #if BATCHED == 1
    varying vec3 vFinishStyle;
  #endif

  #if LAYERED == 1
    vec3 stoneWeights(vec3 normal) {
      vec3 w = normal * normal;
      #if LOW_DETAIL == 1
        return w;
      #else
        w *= w;
        return w / max(.001, w.x + w.y + w.z);
      #endif
    }

    float stoneGrain(vec3 point, vec3 w, vec2 frequency) {
      #if LOW_DETAIL == 1
        if (w.y > w.x && w.y > w.z) return surfaceNoise(point.xz * frequency);
        return surfaceNoise((w.x > w.z ? point.zy : point.xy) * frequency);
      #else
        if (w.x > .97) return surfaceNoise(point.zy * frequency);
        if (w.y > .97) return surfaceNoise(point.xz * frequency);
        if (w.z > .97) return surfaceNoise(point.xy * frequency);
        return surfaceNoise(point.zy * frequency) * w.x + surfaceNoise(point.xz * frequency) * w.y
          + surfaceNoise(point.xy * frequency) * w.z;
      #endif
    }
  #endif

  /** Hard-edged threshold: painted patches have a crisp boundary, not a soft gradient. */
  float crisp(float n, float t) {
    float w = clamp(fwidth(n) * .8, .004, .05);
    return smoothstep(t - w, t + w, n);
  }

  float line(float p, float width) {
    float edge = abs(fract(p + 0.5) - 0.5);
    return 1.0 - smoothstep(width, width + fwidth(p), edge);
  }

  void main() {
    if (burnedAway(vWorld)) discard;
    vec3 toEye = cameraPosition - vWorld;
    float distanceToEye = length(toEye);
    vec3 eye = toEye / max(distanceToEye, 0.001);
    vec3 normal = normalize(vNormal);
    #if SURFACE_KIND == 9
      // Two-sided leaves transmit the clear sun color at the edge.
      if (normal.y < 0.0) normal = -normal;
    #endif
    #if BATCHED == 1
      int kind = int(vFinishStyle.x + .5);
      float rimScale = vFinishStyle.y;
      float height = vFinishStyle.z;
    #else
      const int kind = SURFACE_KIND;
      float rimScale = uRimScale;
      const float height = .5;
    #endif
    vec3 paint = uColor;
    #ifdef USE_COLOR
      paint *= vTint;
    #endif
    float desertWeight = paint.x;
    if (kind == 1 || kind == 2) {
      vec2 p = vWorld.xz;
      float close = 1.0 - smoothstep(17.0, 67.0, distanceToEye);
      #if LOW_DETAIL == 1
        float deposits = surfaceNoise(p * vec2(0.19, 0.085));
        float grain = .5;
      #else
        float deposits = surfaceNoise(p * vec2(0.19, 0.085)) * 0.69 + surfaceNoise(p * 0.48) * 0.31;
        float grain = close > .05 ? surfaceNoise(p * 9.1) : .5;
      #endif
      float silt = smoothstep(0.30, 0.62, deposits) * (0.83 + 0.17 * grain);
      if (kind == 1) {
        vec2 slab = (p + vec2(0.75, 1.2)) / vec2(6.4, 7.7);
        slab.x += mod(floor(slab.y), 2.0) * 0.5;
        float seam = max(line(slab.x, .0012), line(slab.y, .0021)) * close;
        float panel = hash21(floor(slab));
        paint *= 0.88 + panel * 0.14 - seam * (0.13 + 0.17 * silt);
        float edge = max(smoothstep(48.0, 63.0, abs(p.x)), smoothstep(47.0, 61.0, abs(p.y)));
        float ditch = (1.0 - smoothstep(2.9, 7.3, abs(p.x - 4.8 + (deposits - .48) * 3.4)))
          * (1.0 - smoothstep(-1.0, 0.0, vWorld.y));
        paint = mix(paint, vec3(.127, .169, .075), smoothstep(.26, .70, deposits + edge * .34) * edge * .85);
        paint = mix(paint, vec3(.115, .177, .159), ditch * (0.40 + .30 * silt));
        #if LOW_DETAIL == 0
          float pickedOut = smoothstep(0.58, 0.67, deposits);
          float scar = abs(fract((p.x + p.y * .26 + surfaceNoise(p * .14) * 1.17) / 12.5 + .5) - .5);
          paint *= 1.0 - (1.0 - smoothstep(.001, .004 + fwidth(scar), scar)) * close * pickedOut * .37;
        #endif
      } else {
        paint = mix(paint * (0.9 + silt * .17), paint * vec3(.52, .76, .38),
          smoothstep(.38, .65, deposits) * .92);
        float wash = line(vWorld.y / 1.3 + deposits * .075, .02);
        paint *= 1.0 - wash * (0.08 + silt * .09) * close;
      }
      paint *= 0.96 + .08 * mix(.5, grain, close);
    } else if (kind == 3 || kind == 4) {
      bool wall = abs(normal.y) < 0.74;
      float across = abs(normal.z) > 0.71 ? vWorld.x : vWorld.z;
      vec2 p = wall ? vec2(across, vWorld.y) : vWorld.xz;
      float close = 1.0 - smoothstep(30.0, 86.0, distanceToEye);
      #if LAYERED == 1
        vec3 weights = stoneWeights(normalize(vSurfaceNormal));
        float blooms = stoneGrain(vSurfacePoint, weights, vec2(.31, .22));
      #else
        float blooms = surfaceNoise(p * vec2(.31, .22));
      #endif
      float runoff = surfaceNoise(p * vec2(1.18, 0.10));
      #if LOW_DETAIL == 0
        float fineRunoff = smoothstep(0.0, .35, close) * .26;
        if (fineRunoff > 0.0) runoff = mix(runoff, surfaceNoise(p * vec2(3.6, 0.25)), fineRunoff);
      #endif
      float broad = crisp(blooms, .52);
      float inner = crisp(blooms, .64);
      float recess = crisp(runoff, .64) * (.25 + .75 * broad);
      #if LAYERED == 1
        if (close > .02) {
          // Broad cast mottling sits behind smaller aggregate. Both fade before they turn into pursuit noise.
          float grains = stoneGrain(vSurfacePoint + vec3(3.0, 0.0, 11.0), weights, vec2(4.7, 3.4));
          float tooth = smoothstep(.53, .70, grains) - smoothstep(.24, .43, 1.0 - grains) * .26;
          paint *= 1.0 + (tooth - .20) * close * (kind == 3 ? .08 : .05);
        }
      #endif
      if (kind == 3) {
        if (wall) {
          float formwork = line(p.x / 4.8 + .043, .002) * close;
          float lift = line(p.y / 2.2, .002) * close;
          vec2 bolt = abs(fract((p + vec2(0.50, 0.13)) / vec2(2.4, 2.2) + .5) - .5);
          float tie = (1.0 - smoothstep(.012, .026, length(bolt))) * close;
          paint *= 1.0 - (.34 * formwork + .20 * lift + .30 * tie);
          paint = mix(paint, paint * vec3(.60, .72, .80), recess * .78);
          // Cool painted patches sit in the lower tone, warm ones above: a two-tone hand-painted wash.
          paint = mix(paint, paint * vec3(.86, .92, 1.0), inner * .55);
          float lineHeight = vWorld.y + blooms * .49 + 4.7;
          float tide = (1.0 - smoothstep(0.12, .56, abs(lineHeight))) * (0.16 + .26 * broad);
          paint *= 1.0 - tide;
        }
        paint *= .86 + .14 * broad + .06 * inner;
      } else {
        float joint = line(p.y / 3.9, .0028) * close;
        paint *= .88 + .11 * broad + .05 * inner - joint * .32;
        paint = mix(paint, paint * vec3(.62, .52, .47), recess * (wall ? .57 : .26));
      }
    } else if (kind == 12) {
      // Rolling ground: a painted meadow on gentle ground, sand and stone on the slopes.
      vec2 p = vWorld.xz;
      float close = 1.0 - smoothstep(18.0, 64.0, distanceToEye);
      float margin = grassMargin(p, normal.y);
      float edge = clamp(fwidth(margin) * .9, .004, .04);
      float grass = smoothstep(-edge, edge, margin);
      // A deeper brushed lip where the turf breaks onto sand.
      float lip = grass * (1.0 - smoothstep(.0, .022 + edge, margin));
      vec3 bare = bareGround(p, normal.y, vWorld.y);
      vec3 turf = meadow(p, vWorld.y);
      #if LOW_DETAIL == 0
        if (close > .02) {
          // Ripples run across the sand.
          float drift = dot(p, vec2(.83, .55)) * 2.1 + surfaceNoise(p * .23) * 3.4;
          float ripple = smoothstep(.55, .95, sin(drift * 3.14159));
          bare *= 1.0 - ripple * .07 * close * (1.0 - smoothstep(.70, .62, normal.y));
        }
      #endif
      paint = mix(bare, turf, grass) * (1.0 - lip * .22);
    } else if (kind == 16) {
      paint = islandGround(paint, vWorld.xz, normal, vWorld.y, 1.0 - smoothstep(18.0, 64.0, distanceToEye));
    } else if (kind == 13 || kind == ${illustratedKind.sandstone}) {
      // Eroded facets follow the rock around corners, without a repeating bed height.
      float wash = surfaceNoise(vWorld.xz * .084 + vWorld.y * vec2(.033,-.045));
      float chip = surfaceNoise(vWorld.xz * .32 + vWorld.y * vec2(-.12,.065));
      float mineral = .78 * wash + .22 * chip;
      if (kind == ${illustratedKind.sandstone}) {
        vec3 coral = mix(vec3(.62,.15,.084), vec3(.96,.38,.16), smoothstep(-12.,26.,vWorld.y));
        coral *= .85 + .15 * crisp(mineral,.42) + .13 * crisp(mineral,.63);
        paint = mix(mix(coral,paint,.24), vec3(1.,.69,.36), smoothstep(.42,.78,normal.y));
      } else {
        paint = mix(paint, vec3(${glslColor(palette.cliffBand)}), crisp(mineral,.58) * .43);
        paint = mix(paint, vec3(${glslColor(palette.cliffCool)}), (1.0 - smoothstep(-28.,0.,vWorld.y)) * .63);
      }
    } else if (kind == 14) {
      // Scattered stones: warm and cool rock, with a little moss on their tops.
      float tone = surfaceNoise(vWorld.xz * .9 + vWorld.y * .7);
      paint *= mix(vec3(.88, .92, 1.02), vec3(1.08, 1.0, .9), smoothstep(.3, .7, tone));
      paint = mix(paint, grassDeep * 1.1, smoothstep(.72, .92, normal.y) * smoothstep(.45, .6, tone) * .8);
    #if LAYERED == 0
    } else if (kind == ${illustratedKind.concrete}) {
      float across = abs(normal.z) > .71 ? vWorld.x : vWorld.z;
      vec2 p = abs(normal.y) < .74 ? vec2(across, vWorld.y) : vWorld.xz;
      float weathering = surfaceNoise(p * vec2(.17, .10));
      paint *= .94 + .12 * smoothstep(.25, .75, weathering);
    #endif
    } else if (kind == 5) {
      float geology = surfaceNoise(vWorld.xz * .051 + vec2(vWorld.y * .024, 0.0));
      float scree = smoothstep(.48, .61, geology) * smoothstep(.31, .69, normal.y);
      paint = mix(paint, vec3(.185, .253, .176), scree * .61);
      paint *= .91 + .16 * smoothstep(.32, .69, geology);
    } else if (kind == 6) {
      float abrasion = surfaceNoise(vWorld.xz * 5.2 + vWorld.y * 3.1);
      paint *= mix(0.65, 1.0, smoothstep(.27, .49, abrasion));
    } else if (kind == 10) {
      float weathering = surfaceNoise(vWorld.xz * .19);
      float close = 1.0 - smoothstep(16.0, 48.0, distanceToEye);
      float grain = close > 0.0 ? surfaceNoise(vWorld.xz * 10.4) : .5;
      paint *= .87 + weathering * .20 + (grain - .5) * close * .13;
    }
    #if SURFACE_KIND == 8
      vec2 p = vWorld.xy;
      float run = p.y + uTime * 6.6;
      float shear = surfaceNoise(vec2(p.x * 3.6, run * .17));
      float trunks = surfaceNoise(vec2(p.x * .92 + shear * .24, run * .08));
      float foam = smoothstep(.53, .75, trunks) * smoothstep(.28, .55, shear);
      float sideDistance = abs(p.x - 65.65);
      float streamWidth = mix(3.58, 2.57, smoothstep(-5.3, 12.6, p.y));
      float margin = 1.0 - smoothstep(streamWidth - .85, streamWidth, sideDistance + shear * .31);
      float foot = smoothstep(-5.3, -1.8, p.y) * (1.0 - smoothstep(12.2, 12.66, p.y));
      vec3 body = mix(paint * vec3(.64, .81, .83), paint * 1.22, foam);
      gl_FragColor = vec4(aerial(body, vWorld, -eye, distanceToEye), margin * foot * (.27 + foam * .56));
    #elif SURFACE_KIND == 7
      vec2 p = vWorld.xz;
      float clock = uTime * .36;
      float wave = sin(p.y * 1.03 + clock + 2.0 * sin(p.x * .105) + .48 * sin(p.y * .21 - p.x * .42));
      float wind = surfaceNoise((p + vec2(-clock, 0.0)) * vec2(.061, .22));
      float strokes = smoothstep(.88, .99, wave) * smoothstep(.42, .65, wind);
      vec3 reflected = horizonColor(-eye);
      float reflectedSky = .15 + .61 * pow(1.0 - abs(eye.y), 3.0);
      float shore = max(abs(p.x) - 65.0, abs(p.y) - 64.0) + (wind - .5) * 5.5;
      float shallows = 1.0 - smoothstep(0.0, 17.0, shore);
      paint = mix(paint * vec3(.69, .86, .85), vec3(.167, .286, .247), shallows * .75);
      paint = mix(paint, reflected, reflectedSky);
      paint += vec3(.14, .19, .16) * strokes * (1.0 - smoothstep(42.0, 139.0, distanceToEye));
      gl_FragColor = vec4(aerial(paint, vWorld, -eye, distanceToEye), 1.0);
    #else
      vec3 lit;
      if (kind == ${interiorKind}) {
        float top = crisp(normal.y, .48);
        // Carry the same stone across the path and down its exposed sides.
        vec2 stone = vWorld.xz + vWorld.y * vec2(.48, -.71);
        float pool = surfaceNoise(stone * .065);
        float chips = surfaceNoise(stone * 1.37);
        float grain = surfaceNoise(stone * .32) * .76 + chips * .24;
        float facets = .77 + .22 * crisp(grain, .38) + .16 * crisp(grain, .62);
        float grit = (crisp(chips, .74) - crisp(1.0 - chips, .76)) * (1.0 - smoothstep(12., 45., distanceToEye));
        vec3 bounce = mix(vec3(.24,.23,.46), vec3(.92,.85,1.), top);
        lit = paint * bounce * (.72 + .47 * pool) * (facets + .16 * grit);
        lit += vec3(.034,.14,.23) * smoothstep(.42,.82,pool);
        lit = mix(lit, paint * vec3(1.3,1.14,1.), surfaceDaylight(vWorld, normal, dot(normal,uSun)) * .48);
      } else
      #if LAYERED == 1
        if (kind == ${illustratedKind.concrete} || kind >= ${illustratedKind.enamel}) {
          lit = illustratedSolid(kind, paint, vWorld, normal, eye, height, rimScale, distanceToEye);
        } else
      #endif
      if (kind == 15) lit = paint;
      else if (kind >= 12 && kind <= 14 || kind == 16 || kind == ${illustratedKind.sandstone}) lit = celGround(paint, vWorld, normal);
      else lit = cel(paint, vWorld, normal, eye, rimScale);
      if (kind == 16 && vWorld.y < -3.0) {
        // Two oblique projections break up the steep walls without stretching the crystals.
        float fold = surfaceNoise(vWorld.xz * .077 + vWorld.y * vec2(.062,-.039));
        float facet = surfaceNoise(vWorld.xz * .24 + vWorld.y * vec2(-.13,.09));
        float seam = abs(.72 * fold + .28 * facet - .59);
        float glow = smoothstep(.44,.76,facet);
        vec3 rock = mix(vec3(.021,.018,.075), vec3(.074,.056,.19), smoothstep(.25,.66,fold));
        rock *= .8 + .3 * crisp(facet,.48);
        rock += vec3(.018,.16,.23) * glow * (1.0 - smoothstep(.01,.15,seam));
        rock += vec3(.11,.58,.74) * glow * (1.0 - smoothstep(.002,.012,seam));
        rock += vec3(.16,.029,.18) * (1.0 - smoothstep(-43.,-14.,vWorld.y));
        float cave = (1.0 - smoothstep(-14.,-3.,vWorld.y)) * (1.0 - smoothstep(.15,.65,desertWeight));
        lit = mix(lit, rock, cave);
      }
      #ifdef NIGHT
        gl_FragColor = vec4(museumLight(vWorld, normal, paint, lit), 1.0);
      #else
        lit += explosionLight(vWorld, normal, paint);
        gl_FragColor = vec4(aerial(lit, vWorld, -eye, distanceToEye), 1.0);
      #endif
    #endif
    #include <colorspace_fragment>
  }
`

const waterVertexShader = /* glsl */ `
  varying vec3 vWorld, vNormal;
  varying vec2 vWaterPoint;
  varying float vWaterDepth;
  attribute float waterDepth;

  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    vNormal = transpose(mat3(viewMatrix)) * normalMatrix * normal;
    vWaterPoint = position.xz;
    vWaterDepth = waterDepth;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`

const waterFragmentShader = /* glsl */ `
  ${lightingGLSL}
  uniform vec3 uColor;
  uniform sampler2D uSurfaceNoise;
  varying vec3 vWorld, vNormal;
  varying vec2 vWaterPoint;
  varying float vWaterDepth;

  float surfaceNoise(vec2 p) {
    return texture2D(uSurfaceNoise, (p + .5) / 32.0).r;
  }

  ${waterGLSL}

  void main() {
    if (burnedAway(vWorld)) discard;
    vec3 toEye = cameraPosition - vWorld;
    float distanceToEye = length(toEye);
    vec3 eye = toEye / max(distanceToEye, .001);
    vec3 normal = normalize(vNormal);
    vec4 water = paintedWater(uColor, vWorld, normal, eye, vWaterPoint, vWaterDepth);
    water.rgb += explosionLight(vWorld, normal, uColor);
    vec3 hazed = mix(water.rgb, hazeColor(-eye), veil(cameraPosition, vWorld, distanceToEye));
    gl_FragColor = vec4(waterVeil(throughFieldFog(hazed, distanceToEye), -eye, distanceToEye), water.a);
    #include <colorspace_fragment>
  }
`

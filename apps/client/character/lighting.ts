import {
  BackSide, Color, MeshBasicMaterial, Vector2, Vector3, Vector4, type MeshStandardMaterial,
} from 'three'
import { palette, style } from '../environment/palette'

export const characterLooks = {
  production: { keyAzimuth: style.sun.azimuth, keyElevation: style.sun.elevation,
    rimAzimuth: style.sun.azimuth, rimElevation: style.sun.elevation,
    threshold: 0.18, fill: 0.38, softness: 0.027, rim: 0.75, specular: 0.50, outline: 0.65 },
  soft: { keyAzimuth: -30, keyElevation: 35, rimAzimuth: 136, rimElevation: 32,
    threshold: 0.07, fill: 0.63, softness: 0.09, rim: 0.24, specular: 0.35, outline: 0.55 },
  hard: { keyAzimuth: -68, keyElevation: 32, rimAzimuth: 116, rimElevation: 24,
    threshold: 0.26, fill: 0.22, softness: 0.002, rim: 0.83, specular: 0.95, outline: 1.22 },
} as const

export type CharacterLook = { -readonly [K in keyof typeof characterLooks.production]: number }
export type CharacterLookName = keyof typeof characterLooks

const rimTint = { value: new Color(palette.rim) }
const pilotLighting = {
  uActorKey: { value: new Vector3() },
  uActorRim: { value: new Vector3() },
  uActorRimTint: rimTint,
  uActorBands: { value: new Vector4() },
  uActorSpecular: { value: 0 },
}
const outlineStrength = { value: 1 }
const outlineViewport = { value: new Vector2(1, 1) }

export function resizeActorOutlines(width: number, height: number) {
  outlineViewport.value.set(Math.max(1, width), Math.max(1, height))
}

function direction(out: Vector3, azimuth: number, elevation: number) {
  const az = azimuth * Math.PI / 180
  const el = elevation * Math.PI / 180
  out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
}

export function setCharacterLook(look: CharacterLook) {
  direction(pilotLighting.uActorKey.value, look.keyAzimuth, look.keyElevation)
  direction(pilotLighting.uActorRim.value, look.rimAzimuth, look.rimElevation)
  pilotLighting.uActorBands.value.set(look.threshold, look.fill, look.softness, look.rim)
  pilotLighting.uActorSpecular.value = look.specular
  outlineStrength.value = look.outline
}
setCharacterLook(characterLooks.production)

const companionLighting = {
  uActorKey: { value: new Vector3(...style.sun.direction) },
  uActorRim: { value: new Vector3(...style.sun.direction) },
  uActorRimTint: rimTint,
  uActorBands: { value: new Vector4(0.19, 0.34, 0.012, 0.79) },
  uActorSpecular: { value: 0 },
}

const finishes = {
  gear: { shadow: [0.72, 0.91, 1.34], base: [0.003, 0.006, 0.014],
    light: [1.16, 1.10, 1.03], lift: [0.011, 0.011, 0.013], response: [0, 0, 1, 0.22], spec: [1, 0, 0] },
  skin: { shadow: [1.35, 0.93, 0.88], base: [0.023, 0.009, 0.008],
    light: [0.97, 0.94, 0.93], lift: [0.018, 0.012, 0.009], response: [-0.20, 0.13, 0.40, 0.18], spec: [0.98, 0.024, 0] },
  faceDetail: { shadow: [1.32, 1.13, 1.12], base: [0, 0, 0],
    light: [1.025, 1.00, 0.98], lift: [0, 0, 0], response: [-0.21, 0.21, 0, 0.18], spec: [1, 0, 0] },
  hair: { shadow: [0.90, 0.85, 1.23], base: [0.008, 0.008, 0.014],
    light: [1.16, 1.06, 0.99], lift: [0.018, 0.010, 0.008], response: [-0.015, 0, 0.22, 0.19], spec: [0.925, 0.035, 1] },
  suit: { shadow: [0.74, 0.91, 1.18], base: [0.006, 0.008, 0.016],
    light: [1.19, 1.18, 1.13], lift: [0.018, 0.022, 0.024], response: [0.01, 0, 0.62, 0.22], spec: [0.95, 0.059, 0] },
  armor: { shadow: [0.73, 0.89, 1.13], base: [0.007, 0.010, 0.017],
    light: [1.20, 1.15, 1.07], lift: [0.025, 0.023, 0.020], response: [0, 0.015, 0.84, 0.20], spec: [0.965, 0.10, 0] },
}

export type CharacterFinish = keyof typeof finishes | 'cloth'

export function pilotFinish(material: MeshStandardMaterial): CharacterFinish {
  return material.name === 'Pilot_Body' ? 'skin' : 'faceDetail'
}

export function characterUniforms(finish: CharacterFinish) {
  if (finish === 'cloth') return pilotLighting
  const { shadow, base, light, lift, response, spec } = finishes[finish]
  return {
    ...(finish === 'gear' ? companionLighting : pilotLighting),
    uFinishShadow: { value: new Vector3(...shadow) },
    uFinishBase: { value: new Vector3(...base) },
    uFinishLight: { value: new Vector3(...light) },
    uFinishLift: { value: new Vector3(...lift) },
    uFinishResponse: { value: new Vector4(...response) },
    uFinishSpec: { value: new Vector3(...spec) },
  }
}

export const characterLightingGLSL = /* glsl */ `
  uniform vec3 uActorKey, uActorRim, uActorRimTint;
  uniform vec3 uFinishShadow, uFinishBase, uFinishLight, uFinishLift, uFinishSpec;
  uniform vec4 uActorBands, uFinishResponse;
  uniform float uActorSpecular, uDamageFlash;

  float actorRim(vec3 normal, vec3 eye, float width) {
    float edge = abs(dot(normal, eye));
    float edgeAA = clamp(0.5 * fwidth(edge), 0.006, 0.07);
    return (1.0 - smoothstep(width - edgeAA, width + edgeAA, edge))
      * smoothstep(0.34, 0.56, dot(normal, uActorRim));
  }

  vec3 shadeActor(vec3 paint, vec3 normal, vec3 eye) {
    float incidence = dot(normal, uActorKey);
    float aa = clamp(0.5 * fwidth(incidence), 0.002, 0.055) + uActorBands.z;
    float edgeAt = uActorBands.x + uFinishResponse.x;
    float lit = smoothstep(edgeAt - aa, edgeAt + aa, incidence);
    float cameraFill = max(dot(normal, eye), 0.0) * 0.055;
    vec3 shadow = paint * uFinishShadow * (uActorBands.y + uFinishResponse.y + cameraFill) + uFinishBase;
    vec3 light = paint * uFinishLight + uFinishLift;

    vec3 halfVector = normalize(uActorKey + eye + vec3(0.0, 0.0001, 0.0));
    float highlight = dot(normal, halfVector);
    float specAA = clamp(0.5 * fwidth(highlight), 0.004, 0.045);
    float sharpSpec = smoothstep(uFinishSpec.x - specAA, uFinishSpec.x + specAA, highlight);
    float broadHairSpec = smoothstep(0.16, 0.68, dot(normal, uActorKey))
      * smoothstep(0.18, 0.76, max(dot(normal, eye), 0.0));
    float spec = mix(sharpSpec, broadHairSpec, step(0.5, uFinishSpec.z)) * lit
      * smoothstep(0.20, 0.36, abs(dot(normal, eye)));
    // Broad hair highlights stay within the painted pigment instead of lifting
    // sculpted strands toward grey or white.
    vec3 specularTint = mix(vec3(1.0, 0.86, 0.75), paint * vec3(1.12, 1.02, 0.98), step(0.5, uFinishSpec.z));
    light += specularTint * spec * uFinishSpec.y * uActorSpecular;

    float rim = actorRim(normal, eye, uFinishResponse.w);
    return mix(mix(shadow, light, lit), uActorRimTint, rim * uActorBands.w * uFinishResponse.z);
  }

  vec3 shadeCloth(vec3 paint, vec3 normal, vec3 eye) {
    float key = dot(normal, uActorKey);
    // Sky light keeps upward folds readable on the side turned away from the sun.
    float incidence = max(key, 0.78 * normal.y + 0.37 * key);
    float aa = clamp(0.5 * fwidth(incidence), 0.003, 0.055) + uActorBands.z * 0.7;
    float edgeAt = uActorBands.x - 0.10;
    float lit = smoothstep(edgeAt - aa, edgeAt + aa, incidence);
    vec3 shadow = paint * vec3(0.78, 0.68, 0.76) * (uActorBands.y + 0.37) + vec3(0.010, 0.012, 0.020);
    vec3 light = paint * vec3(1.04, 1.01, 0.99) + vec3(0.018, 0.024, 0.032);
    return mix(mix(shadow, light, lit), uActorRimTint, actorRim(normal, eye, 0.18) * uActorBands.w * 0.18);
  }
`

export function pilotOutline(finish: CharacterFinish, source: MeshStandardMaterial) {
  if (source.alphaTest || source.transparent || (finish !== 'hair' && finish !== 'armor' && finish !== 'suit')) return
  return actorOutline(inkFrom(source.color), 1.32, 9, 29, outlineStrength)
}

export function companionOutline(source: MeshStandardMaterial) {
  if (source.alphaTest || source.transparent || source.name === 'Eye' || source.name === 'Black') return
  return actorOutline(inkFrom(source.color), .87, 8, 25)
}

/**
 * Ink for generated outfit pieces. `clip` outlines only the part of a garment
 * shell its coverage keeps, matching the garment's own discard.
 */
export function outfitOutline(fill: Color, clip: boolean, cloth: boolean) {
  const inkColor = cloth ? fill.clone().multiplyScalar(0.48).lerp(inkViolet, 0.24) : inkFrom(fill)
  const outline = actorOutline(inkColor, cloth ? 0.80 : 1.32, 9, 29, outlineStrength)
  const ink = outline.material.onBeforeCompile
  outline.material.onBeforeCompile = (shader, renderer) => {
    ink(shader, renderer)
    // Basic materials only transform normals when skinned; rigid props need them too.
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
      '#ifndef USE_SKINNING\nvec3 transformedNormal = normalMatrix * vec3(normal);\n#endif\n#include <project_vertex>')
    if (!clip) return
    shader.vertexShader = 'attribute vec3 garment;\nvarying float vGarment;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGarment = garment.x;')
    shader.fragmentShader = 'varying float vGarment;\n' + shader.fragmentShader
      .replace('void main() {', 'void main() { if (vGarment < 0.0) discard;')
  }
  outline.material.customProgramCacheKey = () => clip ? 'outfit-outline-clip' : 'outfit-outline'
  return outline
}

/** Ink is the surface's own colour pushed deep and toward violet, so lines read as drawn in a darker shade of the fill. */
const inkViolet = new Color(0x1b1535)
function inkFrom(fill: Color) {
  return fill.clone().multiplyScalar(0.3).lerp(inkViolet, 0.45)
}

export type ActorOutline = { material: MeshBasicMaterial; range: number }

function actorOutline(color: Color, width: number, near: number, far: number, strength = { value: 1 }): ActorOutline {
  const outline = new MeshBasicMaterial({ color, name: 'Actor outline', side: BackSide, toneMapped: false, fog: false })
  outline.onBeforeCompile = shader => {
    shader.uniforms.uOutlineStrength = strength
    shader.uniforms.uOutlineViewport = outlineViewport
    shader.uniforms.uOutlineWidth = { value: new Vector3(width, near, far) }
    shader.vertexShader = 'uniform float uOutlineStrength;\nuniform vec2 uOutlineViewport;\nuniform vec3 uOutlineWidth;\n' + shader.vertexShader
      .replace('#include <project_vertex>', /* glsl */ `
        #include <project_vertex>
        // The back-face normal is flipped. Project the extrusion before measuring its width in pixels.
        vec3 normal = normalize(transformedNormal);
        float depth = max(.01, -mvPosition.z);
        vec2 direction = normal.xy + normal.z * mvPosition.xy / depth;
        vec2 extrusion = direction / max(length(direction), .55);
        float distanceToEye = length(mvPosition.xyz);
        // Hand-inked weight: heavier on the silhouette-facing rim, lighter where the surface turns toward the eye, with a slow wobble.
        float facing = clamp(abs(normal.z), 0.0, 1.0);
        vec3 wobbleAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float wobble = .82 + .36 * sin(wobbleAt.x * 7.3 + wobbleAt.y * 5.1 + wobbleAt.z * 6.2);
        float width = uOutlineWidth.x * uOutlineStrength * mix(1.25, .7, facing) * wobble
          * (1.0 - smoothstep(uOutlineWidth.y, uOutlineWidth.z, distanceToEye));
        gl_Position.xy -= extrusion * width * 2.0 * gl_Position.w / uOutlineViewport;
      `)
    shader.fragmentShader = 'uniform float uOutlineStrength;\n' + shader.fragmentShader
      .replace('void main() {', 'void main() { if (uOutlineStrength <= 0.0) discard;')
  }
  return { material: outline, range: far }
}

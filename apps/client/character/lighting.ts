import {
  BackSide, Color, MeshBasicMaterial, Vector2, Vector3, Vector4, type MeshStandardMaterial,
} from 'three'
import { palette, style } from '../environment/palette'
import { fieldFogGLSL, fieldFogUniforms } from '../environment/field-fog'

export const characterLooks = {
  production: { keyAzimuth: style.sun.azimuth, keyElevation: style.sun.elevation,
    rimAzimuth: style.sun.azimuth, rimElevation: style.sun.elevation,
    threshold: 0.22, fill: 0.44, softness: 0.006, rim: 0.64, specular: 0.56, outline: 1 },
  soft: { keyAzimuth: -30, keyElevation: 35, rimAzimuth: 136, rimElevation: 32,
    threshold: 0.07, fill: 0.63, softness: 0.09, rim: 0.24, specular: 0.35, outline: 0.55 },
  hard: { keyAzimuth: -68, keyElevation: 32, rimAzimuth: 116, rimElevation: 24,
    threshold: 0.26, fill: 0.22, softness: 0.002, rim: 0.83, specular: 0.95, outline: 1.22 },
} as const

export type CharacterLook = { -readonly [K in keyof typeof characterLooks.production]: number }
export type CharacterLookName = keyof typeof characterLooks

const rimTint = { value: new Color(palette.rim) }
const skyRimTint = { value: new Color(palette.skyRim) }
const pilotLighting = {
  uActorKey: { value: new Vector3() },
  uActorRim: { value: new Vector3() },
  uActorRimTint: rimTint,
  uActorSkyRim: skyRimTint,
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

export function setCharacterLook(look: CharacterLook, rim: number = palette.rim, sky: number = palette.skyRim) {
  rimTint.value.setHex(rim)
  skyRimTint.value.setHex(sky)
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
  uActorSkyRim: skyRimTint,
  uActorBands: { value: new Vector4(0.17, 0.40, 0.006, 0.79) },
  uActorSpecular: { value: characterLooks.production.specular },
}

const finishes = {
  gear: { shadow: [0.73, 0.91, 1.24], base: [0.004, 0.007, 0.013],
    light: [1.10, 1.10, 1.08], lift: [0.014, 0.016, 0.020], response: [0, 0, 0.78, 0.15], spec: [0.94, 0.12] },
  skin: { shadow: [1.22, 0.87, 0.92], base: [0.023, 0.009, 0.011],
    light: [1.00, 0.96, 0.93], lift: [0.013, 0.009, 0.008], response: [-0.15, 0.15, 0.32, 0.14], spec: [0.98, 0.018] },
  faceDetail: { shadow: [1.32, 1.13, 1.12], base: [0, 0, 0],
    light: [1.025, 1.00, 0.98], lift: [0, 0, 0], response: [-0.15, 0.21, 0, 0.18], spec: [1, 0] },
  hair: { shadow: [0.90, 0.85, 1.23], base: [0.008, 0.008, 0.014],
    light: [1.07, 1.02, 1.00], lift: [0.014, 0.010, 0.014], response: [-0.015, 0, 0.30, 0.15], spec: [1, 0] },
  suit: { shadow: [0.74, 0.91, 1.18], base: [0.006, 0.008, 0.016],
    light: [1.10, 1.10, 1.08], lift: [0.019, 0.022, 0.028], response: [0.01, 0, 0.46, 0.16], spec: [0.95, 0.036] },
  armor: { shadow: [0.73, 0.89, 1.13], base: [0.007, 0.010, 0.017],
    light: [1.12, 1.10, 1.06], lift: [0.023, 0.023, 0.026], response: [0, 0.015, 0.78, 0.16], spec: [0.965, 0.12] },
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
    uFinishSpec: { value: new Vector2(...spec) },
  }
}

export const characterLightingGLSL = /* glsl */ `
  uniform vec3 uActorKey, uActorRim, uActorRimTint, uActorSkyRim;
  uniform vec3 uFinishShadow, uFinishBase, uFinishLight, uFinishLift;
  uniform vec2 uFinishSpec;
  uniform vec4 uActorBands, uFinishResponse;
  uniform float uActorSpecular, uDamageFlash;
  uniform vec3 uDamageTint;

  float actorEdge(vec3 normal, vec3 eye, float width) {
    float edge = abs(dot(normal, eye));
    float edgeAA = clamp(0.5 * fwidth(edge), 0.006, 0.05);
    return 1.0 - smoothstep(width - edgeAA, width + edgeAA, edge);
  }

  /**
   * A thin cool rim on the shadow side, brightest where the surface turns up toward the sky. It cuts the
   * silhouette out of whatever stands behind, the way an illustrator separates a figure from its background.
   */
  vec3 actorRims(vec3 shaded, vec3 paint, vec3 normal, vec3 eye, float lit, float width, float strength) {
    float edge = actorEdge(normal, eye, width);
    float sun = edge * smoothstep(0.32, 0.60, dot(normal, uActorRim));
    float sky = edge * (1.0 - lit) * smoothstep(-0.04, 0.58, normal.y);
    shaded = mix(shaded, mix(uActorRimTint, paint, 0.28), sun * uActorBands.w * strength);
    return mix(shaded, mix(uActorSkyRim, paint, 0.34), sky * uActorBands.w * strength * 0.64);
  }

  vec3 shadeActor(vec3 paint, vec3 normal, vec3 eye) {
    float incidence = dot(normal, uActorKey);
    float aa = clamp(0.5 * fwidth(incidence), 0.002, 0.055) + uActorBands.z;
    float edgeAt = uActorBands.x + uFinishResponse.x;
    float lit = smoothstep(edgeAt - aa, edgeAt + aa, incidence);
    float cameraFill = max(dot(normal, eye), 0.0) * 0.055;
    // Shadows keep the paint's hue, pushed richer, instead of sinking toward grey.
    vec3 shadow = vibrance(paint * uFinishShadow, .7) * (uActorBands.y + uFinishResponse.y + cameraFill) + uFinishBase;
    vec3 light = paint * uFinishLight + uFinishLift;

    vec3 halfVector = normalize(uActorKey + eye + vec3(0.0, 0.0001, 0.0));
    float highlight = dot(normal, halfVector);
    float specAA = clamp(0.5 * fwidth(highlight), 0.004, 0.045);
    float spec = smoothstep(uFinishSpec.x - specAA, uFinishSpec.x + specAA, highlight) * lit
      * smoothstep(0.20, 0.36, abs(dot(normal, eye)));
    vec3 specularLift = max(vec3(1.0, 0.95, 0.87) - light, 0.0);
    light += specularLift * spec * uFinishSpec.y * uActorSpecular;

    return actorRims(mix(shadow, light, lit), paint, normal, eye, lit, uFinishResponse.w, uFinishResponse.z);
  }

  vec3 shadeCloth(vec3 paint, vec3 normal, vec3 eye) {
    float key = dot(normal, uActorKey);
    float aa = clamp(0.5 * fwidth(key), 0.003, 0.055) + uActorBands.z * 0.7;
    float edgeAt = uActorBands.x - 0.06;
    float lit = smoothstep(edgeAt - aa, edgeAt + aa, key);
    // Upturned folds take a little sky fill within the shadow mass.
    float sky = smoothstep(-0.25, 0.75, normal.y);
    vec3 shadow = paint * vec3(0.84, 0.77, 0.96) * (uActorBands.y + 0.10 + 0.17 * sky)
      + mix(vec3(0.006, 0.007, 0.014), vec3(0.015, 0.019, 0.030), sky);
    float plane = smoothstep(0.67 - aa, 0.67 + aa, key);
    vec3 light = paint * mix(vec3(0.91, 0.91, 0.95), vec3(1.0, 0.98, 0.95), plane)
      + mix(vec3(0.016, 0.019, 0.028), vec3(0.030, 0.033, 0.043), plane);
    return actorRims(mix(shadow, light, lit), paint, normal, eye, lit, 0.15, 0.37);
  }
`

export function pilotOutline(finish: CharacterFinish, source: MeshStandardMaterial) {
  if (source.alphaTest || source.transparent) return
  // The body carries the figure's contour, so it inks in one warm sepia whatever the skin dye.
  if (finish === 'skin') return actorOutline(skinInk, contour.width, contour.near, contour.far, outlineStrength)
  if (finish !== 'hair' && finish !== 'armor' && finish !== 'suit') return
  return actorOutline(inkFrom(source.color), contour.width, contour.near, contour.far, outlineStrength)
}

export function companionOutline(source: MeshStandardMaterial) {
  if (source.alphaTest || source.transparent || source.name === 'Eye' || source.name === 'Black') return
  return actorOutline(inkFrom(source.color), 2.2, 8, 50)
}

/**
 * Ink for generated outfit pieces. `clip` outlines only the part of a garment
 * shell its coverage keeps, matching the garment's own discard. `welded` names
 * a vertex attribute of smooth normals to extrude the hull along, for faceted
 * pieces whose split normals would crack it open at the creases.
 */
export function outfitOutline(fill: Color, clip: boolean, cloth: boolean, welded?: string) {
  const outline = actorOutline(inkFrom(fill), cloth ? contour.width * 0.85 : contour.width, contour.near, contour.far, outlineStrength)
  const ink = outline.material.onBeforeCompile
  outline.material.onBeforeCompile = (shader, renderer) => {
    ink(shader, renderer)
    // Basic materials only transform normals when skinned; rigid props need them too, flipped for the back face
    // the way the skinned path flips them, or the hull would shrink inside the prop instead of framing it.
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
      '#ifndef USE_SKINNING\nvec3 transformedNormal = normalMatrix * vec3(normal);\n#ifdef FLIP_SIDED\ntransformedNormal = -transformedNormal;\n#endif\n#endif\n#include <project_vertex>')
    if (welded) {
      shader.vertexShader = `attribute vec3 ${welded};\n` + shader.vertexShader
        .replace('normalMatrix * vec3(normal)', `normalMatrix * ${welded}`)
    }
    if (!clip) return
    shader.vertexShader = 'attribute vec3 garment;\nvarying float vGarment;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGarment = garment.x;')
    shader.fragmentShader = 'varying float vGarment;\n' + shader.fragmentShader
      .replace('void main() {', 'void main() { if (vGarment < 0.0) discard;')
  }
  outline.material.customProgramCacheKey = () => (clip ? 'outfit-outline-clip' : 'outfit-outline') + (welded ? '-' + welded : '')
  return outline
}

/** Keep the dye in the ink while capping its value on bright fills. */
const inkViolet = new Color(0x1b1535)
function inkFrom(fill: Color) {
  const peak = Math.max(fill.r, fill.g, fill.b)
  return fill.clone().multiplyScalar(0.055 / (0.45 + peak)).add(inkViolet)
}
const skinInk = new Color(0x3b1d2a)

/**
 * Pilot contour weight in CSS pixels at the silhouette, and the distances over which it thins and then
 * drops out. The line stays on at gameplay distance so pilots read as drawn figures against the painted world.
 */
const contour = { width: 2.75, near: 7, far: 84 }

export type ActorOutline = { material: MeshBasicMaterial; range: number }

/**
 * How far the hull sits behind its surface along the view ray, in metres. Ink then shows only where the figure
 * stands clear of what is behind it: the silhouette, a chin over the neck, an arm over the body. Shallow folds,
 * eye sockets, the mouth crease and stacked hair cards stay clean instead of speckling with ink as the pose moves.
 */
const inkDepth = 0.012

function actorOutline(color: Color, width: number, near: number, far: number, strength = { value: 1 }): ActorOutline {
  const outline = new MeshBasicMaterial({ color, name: 'Actor outline', side: BackSide, toneMapped: false, fog: false })
  outline.onBeforeCompile = shader => {
    shader.uniforms.uOutlineStrength = strength
    shader.uniforms.uOutlineViewport = outlineViewport
    shader.uniforms.uOutlineWidth = { value: new Vector4(width, near, far, inkDepth) }
    Object.assign(shader.uniforms, fieldFogUniforms)
    shader.vertexShader = 'uniform float uOutlineStrength;\nuniform vec2 uOutlineViewport;\nuniform vec4 uOutlineWidth;\nvarying float vInkDistance;\n' + shader.vertexShader
      .replace('#include <project_vertex>', /* glsl */ `
        #include <project_vertex>
        float distanceToEye = length(mvPosition.xyz);
        vInkDistance = distanceToEye;
        mvPosition.xyz += mvPosition.xyz / max(distanceToEye, 1e-4) * uOutlineWidth.w;
        gl_Position = projectionMatrix * mvPosition;
        // The back-face normal is flipped. Project the extrusion before measuring its width in pixels.
        vec3 normal = normalize(transformedNormal);
        float depth = max(.01, -mvPosition.z);
        vec2 direction = normal.xy + normal.z * mvPosition.xy / depth;
        vec2 extrusion = direction / max(length(direction), .55);
        // Hand-inked weight: heavier on the silhouette-facing rim, lighter where the surface turns toward the eye.
        // The gentle swell is keyed to the bind pose, so it is drawn onto the figure and does not crawl as it moves.
        float facing = clamp(abs(normal.z), 0.0, 1.0);
        float swell = .92 + .16 * sin(position.x * 7.3 + position.y * 5.1 + position.z * 6.2);
        float width = uOutlineWidth.x * uOutlineStrength * mix(1.2, .65, facing) * swell
          * mix(1.0, .58, smoothstep(uOutlineWidth.y, uOutlineWidth.z * .6, distanceToEye))
          * (1.0 - smoothstep(uOutlineWidth.z * .85, uOutlineWidth.z, distanceToEye));
        // Pilot pressure
        gl_Position.xy -= extrusion * width * 2.0 * gl_Position.w / uOutlineViewport;
      `)
    shader.fragmentShader = fieldFogGLSL + '\nuniform float uOutlineStrength;\nvarying float vInkDistance;\n' + shader.fragmentShader
      .replace('void main() {', 'void main() { if (uOutlineStrength <= 0.0) discard;')
      .replace('#include <opaque_fragment>', 'outgoingLight = throughFieldFog(outgoingLight, vInkDistance);\n#include <opaque_fragment>')
  }
  return { material: outline, range: far }
}

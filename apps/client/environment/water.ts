import { BufferGeometry, DataTexture, Float32BufferAttribute, LinearFilter, RedFormat, Vector4, type Mesh, type ShaderMaterial } from 'three'
import type { StageHull } from '../../../packages/shared/physics/stage'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { palette } from './palette'

export type WaterShape = Pick<StageHull, 'vertices' | 'faces'>
export type ShoreSegment = readonly [Pick<Vec3, 'x' | 'z'>, Pick<Vec3, 'x' | 'z'>]
export type WaterMesh = Mesh<BufferGeometry, ShaderMaterial>

export interface WaterOptions {
  /** Defaults to the open edges of the surface mesh. Supply banks for a sheet that extends under land. */
  shore?: readonly ShoreSegment[]
  color?: number
  scale?: number
  flow?: readonly [number, number]
  /** Sloped channels advect their ripples along the fall of the surface. */
  channel?: boolean
  depth?: number | ((surface: Vec3) => number)
}

export function meshShore({ vertices, faces }: WaterShape) {
  const edges = new Map<string, ShoreSegment>()
  for (let i = 0; i < faces.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = faces[i + j], b = faces[i + (j + 1) % 3]
      const key = a < b ? `${a}/${b}` : `${b}/${a}`
      if (edges.has(key)) edges.delete(key)
      else edges.set(key, [vertices[a], vertices[b]])
    }
  }
  return [...edges.values()]
}

const shoreReach = 3

/** Bake the distance in the mesh's XZ plane, independent of the surface's triangulation and placement. */
function shoreField(shore: readonly ShoreSegment[]) {
  if (!shore.length) return undefined
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity
  for (const [a, b] of shore) {
    left = Math.min(left, a.x, b.x)
    bottom = Math.min(bottom, a.z, b.z)
    right = Math.max(right, a.x, b.x)
    top = Math.max(top, a.z, b.z)
  }
  left -= shoreReach
  bottom -= shoreReach
  const spanX = right + shoreReach - left, spanZ = top + shoreReach - bottom
  const width = Math.min(1024, Math.ceil(spanX * 8)), height = Math.min(1024, Math.ceil(spanZ * 8))
  const stepX = spanX / width, stepZ = spanZ / height
  const data = new Uint8Array(width * height).fill(255)

  for (const [a, b] of shore) {
    const dx = b.x - a.x, dz = b.z - a.z
    const lengthSquared = dx * dx + dz * dz
    if (!lengthSquared) continue
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - shoreReach - left) / stepX))
    const z0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - shoreReach - bottom) / stepZ))
    const x1 = Math.min(width - 1, Math.floor((Math.max(a.x, b.x) + shoreReach - left) / stepX))
    const z1 = Math.min(height - 1, Math.floor((Math.max(a.z, b.z) + shoreReach - bottom) / stepZ))
    for (let z = z0; z <= z1; z++) {
      const pz = bottom + (z + .5) * stepZ - a.z
      for (let x = x0; x <= x1; x++) {
        const px = left + (x + .5) * stepX - a.x
        const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / lengthSquared))
        const distance = Math.hypot(px - t * dx, pz - t * dz)
        const index = x + z * width
        data[index] = Math.min(data[index], Math.round(distance * 255 / shoreReach))
      }
    }
  }
  const texture = new DataTexture(data, width, height, RedFormat)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return { texture, bounds: new Vector4(left, bottom, 1 / spanX, 1 / spanZ) }
}

function subdivide({ vertices, faces }: WaterShape) {
  const points = [...vertices]
  const triangles: number[] = []
  const midpoints = new Map<number, number>()
  const midpoint = (a: number, b: number) => {
    const key = Math.min(a, b) * vertices.length + Math.max(a, b)
    const existing = midpoints.get(key)
    if (existing !== undefined) return existing
    const v = vertices[a], w = vertices[b], index = points.length
    points.push({ x: (v.x + w.x) * .5, y: (v.y + w.y) * .5, z: (v.z + w.z) * .5 })
    midpoints.set(key, index)
    return index
  }
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i], b = faces[i + 1], c = faces[i + 2]
    const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a)
    triangles.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
  }
  return { vertices: points, faces: triangles }
}

export function waterSurface(shape: WaterShape, { shore = meshShore(shape), depth = 1.5 }: WaterOptions) {
  // Deep and shallow patches should follow the bed even when the water mesh is a coarse fan.
  const { vertices, faces } = typeof depth === 'number' ? shape : subdivide(subdivide(shape))
  const geometry = new BufferGeometry().setIndex([...faces])
    .setAttribute('position', new Float32BufferAttribute(vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
    .setAttribute('waterDepth', new Float32BufferAttribute(vertices.map(point =>
      Math.max(0, typeof depth === 'number' ? depth : depth(point))), 1))
  geometry.computeVertexNormals()
  const field = shoreField(shore)
  if (field) geometry.addEventListener('dispose', () => field.texture.dispose())
  return { geometry, field }
}

export const waterRippleCount = 4

export const submergedGLSL = /* glsl */ `
  uniform vec2 uWaterCamera;
  uniform vec3 uWaterHaze;

  float underwaterLength(vec3 ray, float reach) {
    return ray.y > .001 ? min(reach, uWaterCamera.x / ray.y) : reach;
  }

  vec3 waterVeil(vec3 color, vec3 ray, float distanceToEye) {
    if (uWaterCamera.y <= 0.0) return color;
    float distanceInWater = underwaterLength(ray, distanceToEye);
    vec3 filtered = color * mix(vec3(1.0), vec3(.48, .86, 1.0), 1.0 - exp(-distanceInWater * .29));
    return mix(color, mix(filtered, uWaterHaze, min(.89, 1.0 - exp(-distanceInWater * .15))), uWaterCamera.y);
  }
`

export const waterCausticGLSL = /* glsl */ `
  float waterCaustic(vec2 p, float time) {
    vec2 a = sin(p * vec2(2.6, 2.1) + sin(p.yx * vec2(.93, 1.81) - time) * 1.9 + time * vec2(.64, -.41));
    float ridge = abs(a.x + a.y);
    return 1.0 - smoothstep(.09, .19 + fwidth(ridge), ridge);
  }
`

export const waterGLSL = /* glsl */ `
  uniform vec3 uWaterBlue, uWaterReflection, uWaterFoam, uWaterDeep;
  uniform float uWaterScale;
  uniform vec2 uWaterFlow;
  uniform sampler2D uWaterShore;
  uniform vec4 uWaterShoreBounds;
  uniform vec4 uWaterRipples[${waterRippleCount}];

  vec4 paintedWater(vec3 paint, vec3 world, vec3 normal, vec3 eye, vec2 local, float depth) {
    #ifdef WATER_CHANNEL
      // Elevation is continuous around the channel's bends and decreases downstream.
      vec2 p = vec2(world.x - world.z * .24, -world.y * 4.0) * uWaterScale - uWaterFlow * uTime;
    #else
      vec2 p = world.xz * uWaterScale - uWaterFlow * uTime;
    #endif
    vec2 warp = vec2(surfaceNoise(p * .20), surfaceNoise(p * .26 + vec2(7.1, 13.6))) - .5;
    float broad = surfaceNoise(p * vec2(.24, .38) + warp * 1.15);
    float phase = dot(p, vec2(.79, 2.8)) + warp.x * 4.0;
    float crossWave = dot(p, vec2(1.92, -1.13)) + warp.y * 4.5 + uTime * .74;
    float detail = 1.0 - smoothstep(.35, 2.0, fwidth(phase));
    vec2 slope = vec2(cos(phase), cos(crossWave)) * .085 * detail;
    vec3 waved = normalize(normal + vec3(slope.x, 0.0, slope.y));
    float facing = clamp(abs(dot(waved, eye)), 0.0, 1.0);
    float fresnel = pow(1.0 - facing, 2.6);
    float ripple = sin(phase) * cos(crossWave);
    float bank = ${shoreReach.toFixed(1)};
    #ifdef WATER_SHORE
      vec2 uv = (local - uWaterShoreBounds.xy) * uWaterShoreBounds.zw;
      bank = texture2D(uWaterShore, uv).r * ${shoreReach.toFixed(1)};
    #endif
    #ifdef WATER_CHANNEL
      depth = min(depth, .05 + bank * .42);
    #endif
    if (!gl_FrontFacing) {
      // A bright overhead window closes into a deeper reflection at grazing angles.
      float windowLight = smoothstep(.49, .74, facing + ripple * .067);
      float silver = smoothstep(.25, .96, ripple) * detail;
      vec3 underside = mix(uWaterDeep * .73, uWaterReflection, .09 + .38 * windowLight + .15 * broad + .24 * silver);
      return vec4(underside, mix(.94, .26, windowLight));
    }

    float sun = castLight(world, normal, max(.1, dot(normal, uSun))) * cloudLight(world);
    float reflection = smoothstep(.36, .80, broad + ripple * .08 * detail);
    float sunGlint = smoothstep(.94, .992, dot(reflect(-eye, waved), uSun));
    float absorption = 1.0 - exp(-depth * .62);
    vec3 body = mix(paint, mix(uWaterBlue, uWaterDeep, .34), absorption * .29);
    body = mix(body, uWaterReflection, reflection * (.19 + .34 * fresnel));
    body += uWaterReflection * (.14 * sunGlint + .07 * max(0.0, ripple) * fresnel * detail) * sun;
    #ifdef WATER_CHANNEL
      float threads = smoothstep(.80, .99, sin(p.x * 4.4 + warp.y * 3.5)) * smoothstep(.50, .84, broad);
      body = mix(body, uWaterReflection, threads * .28 * detail);
      float opacity = mix(.65 + .26 * absorption, .97, fresnel * .75);
    #else
      float caustic = waterCaustic(world.xz + slope * depth, uTime);
      body += uWaterReflection * caustic * (1.0 - smoothstep(.25, 1.65, depth)) * sun * .08;
      float opacity = mix(.53 + .45 * absorption, .97, fresnel * .82);
    #endif
    body *= mix(.79, 1.06, sun);

    float foam = 0.0;
    #ifdef WATER_SHORE
      float chop = surfaceNoise(p * .84);
      float feather = clamp(fwidth(bank), .034, .21);
      float lip = 1.0 - smoothstep(.08, .08 + feather, max(bank + (chop - .5) * .20, 0.0));
      float wash = bank - (.27 + chop * .31 + .09 * sin(phase));
      float washFoam = (1.0 - smoothstep(.024, .024 + feather, abs(wash))) * smoothstep(.43, .67, chop);
      foam = max(lip * (.57 + .36 * chop), washFoam * .66);
      body = mix(body, uWaterBlue, (1.0 - smoothstep(.06, 1.42, bank)) * .20);
    #endif
    for (int i = 0; i < ${waterRippleCount}; i++) {
      vec4 contact = uWaterRipples[i];
      float age = uTime - contact.z;
      if (contact.w <= 0.0 || age < 0.0 || age > 1.05) continue;
      float radius = length(world.xz - contact.xy);
      float front = .14 + age * mix(1.15, 3.5, contact.w);
      float ring = 1.0 - smoothstep(.026, .085 + .04 * age, abs(radius - front + ripple * .033));
      float trailing = 1.0 - smoothstep(.020, .068, abs(radius - front * .60));
      foam = max(foam, (ring + .40 * trailing) * (1.0 - age / 1.05) * mix(.41, .83, contact.w));
    }
    return vec4(mix(body, uWaterFoam, foam * mix(.80, 1.0, sun)), mix(opacity, 1.0, foam));
  }
`

export const waterPaint = {
  color: palette.waterCyan,
  blue: palette.waterBlue,
  reflection: palette.waterReflection,
  foam: palette.waterFoam,
  flow: [.78, .32] as const,
  channelFlow: [.07, 1.65] as const,
}

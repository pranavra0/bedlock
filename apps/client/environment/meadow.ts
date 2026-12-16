import {
  BufferGeometry, DodecahedronGeometry, DoubleSide, Euler, Float32BufferAttribute, InstancedBufferAttribute,
  InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Sphere, Vector3, type Object3D,
} from 'three'
import { heightfieldMesh } from '../../../packages/shared/physics/heightfield'
import type { StageHeightfield, StageSolid } from '../../../packages/shared/physics/stage'
import { groundGLSL, lightingGLSL, type EnvironmentMaterials } from './materials'
import { paintNoiseGLSL, surfaceNoiseSampler } from './noise'
import type { Quality } from './palette'

/**
 * Meadow dressing fixed in the world: grass clumps, flower patches and small stones, scattered
 * once over the painted Dunes ground. Fixed placement keeps the field stable at boost speed and
 * gives the eye things to streak past. Clumps crowd the turf's edge and the hollows and thin out
 * on open ground. Presentation only: no collision and no shadow bake, and nothing stands above a
 * pilot's knee.
 */

const tiers: Record<Quality, { spacing: number; reach: number }> = {
  high: { spacing: 1, reach: 95 },
  medium: { spacing: 1.3, reach: 75 },
  low: { spacing: 1.9, reach: 50 },
}

/** Clumps are grouped into square tiles this wide, so the renderer skips tiles out of view. */
const tile = 36
const tallest = .62

interface Ground {
  height(x: number, z: number): number
  normal(x: number, z: number): Vector3
  blocked(x: number, z: number): boolean
}

/** Bilinear terrain samples, using the smoothed normals the terrain is shaded with. */
function groundOf(field: StageHeightfield, solids: readonly StageSolid[]): Ground {
  const { vertices, faces } = heightfieldMesh(field)
  const mesh = new BufferGeometry().setIndex(faces)
    .setAttribute('position', new Float32BufferAttribute(vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
  mesh.computeVertexNormals()
  const normals = mesh.getAttribute('normal')
  const blocked = blockedNodes(field, vertices, solids)
  const { center, size, rows, cols } = field
  const node = (x: number, z: number) => {
    const u = Math.min(cols - 1e-3, Math.max(0, ((x - center.x) / size.x + .5) * cols))
    const v = Math.min(rows - 1e-3, Math.max(0, ((z - center.z) / size.z + .5) * rows))
    const col = Math.floor(u), row = Math.floor(v)
    return { fu: u - col, fv: v - row, corners: [row * (cols + 1) + col, row * (cols + 1) + col + 1,
      (row + 1) * (cols + 1) + col, (row + 1) * (cols + 1) + col + 1] }
  }
  const blend = (fu: number, fv: number, [a, b, c, d]: number[]) => (a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv
  return {
    height(x, z) {
      const { fu, fv, corners } = node(x, z)
      return blend(fu, fv, corners.map(i => vertices[i].y))
    },
    normal(x, z) {
      const { fu, fv, corners } = node(x, z)
      return new Vector3(blend(fu, fv, corners.map(i => normals.getX(i))), blend(fu, fv, corners.map(i => normals.getY(i))),
        blend(fu, fv, corners.map(i => normals.getZ(i)))).normalize()
    },
    blocked(x, z) {
      return node(x, z).corners.some(i => blocked[i])
    },
  }
}

/** Marks terrain nodes where a clump would stand inside a fixture. */
function blockedNodes(field: StageHeightfield, vertices: readonly { x: number; y: number; z: number }[],
  solids: readonly StageSolid[]) {
  const blocked = new Uint8Array(vertices.length)
  const { center, size, rows, cols } = field
  const cellX = size.x / cols, cellZ = size.z / rows
  const local = new Vector3()
  const probes = [.04, tallest * .5, tallest + .05]
  for (const solid of solids) {
    if ('heights' in solid || solid.tone === 'cliff') continue
    let inside: (x: number, y: number, z: number) => boolean
    let low: { x: number; z: number }, high: { x: number; z: number }
    if ('path' in solid) {
      const reach = solid.width / 2 + .6
      // Test just the grid cells around each segment. A winding path's
      // overall bounds can cover most of the island.
      solid.path.forEach((p, i) => {
        const q = solid.path[i + 1] ?? p
        const dx = q.x - p.x, dz = q.z - p.z
        const lengthSquared = Math.max(1e-6, dx * dx + dz * dz)
        mark(
          { x: Math.min(p.x, q.x) - reach, z: Math.min(p.z, q.z) - reach },
          { x: Math.max(p.x, q.x) + reach, z: Math.max(p.z, q.z) + reach },
          (x, y, z) => {
            const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / lengthSquared))
            const along = p.y + (q.y - p.y) * t
            return Math.hypot(x - p.x - dx * t, z - p.z - dz * t) < reach && y > along - solid.thickness - .2 && y < along + 1
          },
        )
      })
      continue
    } else if ('vertices' in solid) {
      const xs = solid.vertices.map(v => v.x), zs = solid.vertices.map(v => v.z)
      low = { x: Math.min(...xs) - .5, z: Math.min(...zs) - .5 }
      high = { x: Math.max(...xs) + .5, z: Math.max(...zs) + .5 }
      const count = solid.vertices.length
      const middle = solid.vertices.reduce<Vector3>((sum, v) => sum.add(new Vector3(v.x / count, v.y / count, v.z / count)), new Vector3())
      const planes: { normal: Vector3; offset: number }[] = []
      for (let f = 0; f < solid.faces.length; f += 3) {
        const [a, b, c] = [0, 1, 2].map(k => new Vector3().copy(solid.vertices[solid.faces[f + k]]))
        const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
        if (normal.dot(new Vector3().subVectors(middle, a)) > 0) normal.negate()
        planes.push({ normal, offset: normal.dot(a) })
      }
      inside = (x, y, z) => planes.every(({ normal, offset }) => normal.x * x + normal.y * y + normal.z * z - offset < .4)
    } else {
      const { center: middle, size: extent, rotation } = solid
      const inverse = new Quaternion(rotation?.x ?? 0, rotation?.y ?? 0, rotation?.z ?? 0, rotation?.w ?? 1).invert()
      const radius = Math.hypot(extent.x, extent.z) / 2 + .6
      low = { x: middle.x - radius, z: middle.z - radius }
      high = { x: middle.x + radius, z: middle.z + radius }
      inside = (x, y, z) => {
        local.set(x - middle.x, y - middle.y, z - middle.z).applyQuaternion(inverse)
        return Math.abs(local.x) < extent.x / 2 + .4 && Math.abs(local.y) < extent.y / 2 + .1 && Math.abs(local.z) < extent.z / 2 + .4
      }
    }
    mark(low, high, inside)
  }

  function mark(low: { x: number; z: number }, high: { x: number; z: number },
    inside: (x: number, y: number, z: number) => boolean) {
    const col0 = Math.max(0, Math.floor((low.x - center.x) / cellX + cols / 2))
    const col1 = Math.min(cols, Math.ceil((high.x - center.x) / cellX + cols / 2))
    const row0 = Math.max(0, Math.floor((low.z - center.z) / cellZ + rows / 2))
    const row1 = Math.min(rows, Math.ceil((high.z - center.z) / cellZ + rows / 2))
    for (let row = row0; row <= row1; row++) {
      for (let col = col0; col <= col1; col++) {
        const index = row * (cols + 1) + col
        if (blocked[index]) continue
        const { x, y, z } = vertices[index]
        if (probes.some(lift => inside(x, y + lift, z))) blocked[index] = 1
      }
    }
  }
  return blocked
}

/**
 * One clump: a fan of blades leaning out from the root, and two flower heads that only open on
 * flowering clumps. `along` runs from root (0) to tip (1); `head` marks flower vertices.
 */
function clumpGeometry() {
  const positions: number[] = [], along: number[] = [], head: number[] = [], index: number[] = []
  // Short inner blades stand up; longer outer ones arch over. A golden-angle spiral keeps them even.
  const blades = 10
  for (let i = 0; i < blades; i++) {
    const angle = i * 2.39996
    const ring = i / (blades - 1)
    const out = .05 + ring * .2
    const tall = 1 - ring * .45 + ((i * 7) % 5) * .04
    const dx = Math.cos(angle), dz = Math.sin(angle)
    const ax = -dz, az = dx
    const base = positions.length / 3
    const rows = [0, .45, .8]
    for (const t of rows) {
      const half = .06 * (1 - t * .8)
      const cx = dx * out * t * t, cz = dz * out * t * t
      for (const side of [-1, 1]) {
        positions.push(cx + ax * half * side + dx * .02, t * tall * (1 - out * t * .5), cz + az * half * side + dz * .02)
        along.push(t); head.push(0)
      }
    }
    positions.push(dx * out, tall, dz * out)
    along.push(1); head.push(0)
    index.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 5,
      base + 2, base + 5, base + 4, base + 4, base + 5, base + 6)
  }
  // Flower heads: small crossed diamonds above two of the blades.
  for (const [x, z, y] of [[.12, .05, .78], [-.1, -.08, .66]]) {
    const r = .07
    for (const [ux, uz] of [[1, 0], [0, 1]]) {
      const base = positions.length / 3
      positions.push(x, y - r, z, x + ux * r, y, z + uz * r, x, y + r, z, x - ux * r, y, z - uz * r)
      along.push(1, 1, 1, 1); head.push(1, 1, 1, 1)
      index.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
  }
  return new InstancedBufferGeometry().setIndex(index)
    .setAttribute('position', new Float32BufferAttribute(positions, 3))
    .setAttribute('along', new Float32BufferAttribute(along, 1))
    .setAttribute('head', new Float32BufferAttribute(head, 1))
}

const vertexShader = /* glsl */ `
  attribute float along, head;
  /** Root position and yaw; width, height, flowering, seed; ground normal. */
  attribute vec4 aRoot, aShape;
  attribute vec3 aGround;
  uniform sampler2D uSurfaceNoise;
  uniform float uReach, uTime;
  varying vec3 vWorld, vColor, vNormal;
  varying float vAlong, vGust, vHead;

  ${paintNoiseGLSL}
  float surfaceNoise(vec2 p) {
    return texture2D(uSurfaceNoise, (p + .5) / 32.0).r;
  }
  ${groundGLSL}

  void main() {
    vec2 root = aRoot.xz;
    float reach = length(root - cameraPosition.xz);
    float fade = 1.0 - smoothstep(uReach * .7, uReach, reach);
    float flowering = aShape.z;
    if (fade < .02 || head * (1.0 - flowering) > .5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float c = cos(aRoot.w), s = sin(aRoot.w);
    vec3 local = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z);
    local.xz *= aShape.x;
    local.y *= aShape.y;
    local *= mix(.35, 1.0, fade);
    vec2 wind = normalize(vec2(1.0, .45));
    float gust = smoothstep(.42, .78, surfaceNoise((root - wind * uTime * 5.5) * .05));
    float flutter = sin(uTime * 2.4 + aShape.w * 6.2832 + dot(root, wind) * .7) * .06;
    float bend = (.10 + .45 * gust + flutter) * along * along * aShape.y;
    vec3 world = aRoot.xyz + local;
    world.xz += wind * bend;
    world.y -= bend * bend * .5;
    vWorld = world;
    vAlong = along;
    vGust = gust;
    vHead = head;
    vNormal = aGround;
    vec3 turf = meadow(root, aRoot.y);
    float stroke = surfaceNoise(vec2(root.x * 1.3 + root.y * .55, root.y * .42 - root.x * .18));
    vColor = head > .5
      ? (aShape.w > .7 ? vec3(.98, .84, .38) : aShape.w > .45 ? vec3(.93, .62, .74) : vec3(.97, .96, .90))
      : turf * (1.0 + (stroke - .5) * .12) * mix(.94, 1.08, aShape.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  ${lightingGLSL}
  varying vec3 vWorld, vColor, vNormal;
  varying float vAlong, vGust, vHead;

  void main() {
    if (burnedAway(vWorld)) discard;
    vec3 toEye = cameraPosition - vWorld;
    float distanceToEye = length(toEye);
    vec3 eye = toEye / max(distanceToEye, .001);
    vec3 paint = vColor;
    if (vHead < .5) {
      // Roots sink into the turf, tips catch the light, and a passing gust shows the paler side.
      paint *= mix(.78, 1.12, smoothstep(.0, .9, vAlong));
      paint = mix(paint, paint * vec3(1.35, 1.3, .7), smoothstep(.6, 1.0, vAlong) * .25);
      paint *= 1.0 + vGust * .18 * vAlong;
    }
    vec3 lit = celGround(paint, vWorld, vNormal);
    float against = pow(max(0.0, dot(-eye, uSun)), 3.0);
    lit += uSunTint * paint * against * vAlong * .4;
    gl_FragColor = vec4(aerial(lit, vWorld, -eye, distanceToEye), 1.0);
    #include <colorspace_fragment>
  }
`

/** A small deterministic generator, so every client scatters the same meadow. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/** `allow` keeps clumps and stones off ground that isn't meadow, given the ground's height and upright there. */
export function addMeadow(root: Object3D, materials: EnvironmentMaterials, field: StageHeightfield,
  solids: readonly StageSolid[], tier: Quality, allow?: (x: number, z: number, y: number, up: number) => boolean) {
  const { spacing, reach } = tiers[tier]
  const ground = groundOf(field, solids)
  const noise = surfaceNoiseSampler(materials.atmosphere.uSurfaceNoise.value)
  // Must match grassMargin in groundGLSL.
  const margin = (x: number, z: number, up: number) =>
    up + (noise(x * .043, z * .043) - .5) * .10 + (noise(x * .37 + 7.3, z * .37 + 7.3) - .5) * .05 - .885
  const next = random(9241)
  const half = { x: field.size.x / 2 - 1.5, z: field.size.z / 2 - 1.5 }
  const tiles = new Map<string, number[]>()
  const stones: Matrix4[] = []
  const rotation = new Quaternion(), euler = new Euler()

  for (let gz = -half.z; gz < half.z; gz += spacing) {
    for (let gx = -half.x; gx < half.x; gx += spacing) {
      const x = field.center.x + gx + next() * spacing, z = field.center.z + gz + next() * spacing
      const roll = next(), seed = next()
      if (ground.blocked(x, z)) continue
      const normal = ground.normal(x, z)
      const y = ground.height(x, z)
      if (allow && !allow(x, z, y, normal.y)) continue
      const edge = margin(x, z, normal.y)
      if (edge < .004) {
        // Bare ground: a few stones, more on steep or low sand.
        const chance = .006 + .03 * Math.max(0, .82 - normal.y) * 4 + (y < -1.5 ? .01 : 0)
        if (roll < chance) {
          const size = .18 + seed * seed * .42
          euler.set(next() * 6.28, next() * 6.28, next() * 6.28)
          stones.push(new Matrix4().compose(new Vector3(x, y - size * .25, z), rotation.setFromEuler(euler),
            new Vector3(size * (1 + next() * .6), size * (.55 + next() * .3), size * (1 + next() * .5))))
        }
        continue
      }
      // Turf: crowd the sand line and the hollows, gather in drifting patches, thin out elsewhere.
      const lip = 1 - Math.min(1, edge / .07)
      const patch = Math.max(0, Math.min(1, (noise(x * .08 + 19, z * .08 + 19) - .45) / .3))
      const hollow = Math.max(0, Math.min(1, -y / 4))
      const chance = .07 + .6 * lip + .35 * patch + .15 * hollow
      if (roll > chance) continue
      const flowering = noise(x * .06 + 40, z * .06 + 40) > .64 && next() < .45 ? 1 : 0
      const key = `${Math.floor(x / tile)},${Math.floor(z / tile)}`
      const list = tiles.get(key) ?? []
      const scale = .7 + seed * .6
      list.push(x, y - .03, z, next() * 6.28, scale, Math.min(tallest / .98, (.45 + next() * .35) * (1 + lip * .3)) * scale,
        flowering, seed, normal.x, normal.y, normal.z)
      tiles.set(key, list)
    }
  }

  const patches: { mesh: Mesh; x: number; z: number }[] = []
  const blades = clumpGeometry()
  const material = new ShaderMaterial({
    toneMapped: false,
    side: DoubleSide,
    defines: { SHADOW_TAPS: tier === 'low' ? 1 : 2 },
    uniforms: { ...materials.lighting, uReach: { value: reach } },
    vertexShader, fragmentShader,
  })
  for (const [key, list] of tiles) {
    const count = list.length / 11
    const geometry = new InstancedBufferGeometry().copy(blades)
    geometry.instanceCount = count
    const rootData = new Float32Array(count * 4), shape = new Float32Array(count * 4), normal = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const o = i * 11
      rootData.set(list.slice(o, o + 4), i * 4)
      shape.set(list.slice(o + 4, o + 8), i * 4)
      normal.set(list.slice(o + 8, o + 11), i * 3)
    }
    geometry.setAttribute('aRoot', new InstancedBufferAttribute(rootData, 4))
    geometry.setAttribute('aShape', new InstancedBufferAttribute(shape, 4))
    geometry.setAttribute('aGround', new InstancedBufferAttribute(normal, 3))
    const [tx, tz] = key.split(',').map(Number)
    geometry.boundingSphere = new Sphere(new Vector3((tx + .5) * tile, list[1], (tz + .5) * tile), tile * .75 + 6)
    const clumps = new Mesh(geometry, material)
    clumps.name = 'Meadow'
    patches.push({ mesh: clumps, x: (tx + .5) * tile, z: (tz + .5) * tile })
    root.add(clumps)
  }
  blades.dispose()

  if (stones.length) {
    const rock = new DodecahedronGeometry(1, 0)
    const mesh = new InstancedMesh(rock, materials.get('stone'), stones.length)
    stones.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
    mesh.computeBoundingSphere()
    mesh.name = 'Dunes stones'
    root.add(mesh)
  }

  // The shader fades by horizontal distance. Skip whole tiles beyond that
  // radius before the GPU has to transform any of their blades.
  return (eye: Vector3) => {
    for (const patch of patches) {
      const dx = Math.max(0, Math.abs(eye.x - patch.x) - tile / 2)
      const dz = Math.max(0, Math.abs(eye.z - patch.z) - tile / 2)
      patch.mesh.visible = dx * dx + dz * dz <= reach * reach
    }
  }
}

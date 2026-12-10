import {
  BufferGeometry, Color, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, FrontSide, IcosahedronGeometry, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, ShaderMaterial, Shape, Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { palette, style } from './environment/palette'

const colors = {
  charcoal: { value: new Color(0x101016) },
  slate: { value: new Color(0x363340) },
  ash: { value: new Color(0x82746b) },
  rust: { value: new Color(0xe33113) },
  orange: { value: new Color(0xff8b18) },
  yellow: { value: new Color(0xffd850) },
  whiteHot: { value: new Color(0xfff3a9) },
  sky: { value: new Color(palette.skyHorizon) },
}

function lobe(detail: number, phase: number) {
  const geometry = new IcosahedronGeometry(1, detail)
  const points = geometry.attributes.position
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i), z = points.getZ(i)
    const shape = 1 + 0.12 * Math.sin(x * 5 + y * 3 + phase)
      + 0.12 * Math.cos(z * 5 - y * 4 + phase) + 0.065 * Math.sin((x - z) * 9 + y * 4)
    points.setXYZ(i, x * shape, y * shape, z * shape)
  }
  return geometry
}

export function cloudGeometry(detail: number, fire = false) {
  const shapes = [
    [0, 0, 0, 0.77, 0.70, 0.74],
    [-0.57, 0.16, 0.13, 0.53, 0.50, 0.49],
    [0.48, 0.25, -0.21, 0.47, 0.59, 0.47],
    [0.11, -0.30, 0.52, 0.43, 0.39, 0.50],
    [-0.21, 0.64, -0.39, 0.44, 0.42, 0.49],
  ]
  const lobes = shapes.slice(0, fire ? 3 : shapes.length).map(([x, y, z, sx, sy, sz], i) =>
    lobe(i === 0 ? detail : Math.min(detail, 1), i * 3.61 + Number(fire))
      .scale(sx, sy * (fire ? 1.35 : 1), sz).translate(x, y, z))
  const merged = mergeGeometries(lobes)
  for (const geometry of lobes) geometry.dispose()
  return merged
}

export function shardGeometry() {
  const shard = new IcosahedronGeometry(1, 0)
  const points = shard.attributes.position
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), y = points.getY(i), z = points.getZ(i)
    points.setXYZ(i, x + y * 0.36, y * (y > 0 ? 1.1 : 0.56), z * (0.78 + y * 0.32))
  }
  shard.computeVertexNormals()
  return shard
}

export function featherGeometry() {
  const vane = new Shape()
  vane.moveTo(-0.12, -0.92)
  vane.quadraticCurveTo(0.41, -.48, 0.35, -.04)
  vane.lineTo(.15, -.13)
  vane.lineTo(.34, .09)
  vane.quadraticCurveTo(.34, .62, -.16, 1)
  vane.quadraticCurveTo(-.66, .58, -.44, .04)
  vane.quadraticCurveTo(-.32, -.4, -.19, -.57)
  vane.lineTo(-.19, -.95)
  const geometry = new ExtrudeGeometry(vane, { depth: .05, bevelEnabled: false, curveSegments: 6 })
  const positions = geometry.getAttribute('position')
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i)
    positions.setZ(i, positions.getZ(i) + x * (.2 + y * .42) + y * y * .25)
  }
  geometry.computeVertexNormals()
  return geometry
}

export const pressureGeometry = () => new IcosahedronGeometry(1, 3)

export function waveGeometry(segments: number) {
  const geometry = new BufferGeometry()
  const positions: number[] = [], uv: number[] = [], indices: number[] = []
  const shape = [[0.84, 0], [0.91, 0.011], [0.974, 0.046], [1, 0.008], [1.018, 0]]
  for (let i = 0; i <= segments; i++) {
    const angle = i * 2 * Math.PI / segments
    const irregular = 1 + Math.sin(angle * 5 + 0.6) * 0.027 + Math.sin(angle * 11) * 0.012
    for (const [lane, [radius, height]] of shape.entries()) {
      positions.push(Math.cos(angle) * radius * irregular, height, Math.sin(angle) * radius * irregular)
      uv.push(i / segments, lane / (shape.length - 1))
      if (i && lane) {
        const corner = i * shape.length + lane
        indices.push(corner - shape.length - 1, corner - 1, corner, corner - shape.length - 1, corner, corner - shape.length)
      }
    }
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  return geometry
}

const fog = /* glsl */ `
  uniform vec3 sky;
  vec3 haze(vec3 paint, vec3 world) {
    float air = smoothstep(42., 205., distance(cameraPosition, world));
    return mix(paint, sky, air * .54);
  }
`
const fireColors = /* glsl */ `
  uniform vec3 rust, orange, yellow, whiteHot;
  vec3 fireBands(float intensity) {
    return mix(mix(rust, orange, smoothstep(.21, .26, intensity)),
      mix(yellow, whiteHot, smoothstep(.88, .93, intensity)), smoothstep(.53, .58, intensity));
  }
`

export function explosionMaterial(kind: 'smoke' | 'fire' | 'debris' | 'spark' | 'wave' | 'pressure' | 'feather') {
  const transparent = kind === 'wave' || kind === 'pressure'
  return new ShaderMaterial({
    name: 'Explosion ' + kind, defines: { [kind.toUpperCase()]: 1 },
    uniforms: { ...colors, key: { value: new Vector3(...style.sun.direction).normalize() } },
    toneMapped: false, transparent, depthWrite: !transparent, side: transparent ? DoubleSide : FrontSide,
    forceSinglePass: transparent,
    vertexShader: /* glsl */ `
      attribute vec4 effect, effectTint;
      varying vec4 vEffect, vTint;
      varying vec3 vWorld, vNormal, vShape;
      varying vec2 vUv;
      void main() {
        mat4 transform = modelMatrix * instanceMatrix;
        vWorld = (transform * vec4(position, 1.)).xyz;
        #ifndef WAVE
          mat3 basis = mat3(transform);
          vec3 lengths = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
          vNormal = basis * (normal / max(lengths, .00001));
        #endif
        vShape = position;
        vEffect = effect;
        vTint = effectTint;
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${fog}
      ${fireColors}
      uniform vec3 charcoal, slate, ash, key;
      varying vec4 vEffect, vTint;
      varying vec3 vWorld, vNormal, vShape;
      varying vec2 vUv;

      void main() {
        float coverage = vEffect.x;
        float heat = vEffect.y;
        float dust = vEffect.z;
        float seed = vEffect.w;
        vec3 paint;
        #if defined(PRESSURE)
          vec3 eye = normalize(cameraPosition - vWorld);
          float facing = abs(dot(normalize(vNormal), eye));
          float rim = pow(1. - facing, 4.5);
          float ripples = sin(vShape.y * 28. + vShape.x * 9. + heat * 15.) * .5 + .5;
          coverage *= rim * mix(.66, 1., ripples);
          paint = mix(vTint.rgb, whiteHot, rim * .93);
        #elif defined(WAVE)
          float angle = vUv.x * 6.2831853;
          float curl = sin(angle * 7. + seed) * .5 + sin(angle * 13. - seed) * .32;
          float crest = smoothstep(.17, .75, vUv.y) * (1. - smoothstep(.91, 1., vUv.y));
          float gaps = smoothstep(-.57, -.11, curl + coverage * .8);
          coverage *= crest * (.18 + .82 * gaps);
          paint = mix(mix(ash, orange, heat), whiteHot, step(.65, vUv.y) * (.38 + heat * .6));
        #else
          // Ordered dither lets volumes dissolve while retaining correct depth at overlapping lobes.
          vec2 pixel = floor(gl_FragCoord.xy);
          float dither = fract(52.9829189 * fract(dot(pixel, vec2(.06711056, .00583715))));
          if (coverage < dither) discard;
          vec3 normal = normalize(vNormal);
          float light = dot(normal, key);
          float edge = clamp(fwidth(light) * .42, .009, .047);
          float band = smoothstep(.22 - edge, .22 + edge, light);
          float cut = smoothstep(-.35 - edge, -.35 + edge, light);
          float folds = sin(vShape.x * 7. + vShape.z * 5. + seed) * .31
            + cos(vShape.y * 9. - vShape.z * 6. + seed * 1.4) * .25;
          #ifdef SMOKE
            paint = mix(charcoal, slate, band * .75 + cut * .25) * (.82 + fract(seed) * .32);
            paint = mix(paint, ash * (.32 + band * .35), dust);
            float fire = heat * (.59 - normal.y * .36 + folds) - .35;
            paint = mix(paint, fireBands(fire * 1.18 + .19),
              smoothstep(.22, .25, fire) * smoothstep(.08, .45, heat));
          #elif defined(FIRE)
            float flame = .39 + heat * .33 - vShape.y * .17 + folds * .42 + band * .15;
            paint = fireBands(flame);
            float hotCore = smoothstep(.66, .92, flame);
            paint = mix(paint, mix(vTint.rgb * .95, vec3(1., .97, .83), hotCore), vTint.a * (.48 + hotCore * .52));
          #elif defined(DEBRIS)
            paint = mix(charcoal, slate, .14 + band * .86);
            paint = mix(paint, ash * (.34 + band * .55), .17 + dust * .66);
            paint = mix(paint, fireBands(.2 + band * .62), heat * step(.19, folds));
          #elif defined(FEATHER)
            float quill = 1. - smoothstep(.013, .052, abs(vShape.x + .13 * vShape.y * vShape.y));
            float fibers = smoothstep(.25, .85, sin(vShape.y * 42. - abs(vShape.x) * 11.));
            paint = vTint.rgb * (.46 + .53 * band + .1 * fibers) + vec3(.32, .23, .17) * (quill + heat * .6);
          #else
            paint = fireBands(.27 + heat * .52 + band * .18);
          #endif
          coverage = 1.;
        #endif
        #if defined(SMOKE)
          vec3 blush = mix(vec3(.17, .095, .16), mix(vTint.rgb, vec3(.78, .47, .61), .48), band * .67 + cut * .2);
          paint = mix(paint, mix(blush, paint, heat * .56), vTint.a);
        #elif !defined(PRESSURE) && !defined(FEATHER) && !defined(FIRE)
          float value = max(paint.r, max(paint.g, paint.b));
          paint = mix(paint, mix(vTint.rgb * .09, vTint.rgb * 1.12 + vec3(.18), value), vTint.a);
        #endif
        gl_FragColor = vec4(haze(paint, vWorld), coverage);
        #include <colorspace_fragment>
      }
    `,
  })
}

export function trailBatch(segments: number, capacity: number) {
  const geometry = new InstancedBufferGeometry()
  const positions: number[] = [], indices: number[] = []
  for (let i = 0; i <= segments; i++) {
    positions.push(i / segments, -1, 0, i / segments, 1, 0)
    if (i) {
      const p = i * 2
      indices.push(p - 2, p - 1, p, p - 1, p + 1, p)
    }
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  const head = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  const velocity = head.clone(), curve = head.clone(), shape = head.clone()
  geometry.setAttribute('head', head)
  geometry.setAttribute('velocity', velocity)
  geometry.setAttribute('curve', curve)
  geometry.setAttribute('shape', shape)
  geometry.instanceCount = 0
  const material = new ShaderMaterial({
    name: 'Explosion trails', uniforms: colors, side: DoubleSide, transparent: true, depthWrite: false,
    forceSinglePass: true, toneMapped: false,
    vertexShader: /* glsl */ `
      attribute vec4 head, velocity, curve, shape;
      varying vec3 vWorld;
      varying vec2 vRibbon;
      varying float vHeat, vFade, vSeed;
      vec3 travel(float t) {
        return velocity.xyz * (t / (1. + t * .95)) + curve.xyz * t * t - vec3(0., curve.w * t * t, 0.);
      }
      void main() {
        float u = position.x;
        float span = min(head.w, shape.y);
        float t = head.w - (1. - u) * span;
        vec3 center = head.xyz + travel(t);
        vec3 tangent = normalize(travel(t + .01) - travel(t) + vec3(.00001));
        vec3 eye = normalize(cameraPosition - center);
        vec3 crosswise = cross(tangent, eye);
        vec3 widthAxis = length(crosswise) > .001 ? normalize(crosswise) : vec3(1., 0., 0.);
        float taper = pow(u, .68) * (1. - smoothstep(.85, 1.02, u) * .90);
        float twist = sin(8. * t + shape.z) * .38;
        vWorld = center + (widthAxis + eye * twist) * position.y * shape.x * taper;
        vRibbon = position.xy;
        vHeat = shape.w * (1. - t / velocity.w);
        vFade = smoothstep(.0, .045, span) * (1. - smoothstep(.61, 1., head.w / velocity.w));
        vSeed = shape.z;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${fog}
      ${fireColors}
      varying vec3 vWorld;
      varying vec2 vRibbon;
      varying float vHeat, vFade, vSeed;
      void main() {
        float side = abs(vRibbon.y);
        float lick = sin(vRibbon.x * 32. + vSeed) * .06;
        float heat = .18 + (1. - side) * (.53 + vHeat * .41) + lick;
        float alpha = vFade * smoothstep(0., .19, vRibbon.x) * (1. - smoothstep(.84 + lick, 1., side));
        gl_FragColor = vec4(haze(fireBands(heat), vWorld), alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  return { mesh, head, velocity, curve, shape }
}

import {
  Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector2,
} from 'three'
import { palette } from './palette'
import { holeGLSL, holeUniforms } from './materials'
import { fieldFogGLSL, fieldFogUniforms } from './field-fog'

export type InkPoint = readonly [number, number, number]
export type InkStroke = { from: InkPoint; to: InkPoint; weight: number }

export function makeEnvironmentInk(strokes: readonly InkStroke[]) {
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 2, 1, 3])
  geometry.setAttribute('position', new Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3))
  geometry.setAttribute('strokeStart', new InstancedBufferAttribute(new Float32Array(strokes.flatMap(({ from }) => from)), 3))
  geometry.setAttribute('strokeEnd', new InstancedBufferAttribute(new Float32Array(strokes.flatMap(({ to }) => to)), 3))
  geometry.setAttribute('weight', new InstancedBufferAttribute(new Float32Array(strokes.map(stroke => stroke.weight)), 1))
  geometry.instanceCount = strokes.length

  const viewport = new Vector2(1, 1)
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uViewport: { value: viewport }, uInk: { value: new Color(palette.ink) }, ...holeUniforms, ...fieldFogUniforms },
    vertexShader: /* glsl */ `
      attribute vec3 strokeStart, strokeEnd;
      attribute float weight;
      uniform vec2 uViewport;
      varying vec3 vStroke;
      varying vec3 vInkWorld;

      void main() {
        vInkWorld = mix(strokeStart, strokeEnd, position.x);
        vec3 start = (viewMatrix * vec4(strokeStart, 1.0)).xyz;
        vec3 end = (viewMatrix * vec4(strokeEnd, 1.0)).xyz;
        float nearZ = -projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0) * 1.01;
        if (min(start.z, end.z) >= nearZ) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        if (start.z > nearZ) start = mix(start, end, (nearZ - start.z) / (end.z - start.z));
        if (end.z > nearZ) end = mix(end, start, (nearZ - end.z) / (start.z - end.z));

        vec4 a = projectionMatrix * vec4(start, 1.0);
        vec4 b = projectionMatrix * vec4(end, 1.0);
        vec2 tangent = (b.xy / b.w - a.xy / a.w) * uViewport;
        vec2 across = vec2(-tangent.y, tangent.x) / max(length(tangent), .001);
        vec3 view = mix(start, end, position.x);
        vec4 clip = mix(a, b, position.x);
        float fade = 1.0 - smoothstep(30.0, 150.0, length(view));
        // Pen pressure: taper toward each end and drift along the stroke, seeded per stroke.
        float seed = fract(sin(dot(strokeStart, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float pressure = mix(.55, 1.0, pow(sin(position.x * 3.14159), .5)) * (.86 + .28 * sin(position.x * 9.0 + seed * 6.283));
        float width = mix(.38, .96, fade) * mix(.77, 1.0, weight) * pressure * 1.12;
        float extent = width + .8;
        clip.xy += across * position.y * extent * 2.0 / uViewport * clip.w;
        // Resolve depth ties along the source edge with a small view-space offset.
        float bias = min(.024, -view.z * .02);
        clip.z += projectionMatrix[3][2] * bias / (-view.z - bias);
        vStroke = vec3(position.y * extent, width, fade * weight);
        gl_Position = clip;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk;
      varying vec3 vStroke;
      varying vec3 vInkWorld;
      ${holeGLSL}
      ${fieldFogGLSL}
      void main() {
        if (burnedAway(vInkWorld)) discard;
        float aa = min(.75, fwidth(vStroke.x) * .58);
        float coverage = 1.0 - smoothstep(max(0.0, vStroke.y - aa), vStroke.y + aa, abs(vStroke.x));
        float visibility = 1.0 - fieldFogOpacity(distance(cameraPosition, vInkWorld));
        gl_FragColor = vec4(uInk, coverage * vStroke.z * visibility);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(geometry, material)
  mesh.name = 'Sluice structural ink'
  mesh.frustumCulled = false
  mesh.renderOrder = -10
  return { mesh, resize(width: number, height: number) { viewport.set(Math.max(1, width), Math.max(1, height)) } }
}

import {
  Camera, Data3DTexture, DepthTexture, HalfFloatType, LinearFilter, RGBAFormat, Scene, ShaderMaterial,
  UnsignedIntType, Vector2, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { emissionLayer, type EnvironmentMaterials } from './materials'
import { quality, style, type Quality } from './palette'

const fullscreen = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

function screenMaterial(fragmentShader: string, uniforms: ShaderMaterial['uniforms']) {
  return new ShaderMaterial({
    vertexShader: fullscreen, fragmentShader, uniforms,
    depthTest: false, depthWrite: false, toneMapped: false,
  })
}

const blurShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D source;
  uniform vec2 stride;
  void main() {
    vec3 color = texture2D(source, vUv).rgb * 0.352;
    color += (texture2D(source, vUv + stride * 1.35).rgb + texture2D(source, vUv - stride * 1.35).rgb) * 0.254;
    color += (texture2D(source, vUv + stride * 3.16).rgb + texture2D(source, vUv - stride * 3.16).rgb) * 0.070;
    gl_FragColor = vec4(color, 1.0);
  }
`

const lutSize = 32

function makeGrade() {
  const { contrast, saturation, shadows, highlights } = style.post.grade
  const data = new Uint8Array(lutSize ** 3 * 4)
  for (let b = 0; b < lutSize; b++) {
    for (let g = 0; g < lutSize; g++) {
      for (let r = 0; r < lutSize; r++) {
        const index = (r + (g + b * lutSize) * lutSize) * 4
        const rgb = [r, g, b].map(value => value / (lutSize - 1))
        const luma = rgb[0] * 0.213 + rgb[1] * 0.715 + rgb[2] * 0.072
        for (let channel = 0; channel < 3; channel++) {
          const color = (luma + (rgb[channel] - luma) * saturation - 0.5) * contrast + 0.5
          const tinted = color + shadows[channel] * (1 - luma) ** 2 + highlights[channel] * luma ** 2
          data[index + channel] = Math.round(Math.min(1, Math.max(0, tinted)) * 255)
        }
        data[index + 3] = 255
      }
    }
  }
  const texture = new Data3DTexture(data, lutSize, lutSize, lutSize)
  texture.format = RGBAFormat
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

const gradeShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D beauty, glow;
  uniform highp sampler3D grade;
  uniform float bloom, vignette, grain, frame;

  void main() {
    vec3 color = texture2D(beauty, vUv).rgb;
    if (bloom > 0.0) color += texture2D(glow, vUv).rgb * bloom;
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
    vec3 coords = clamp(gl_FragColor.rgb, 0.0, 1.0) * (1.0 - 1.0 / ${lutSize}.0) + 0.5 / ${lutSize}.0;
    color = texture(grade, coords).rgb;
    float edge = smoothstep(0.19, 0.72, length((vUv - 0.5) * vec2(1.0, 0.90)));
    float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy) + frame, vec2(0.06711056, 0.00583715))));
    gl_FragColor.rgb = color * (1.0 - edge * vignette) + (noise - 0.5) * grain;
  }
`

export function makePost(renderer: WebGLRenderer, materials: EnvironmentMaterials, tier: Quality) {
  const settings = quality[tier]
  if (!settings.bloom && !settings.finish) {
    return {
      resize(width: number, height: number) { renderer.setSize(width, height, false) },
      render(scene: Scene, camera: Camera, _now: number) {
        renderer.info.reset()
        renderer.render(scene, camera)
      },
    }
  }
  const depth = settings.bloom ? new DepthTexture(1, 1, UnsignedIntType) : null
  const beauty = new WebGLRenderTarget(1, 1, {
    type: renderer.extensions.has('EXT_color_buffer_float') ? HalfFloatType : undefined,
    depthTexture: depth,
    samples: settings.samples,
  })
  const mask = settings.bloom ? new WebGLRenderTarget(1, 1, { depthBuffer: false }) : null
  const horizontal = settings.bloom ? new WebGLRenderTarget(1, 1, { depthBuffer: false }) : null
  const vertical = settings.bloom ? new WebGLRenderTarget(1, 1, { depthBuffer: false }) : null
  const composite = screenMaterial(gradeShader, {
    beauty: { value: beauty.texture },
    glow: { value: vertical?.texture ?? beauty.texture },
    grade: { value: makeGrade() },
    bloom: { value: settings.bloom ? style.post.bloom : 0 },
    vignette: { value: settings.finish ? style.post.vignette : 0 },
    grain: { value: settings.finish ? style.post.grain : 0 },
    frame: { value: 0 },
  })
  const blur = screenMaterial(blurShader, { source: { value: null }, stride: { value: new Vector2() } })
  const quad = new FullScreenQuad()

  function filter(source: WebGLRenderTarget, dest: WebGLRenderTarget, dx: number, dy: number) {
    blur.uniforms.source.value = source.texture
    blur.uniforms.stride.value.set(dx, dy)
    quad.material = blur
    renderer.setRenderTarget(dest)
    quad.render(renderer)
  }

  return {
    resize(width: number, height: number) {
      renderer.setSize(width, height, false)
      const size = renderer.getDrawingBufferSize(new Vector2())
      beauty.setSize(size.x, size.y)
      mask?.setSize(size.x, size.y)
      horizontal?.setSize(Math.max(1, size.x >> 1), Math.max(1, size.y >> 1))
      vertical?.setSize(Math.max(1, size.x >> 1), Math.max(1, size.y >> 1))
      materials.setViewport(size.x, size.y)
    },
    render(scene: Scene, camera: Camera, now: number) {
      renderer.info.reset()
      renderer.setRenderTarget(beauty)
      renderer.render(scene, camera)

      if (depth && mask && horizontal && vertical) {
        // The beauty depth occludes emissives without drawing the level a second time.
        const layers = camera.layers.mask
        camera.layers.set(emissionLayer)
        materials.emissionPass(depth)
        renderer.setRenderTarget(mask)
        renderer.render(scene, camera)
        materials.emissionPass(null)
        camera.layers.mask = layers
        filter(mask, horizontal, style.post.blur / horizontal.width, 0)
        filter(horizontal, vertical, 0, style.post.blur / vertical.height)
      }

      composite.uniforms.frame.value = Math.floor(now / 84) % 61
      quad.material = composite
      renderer.setRenderTarget(null)
      quad.render(renderer)
    },
  }
}

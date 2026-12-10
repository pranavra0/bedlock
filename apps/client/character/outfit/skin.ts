import { CanvasTexture, Color, type MeshToonMaterialParameters, type Texture } from 'three'
import { CelMaterial } from '../../environment/materials'

/**
 * The base atlas uses alpha to label cloth. Filter the label into edge coverage
 * once per body so dyed edges can use texture filtering and mipmaps, just like
 * the skin shading. Red holds skin shading, green holds coverage, and blue
 * holds the falloff for a soft contact shadow at the cloth edge.
 */
function bodyPaintMap(source: Texture) {
  const image = source.image as CanvasImageSource & { width: number; height: number }
  const canvas = document.createElement('canvas')
  const width = canvas.width = image.width
  const height = canvas.height = image.height
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height)
  const data = pixels.data
  const count = data.length / 4
  const cloth = new Uint8Array(count)
  const luminance = new Float32Array(count)
  let skinSum = 0
  let skinCount = 0
  for (let pixel = 0; pixel < count; pixel++) {
    const at = pixel * 4
    luminance[pixel] = (0.299 * data[at] + 0.587 * data[at + 1] + 0.114 * data[at + 2]) / 255
    cloth[pixel] = Number(data[at + 3] < 192)
    if (!cloth[pixel]) {
      skinSum += luminance[pixel]
      skinCount++
    }
  }

  // A separable binomial filter reconstructs the boundary between atlas
  // texels, including diagonal swimsuit straps and the tops of the socks.
  const horizontal = new Uint8Array(count)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      horizontal[row + x] = 6 * cloth[row + x]
        + 4 * (cloth[row + Math.max(0, x - 1)] + cloth[row + Math.min(width - 1, x + 1)])
        + cloth[row + Math.max(0, x - 2)] + cloth[row + Math.min(width - 1, x + 2)]
    }
  }
  const skinMean = skinSum / Math.max(1, skinCount)
  for (let y = 0; y < height; y++) {
    const above = Math.max(0, y - 1) * width
    const below = Math.min(height - 1, y + 1) * width
    const farAbove = Math.max(0, y - 2) * width
    const farBelow = Math.min(height - 1, y + 2) * width
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const sampled = (6 * horizontal[pixel] + 4 * (horizontal[above + x] + horizontal[below + x])
        + horizontal[farAbove + x] + horizontal[farBelow + x]) / 256
      const weight = Math.min(1, Math.max(0, (sampled - 0.26) / 0.48))
      const shade = cloth[pixel] ? 1 : Math.min(1.27, Math.max(0.80, luminance[pixel] / skinMean))
      data[pixel * 4] = Math.round(128 * shade)
      data[pixel * 4 + 1] = Math.round(255 * weight)
      data[pixel * 4 + 2] = Math.round(255 * (1 - sampled))
      data[pixel * 4 + 3] = 255
    }
  }
  context.putImageData(pixels, 0, 0)
  const texture = new CanvasTexture(canvas)
  texture.flipY = source.flipY
  texture.wrapS = source.wrapS
  texture.wrapT = source.wrapT
  texture.anisotropy = Math.max(4, source.anisotropy)
  return texture
}

export class PilotSkinMaterial extends CelMaterial {
  private readonly skin = { value: new Color(0xffffff) }
  private readonly swimsuit = { value: new Color(0x343649) }

  constructor(parameters?: MeshToonMaterialParameters) {
    super(parameters, 'skin')
    if (parameters?.map) this.map = bodyPaintMap(parameters.map)
  }

  dye(skin: number, base: number) {
    this.skin.value.setHex(skin)
    this.swimsuit.value.setHex(base)
  }

  override onBeforeCompile(shader: Parameters<CelMaterial['onBeforeCompile']>[0]) {
    super.onBeforeCompile(shader)
    shader.uniforms.uSkin = this.skin
    shader.uniforms.uSwimsuit = this.swimsuit
    shader.fragmentShader = 'uniform vec3 uSkin, uSwimsuit;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', /* glsl */ `
      #include <color_fragment>
      vec3 skinPaint = diffuseColor.rgb * uSkin;
      vec3 clothPaint = diffuseColor.rgb * uSwimsuit;
      float clothCoverage = 0.0;
      #ifdef USE_MAP
        vec3 paint = texture2D(map, vMapUv).rgb;
        skinPaint *= mix(1.0, paint.x * 255.0 / 128.0, 0.58);
        clothPaint *= 1.0 - 0.38 * smoothstep(0.06, 0.40, paint.z);
        clothCoverage = paint.y;
      #endif
      diffuseColor.rgb = mix(skinPaint, clothPaint, clothCoverage);
    `)
      .replace('shadeActor(diffuseColor.rgb, worldNormal, -ray)', /* glsl */ `
        mix(shadeActor(skinPaint, worldNormal, -ray), shadeCloth(clothPaint, worldNormal, -ray), clothCoverage)
      `)
  }

  override customProgramCacheKey() { return 'pilot-skin' }

  override clone() {
    const copy = new PilotSkinMaterial().copy(this)
    copy.skin.value.copy(this.skin.value)
    copy.swimsuit.value.copy(this.swimsuit.value)
    return copy as this
  }
}

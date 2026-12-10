import { CanvasTexture, SRGBColorSpace, type Texture } from 'three'

/**
 * Repaints a base body's colour atlas for a skin tone and base-layer dye.
 * The atlas (scripts/characters/build-anime-pilots.py) marks its base layer,
 * the underwear and socks, in alpha (128; skin is 255). Each pixel is painted
 * its layer's colour and keeps a share of the atlas's painted form.
 */

const cache = new Map<string, CanvasTexture>()

/** sRGB channels of a swatch in 0–1, as a canvas paints them. */
export const srgb = (hex: number) => ({ r: (hex >> 16 & 255) / 255, g: (hex >> 8 & 255) / 255, b: (hex & 255) / 255 })

export function bodyTexture(source: Texture, skin: number, base: number) {
  const key = `${source.uuid}:${skin}:${base}`
  const cached = cache.get(key)
  if (cached) return cached
  const image = source.image as CanvasImageSource & { width: number; height: number }
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  const data = pixels.data
  const skinColor = srgb(skin)
  const baseColor = srgb(base)

  let skinSum = 0
  let skinCount = 0
  let baseSum = 0
  let baseCount = 0
  const luminance = new Float32Array(data.length / 4)
  const cloth = new Uint8Array(data.length / 4)
  for (let pixel = 0; pixel < luminance.length; pixel++) {
    const lum = (0.299 * data[pixel * 4] + 0.587 * data[pixel * 4 + 1] + 0.114 * data[pixel * 4 + 2]) / 255
    luminance[pixel] = lum
    cloth[pixel] = data[pixel * 4 + 3] < 192 ? 1 : 0
    if (cloth[pixel]) { baseSum += lum; baseCount++ } else { skinSum += lum; skinCount++ }
  }
  const skinMean = skinSum / Math.max(1, skinCount)
  const baseMean = baseSum / Math.max(1, baseCount)
  for (let pixel = 0; pixel < luminance.length; pixel++) {
    const layer = cloth[pixel]
    const paint = layer ? baseColor : skinColor
    const relative = luminance[pixel] / (layer ? baseMean : skinMean)
    const shading = layer ? 1 + (Math.min(Math.max(relative, 0.6), 1.5) - 1) * 0.35
      : 1 + (Math.min(Math.max(relative, 0.7), 1.2) - 1) * 0.6
    data[pixel * 4] = Math.min(255, paint.r * shading * 255)
    data[pixel * 4 + 1] = Math.min(255, paint.g * shading * 255)
    data[pixel * 4 + 2] = Math.min(255, paint.b * shading * 255)
    data[pixel * 4 + 3] = 255
  }
  context.putImageData(pixels, 0, 0)
  const texture = new CanvasTexture(canvas)
  texture.flipY = source.flipY
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = source.wrapS
  texture.wrapT = source.wrapT
  texture.anisotropy = source.anisotropy
  cache.set(key, texture)
  return texture
}

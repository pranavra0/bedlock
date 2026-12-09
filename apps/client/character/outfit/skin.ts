import { CanvasTexture, SRGBColorSpace, type Texture } from 'three'

/**
 * Repaints a base body's colour atlas for a skin tone and base-layer dye.
 * The source atlas is realistic; anime skin keeps only a whisper of its
 * painted shading, and the face square loses its painted features entirely
 * so the drawn face reads cleanly on top.
 */

const cache = new Map<string, CanvasTexture>()
/** Both Universal Base Characters bodies keep the face in this corner of the atlas. */
const faceSquare = 0.36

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
  const layer = new Uint8Array(data.length / 4)
  for (let pixel = 0; pixel < luminance.length; pixel++) {
    const r = data[pixel * 4] / 255
    const g = data[pixel * 4 + 1] / 255
    const b = data[pixel * 4 + 2] / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    const saturation = max > 0 ? (max - min) / max : 0
    luminance[pixel] = lum
    const x = (pixel % canvas.width) / canvas.width
    const y = Math.floor(pixel / canvas.width) / canvas.height
    const face = x < faceSquare && y < faceSquare
    // The base layer is the dark, unsaturated cloth; everything else is skin.
    const cloth = !face && lum < 0.3 && saturation < 0.38
    layer[pixel] = cloth ? 1 : face ? 2 : 0
    if (cloth) { baseSum += lum; baseCount++ } else if (!face) { skinSum += lum; skinCount++ }
  }
  const skinMean = skinSum / Math.max(1, skinCount)
  const baseMean = baseSum / Math.max(1, baseCount)
  for (let pixel = 0; pixel < luminance.length; pixel++) {
    const kind = layer[pixel]
    const paint = kind === 1 ? baseColor : skinColor
    const relative = luminance[pixel] / (kind === 1 ? baseMean : skinMean)
    // The face is flat paint; the body keeps a trace of its painted form, not its painted muscles.
    const shading = kind === 2 ? 1
      : kind === 1 ? 1 + (Math.min(Math.max(relative, 0.6), 1.5) - 1) * 0.35
        : 1 + (Math.min(Math.max(relative, 0.8), 1.15) - 1) * 0.15
    data[pixel * 4] = Math.min(255, paint.r * shading * 255)
    data[pixel * 4 + 1] = Math.min(255, paint.g * shading * 255)
    data[pixel * 4 + 2] = Math.min(255, paint.b * shading * 255)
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

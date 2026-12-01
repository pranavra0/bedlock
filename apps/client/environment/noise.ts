import { DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearMipmapNearestFilter, RedFormat, RepeatWrapping } from 'three'

// Bake the tileable surface grain once so large arena surfaces can use filtered noise lookups.
export function makeSurfaceNoise(lowDetail: boolean) {
  const cells = 32, subpixels = 4, size = cells * subpixels
  let seed = 57323
  const grid = Float32Array.from({ length: cells * cells }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  })
  const blend = (a: number, b: number, t: number) => a + (b - a) * t
  const sample = (x: number, y: number) => grid[(x % cells) + (y % cells) * cells]
  const data = Uint8Array.from({ length: size * size }, (_, i) => {
    const x = i % size / subpixels, y = Math.floor(i / size) / subpixels
    const a = Math.floor(x), b = Math.floor(y)
    const u = x - a, v = y - b
    const s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v)
    return Math.round(255 * blend(blend(sample(a, b), sample(a + 1, b), s),
      blend(sample(a, b + 1), sample(a + 1, b + 1), s), t))
  })
  const texture = new DataTexture(data, size, size, RedFormat)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = lowDetail ? LinearMipmapNearestFilter : LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

export const paintNoiseGLSL = /* glsl */ `
  float hash21(vec2 q) {
    vec3 p = fract(vec3(q.xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float paintNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x),
               mix(hash21(i + vec2(0, 1)), hash21(i + 1.0), f.x), f.y);
  }
`

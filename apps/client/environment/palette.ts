/** Linear lighting is derived from these sRGB paint and atmosphere swatches. */
export const palette = {
  shadow: 0x3e4264,
  ink: 0x27313f,
  concrete: 0xbcb6a0,
  steel: 0x748d90,
  roof: 0x879598,
  trim: 0xd7d4c3,
  pavement: 0xa29d90,
  asphalt: 0x74777d,
  roadConcrete: 0xa09e98,
  roadPaint: 0xdfded2,
  bank: 0xa6a483,
  facade: 0x97998a,
  hazard: 0x9b5b49,
  lane: 0xd4c4a4,
  rim: 0xddecf2,
  sun: 0xffd3a1,
  skyZenith: 0x334b88,
  skyHorizon: 0x9bacc9,
  skyWarm: 0xf5d6bd,
  skyBelow: 0x839cae,
  cloud: 0x667bb5,
  cloudLight: 0xffe7be,
} as const

const azimuth = -40
const elevation = 23
const az = azimuth * Math.PI / 180
const el = elevation * Math.PI / 180

export const style = {
  sun: { azimuth, elevation,
    direction: [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)] as const, threshold: 0.27 },
  shadow: { tint: 0.33, resolution: 2048, span: 154, bias: 0.0008 },
  rim: { threshold: 0.23, strength: 0.91 },
  fog: { density: 0.0072, baseHeight: -4, falloff: 0.048, near: 28, max: 0.94, sunWarmth: 0.47, actorDensity: 0.0022 },
} as const

export const quality = {
  low: { pixelRatio: 0.8 },
  medium: { pixelRatio: 1 },
  high: { pixelRatio: 1.5 },
} as const

export type Quality = keyof typeof quality

export function readQuality(search: string): Quality {
  const value = new URLSearchParams(search).get('quality')
  return value === 'low' || value === 'medium' ? value : 'high'
}

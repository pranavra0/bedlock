/** Linear lighting is derived from these sRGB paint and atmosphere swatches. */
export const palette = {
  shadow: 0x414d69,
  ink: 0x27313f,
  concrete: 0xbcb6a0,
  steel: 0x748d90,
  roof: 0x879598,
  trim: 0xd7d4c3,
  pavement: 0xa29d90,
  bank: 0xa6a483,
  facade: 0x97998a,
  hazard: 0x9b5b49,
  lane: 0xd4c4a4,
  rim: 0xddecf2,
  sun: 0xfff0d5,
  skyZenith: 0x5269b2,
  skyHorizon: 0xa3b5c8,
  skyWarm: 0xf0d9b6,
  skyBelow: 0x859fa7,
  cloud: 0x7888b6,
  cloudLight: 0xffe9c6,
} as const

export const style = {
  sun: { direction: [-0.73, 0.49, 0.47] as const, threshold: 0.25 },
  shadow: { tint: 0.32, resolution: 2048, span: 154, bias: 0.0008 },
  rim: { threshold: 0.25, strength: 0.83 },
  fog: { density: 0.0069, baseHeight: -3, falloff: 0.055, near: 52, max: 0.94, sunWarmth: 0.39, actorDensity: 0.0022 },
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

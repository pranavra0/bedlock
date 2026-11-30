/** Linear lighting is derived from these sRGB paint and atmosphere swatches. */
export const palette = {
  shadow: 0x647888,
  concrete: 0xb9b6a6,
  steel: 0x849496,
  roof: 0xa3a89d,
  trim: 0xd7d4c3,
  pavement: 0xa7a18f,
  facade: 0x9a9386,
  distance: 0x818e96,
  hazard: 0xa36e5d,
  lane: 0xd4c4a4,
  rim: 0xddecf2,
  sun: 0xfff0d5,
  skyZenith: 0x7899b5,
  skyHorizon: 0xa9bec9,
  skyWarm: 0xe5d5b9,
  skyBelow: 0x929faa,
  cloud: 0xb0bfc8,
  cloudLight: 0xe0e4de,
} as const

export const style = {
  sun: { direction: [-0.67, 0.48, -0.56] as const, threshold: 0.25 },
  shadow: { tint: 0.32, resolution: 2048, span: 116, bias: 0.0008 },
  rim: { threshold: 0.25, strength: 0.83 },
  fog: { density: 0.0082, baseHeight: 2, falloff: 0.035, near: 25, max: 0.94, sunWarmth: 0.39, actorDensity: 0.0022 },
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

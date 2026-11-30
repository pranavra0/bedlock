/** Yard finishes and outdoor lighting. */
export const palette = {
  shadow: 0x575c60,
  concrete: 0x969593,
  steel: 0x788184,
  roof: 0x949c9f,
  trim: 0xb9bebc,
  recess: 0x484e50,
  pavement: 0xb1ad9e,
  facade: 0x858985,
  distance: 0x899697,
  hazard: 0xb76250,
  lane: 0xc8caca,
  rim: 0xc7d0d1,
  sun: 0xfff9ee,
  skyZenith: 0x8daecc,
  skyHorizon: 0xc2ced5,
  skyWarm: 0xd0d5d7,
  skyBelow: 0xa2adb1,
  cloud: 0xcbd0d2,
  cloudLight: 0xe8edf0,
  signInk: 0xeef0ee,
} as const

export const style = {
  sun: { direction: [-0.63, 0.60, -0.49] as const, bands: [0.16, 0.59] as const },
  shadow: { tint: 0.24, resolution: 2048, span: 116, bias: 0.0008 },
  rim: { threshold: 0.32, inner: 0.15, strength: 0.04, width: 0.045 },
  fog: { density: 0.008, baseHeight: 1.5, falloff: 0.06, near: 15, max: 0.76, sunWarmth: 0.1, actorDensity: 0.003 },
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

/** Shared development finishes for both maps. */
export const palette = {
  shadow: 0x575c60,
  concrete: 0x969593,
  slate: 0x6c7375,
  steel: 0x788184,
  roof: 0x949c9f,
  trim: 0xb9bebc,
  recess: 0x484e50,
  pavement: 0xa0a09a,
  facade: 0x858985,
  distance: 0x879296,
  hazard: 0xb76250,
  lane: 0xc8caca,
  rim: 0xc7d0d1,
  sun: 0xfff9ee,
  skyZenith: 0x8fb1cb,
  skyHorizon: 0xc2ced5,
  skyWarm: 0xd0d5d7,
  skyBelow: 0xa2adb1,
  cloud: 0xcbd0d2,
  cloudLight: 0xe8edf0,
  amber: 0xd9b47a,
  lampCore: 0xe4e9e5,
  relic: 0xcd8be5,
  signInk: 0xeef0ee,
  factions: {
    red: 0xec5254, blue: 0x5b8dff, green: 0x8dd04e, yellow: 0xe8d447,
    purple: 0xc879e1, orange: 0xf39650, cyan: 0x51cabb, white: 0xf0f1ee,
  },
} as const

export const style = {
  sun: { direction: [-0.63, 0.60, -0.49] as const, bands: [0.16, 0.59] as const },
  shadow: { tint: 0.24, resolution: 2048, cityResolution: 4096, span: 116, bias: 0.0008 },
  rim: { threshold: 0.32, inner: 0.15, strength: 0.04, width: 0.045 },
  fog: { density: 0.008, baseHeight: 1.5, falloff: 0.06, near: 15, max: 0.76, sunWarmth: 0.1, actorDensity: 0.003 },
  emission: { fixture: 0.04, landmark: 0.24, distantWindow: 0.03 },
  post: {
    bloom: 0, blur: 1.5, vignette: 0, grain: 0,
    grade: { contrast: 1, saturation: 1, shadows: [0, 0, 0], highlights: [0, 0, 0] },
  },
} as const

export const quality = {
  low: { pixelRatio: 0.8, samples: 0, bloom: false, finish: false },
  medium: { pixelRatio: 1, samples: 0, bloom: false, finish: false },
  high: { pixelRatio: 1.5, samples: 2, bloom: false, finish: false },
} as const

export type Quality = keyof typeof quality

export function readQuality(search: string): Quality {
  const value = new URLSearchParams(search).get('quality')
  return value === 'low' || value === 'medium' ? value : 'high'
}

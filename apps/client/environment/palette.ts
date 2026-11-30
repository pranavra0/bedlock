/** The color script is shared by lighting, atmosphere, procedural paint and props. */
export const palette = {
  shadow: 0x20234e,
  concrete: 0x545b85,
  slate: 0x3d456b,
  steel: 0x3b456a,
  roof: 0x6a7399,
  trim: 0x919ac4,
  recess: 0x252945,
  pavement: 0x525977,
  facade: 0x444a70,
  distance: 0x63699b,
  hazard: 0xa75a62,
  lane: 0xc0a487,
  rim: 0xbfc7ff,
  sun: 0xffe9ce,
  skyZenith: 0x414c98,
  skyHorizon: 0x9da1d3,
  skyWarm: 0xe4baa6,
  skyBelow: 0x7579a7,
  cloud: 0x9b94b9,
  cloudLight: 0xffecd0,
  amber: 0xffb357,
  lampCore: 0xffe1ad,
  relic: 0xf6a7db,
  signInk: 0xe6dfdf,
  factions: {
    red: 0xff424a, blue: 0x4173ff, green: 0x86ef53, yellow: 0xffe24c,
    purple: 0xed52ed, orange: 0xff823f, cyan: 0x5effce, white: 0xf4f7ff,
  },
} as const

export const style = {
  sun: { direction: [-0.63, 0.60, -0.49] as const, bands: [0.20, 0.58] as const },
  shadow: { tint: 0.34, resolution: 2048, cityResolution: 4096, span: 116, bias: 0.0008 },
  rim: { threshold: 0.32, inner: 0.15, strength: 0.56, width: 0.075 },
  fog: { density: 0.0165, baseHeight: 1.5, falloff: 0.080, near: 8, max: 0.94, sunWarmth: 0.61, actorDensity: 0.005 },
  emission: { fixture: 0.85, landmark: 1.12, distantWindow: 0.35 },
  post: {
    bloom: 0.43, blur: 1.65, vignette: 0.17, grain: 0.012,
    grade: { contrast: 1.035, saturation: 0.99, shadows: [0.001, 0.003, 0.021], highlights: [0.023, 0.009, -0.011] },
  },
} as const

export const quality = {
  low: { pixelRatio: 1, samples: 0, bloom: false, finish: false },
  medium: { pixelRatio: 1.25, samples: 0, bloom: true, finish: false },
  high: { pixelRatio: 1.5, samples: 2, bloom: true, finish: true },
} as const

export type Quality = keyof typeof quality

export function readQuality(search: string): Quality {
  const value = new URLSearchParams(search).get('quality')
  return value === 'low' || value === 'medium' ? value : 'high'
}

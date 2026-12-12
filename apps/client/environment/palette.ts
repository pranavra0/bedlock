/** Linear lighting is derived from these sRGB paint and atmosphere swatches. */
export const palette = {
  shadow: 0x3e4264,
  ink: 0x27313f,
  concrete: 0xcbc4aa,
  steel: 0x5f8f98,
  roof: 0x7a98a2,
  trim: 0xd7d4c3,
  pavement: 0xa29d90,
  asphalt: 0x74777d,
  roadConcrete: 0xa09e98,
  roadPaint: 0xdfded2,
  bank: 0xa6a483,
  facade: 0x97998a,
  hazard: 0xc4583c,
  lane: 0xd4c4a4,
  terrainGrass: 0x8fa65a,
  terrainSand: 0xd8c08a,
  // Dunes ground: painted meadow greens, warm sand and layered island rock.
  grassDeep: 0x4f8a45,
  grassFresh: 0x8fbf4f,
  grassWarm: 0xbcc35c,
  grassTip: 0xe8e59a,
  sandDamp: 0xb59a6c,
  waterCyan: 0x1bc8f2,
  waterBlue: 0x257ed5,
  waterReflection: 0xa6e9ff,
  waterFoam: 0xf0fbff,
  waterDeep: 0x147daa,
  waterHaze: 0x278fb0,
  waterBedSand: 0xc9bc8d,
  waterBedStone: 0x8a8d78,
  rock: 0xb4a184,
  cliffWarm: 0xcfae80,
  cliffBand: 0x9a7556,
  cliffCool: 0x7f8aa0,
  /** Shadowed ground keeps its hue and turns toward sky blue, never grey. */
  groundShade: 0x5c78b8,
  /** Light falling into shadow: blue sky from above, warm ground bounce from below. Multipliers, not paints. */
  skyFill: 0xa4b4ff,
  bounceFill: 0xe0b0a0,
  rim: 0xddecf2,
  /** The cool back rim that cuts actors out of the shadow side. */
  skyRim: 0xb7e4ff,
  sun: 0xffd3a1,
  skyZenith: 0x1f63d8,
  skyHorizon: 0x8fc4ec,
  skyWarm: 0xffe2b8,
  skyBelow: 0x7fb4d8,
  cloud: 0x7f9fe0,
  cloudLight: 0xfff2d6,
  // Rocket ordnance: a white-hot core, warm exhaust and an illustrated smoke wake with cool shadows.
  rocketCore: 0xfffbea,
  rocketInk: 0x231d3d,
  rocketExhaust: 0xff9a3c,
  wakeLit: 0xfff4e4,
  wakeShade: 0x9aaac6,
  wakeDeep: 0x5f6d8e,
  /** A batted rocket's new wake and flash. */
  deflected: 0x86e6ff,
  gooseCream: 0xfff5da,
  gooseBlush: 0xffaac3,
  goosePink: 0xff4b8e,
  gooseGold: 0xffb548,
  gooseInk: 0x452449,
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
  fog: { density: 0.0034, baseHeight: -4, falloff: 0.048, near: 55, max: 0.58, sunWarmth: 0.47, actorDensity: 0.0009 },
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

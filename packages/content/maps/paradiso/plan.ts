import type { Vec3 } from '../../../shared/movement/math'

import { arch, centralSectionZ, colosseum, exchange, garden, islandRim, paradisoBounds, peak, plaza, skyIslands, spire, spireIslets } from './island'

// Routes through the playable ravine blockout. See docs/paradiso-ravine.md.
export type RegionId = 'sunburst' | 'peak' | 'highlands' | 'bloom' | 'ruins' | 'cloudport' | 'underground' | 'garden'

/** The four height bands. A site's layer follows from its height. */
export type Layer = 'deep' | 'surface' | 'elevated' | 'sky'
export const layerFloors: Readonly<Record<Layer, number>> = { deep: -Infinity, surface: -2.5, elevated: 20, sky: 65 }
export function layerOf(y: number): Layer {
  return y >= layerFloors.sky ? 'sky' : y >= layerFloors.elevated ? 'elevated' : y >= layerFloors.surface ? 'surface' : 'deep'
}

export interface PlanPoint { x: number; z: number }

export interface RegionPalette {
  /** Large planes: facades, ground, rock. Mid value, moderate chroma. */
  planes: readonly number[]
  /** Small graphic accents: signage, trim, flowers. Never emissive in a pickup hue. */
  accent: number
  /** The hue shadows turn toward. */
  shade: number
}

export interface Region {
  id: RegionId
  name: string
  /** Plan footprint. The underground and the Garden lie beneath and above the others. */
  outline: readonly PlanPoint[]
  islets?: readonly (readonly PlanPoint[])[]
  /** Height span the region's playable geometry occupies. */
  span: { low: number; high: number }
  palette: RegionPalette
}

export interface Landmark {
  id: string
  name: string
  region: RegionId
  /** Base of the structure. */
  position: Vec3
  /** Top of the silhouette. */
  top: number
  silhouette: string
}

export interface Site {
  id: string
  region: RegionId
  position: Vec3
  /** Past the rim, over the void: a pier or a window in the underside. */
  offshore?: boolean
}

export type LinkKind = 'stunt-rail' | 'subway-rail' | 'road' | 'ground' | 'air' | 'tunnel'
  | 'cannon' | 'updraft' | 'turbine' | 'slide' | 'dive'

export const oneWayKinds: ReadonlySet<LinkKind> = new Set(['cannon', 'updraft', 'turbine', 'slide', 'dive'])
export interface Link {
  kind: LinkKind
  name: string
  /** Site IDs in travel order. */
  path: readonly string[]
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
const circle = (x: number, z: number, r: number, count = 16): PlanPoint[] =>
  Array.from({ length: count }, (_, i) => ({ x: x + Math.cos(i / count * Math.PI * 2) * r, z: z + Math.sin(i / count * Math.PI * 2) * r }))

export const paradisoFootprint = paradisoBounds

export const islandOutline: readonly PlanPoint[] = islandRim

/** The island's underside, below which a pilot is lost. */
export const undersideLevel = -60

export const regions: readonly Region[] = [
  {
    id: 'sunburst', name: 'Sunburst City', outline: circle(0, 4, 82),
    span: { low: -5, high: spire.top },
    palette: { planes: [0xf2d6b3, 0xe58a6b, 0x5fa8b0, 0xf0e8dc], accent: 0xffc93c, shade: 0x5c6fb8 },
  },
  {
    id: 'peak', name: 'Launch Peak',
    outline: [{ x: -45, z: -80 }, { x: -52, z: -112 }, { x: -30, z: -160 }, { x: 10, z: -172 }, { x: 60, z: -160 }, { x: 95, z: -130 },
      { x: 80, z: -80 }, { x: 50, z: -76 }, { x: 20, z: -60 }, { x: 0, z: -60 }],
    span: { low: 4, high: 96 },
    palette: { planes: [0x8c7f78, 0xe9e4dc, 0xc8503c, 0x5d5a63], accent: 0xffb347, shade: 0x4a4f8c },
  },
  {
    id: 'highlands', name: 'The Highlands',
    outline: [{ x: -189, z: -49 }, { x: -158, z: -142 }, { x: -77, z: -178 }, { x: -50, z: -112 }, { x: -50, z: -60 },
      { x: -70, z: -36 }, { x: -189, z: -27 }],
    span: { low: 2, high: 40 },
    palette: { planes: [0x7fae5a, 0x9c9a8a, 0x5f8f4e, 0xd8d2b8], accent: 0xff9f6b, shade: 0x56709f },
  },
  {
    id: 'bloom', name: 'Bloom Valley',
    outline: [{ x: -189, z: -27 }, { x: -70, z: -36 }, { x: -66, z: 40 }, { x: -50, z: 80 }, { x: -30, z: 100 }, { x: -25, z: 194 },
      { x: -115, z: 173 }, { x: -168, z: 133 }, { x: -190, z: 52 }],
    span: { low: -18, high: 40 },
    palette: { planes: [0x8fbf4f, 0x4f8a45, 0xbcc35c, 0xe8e59a], accent: 0xe79ad6, shade: 0x5c78b8 },
  },
  {
    id: 'ruins', name: 'Sunset Ruins',
    outline: [{ x: -25, z: 194 }, { x: -30, z: 100 }, { x: -10, z: 80 }, { x: 30, z: 74 }, { x: 70, z: 48 }, { x: 110, z: 55 },
      { x: 178, z: 72 }, { x: 163, z: 114 }, { x: 143, z: 147 }, { x: 110, z: 176 }, { x: 50, z: 188 }],
    span: { low: -22, high: 50 },
    palette: { planes: [0xc8643c, 0xe48a6a, 0xd9a44a, 0xe8c99a], accent: 0x3cc7c0, shade: 0x6a5aa8 },
  },
  {
    id: 'cloudport', name: 'Cloudport',
    outline: [{ x: 70, z: 48 }, { x: 110, z: 55 }, { x: 150, z: 70 }, { x: 215, z: 40 }, { x: 215, z: -80 }, { x: 120, z: -125 },
      { x: 85, z: -110 }, { x: 70, z: -50 }, { x: 74, z: 0 }],
    span: { low: -10, high: 67 },
    palette: { planes: [0x8aa3b8, 0xe7eef2, 0x6d7f94, 0xc4ccd4], accent: 0xff8a3d, shade: 0x4a5a9c },
  },
  {
    id: 'underground', name: 'The Underground',
    outline: [{ x: -138, z: 68 }, { x: -136, z: -21 }, { x: -107, z: -71 }, { x: -47, z: -109 }, { x: 20, z: -108 },
      { x: 109, z: -73 }, { x: 166, z: -28 }, { x: 166, z: 12 }, { x: 84, z: 89 }, { x: 20, z: 103 }, { x: -65, z: 107 }],
    span: { low: -27, high: 19 },
    palette: { planes: [0x3b3f6b, 0x5a5f8f, 0x8a7a6a, 0x2e3152], accent: 0xffb85c, shade: 0x262a55 },
  },
  {
    id: 'garden', name: 'The Garden', outline: circle(garden.x, garden.z, 37, 12),
    islets: skyIslands.map(island => circle(island.x, island.z, Math.max(island.width, island.depth) / 2, 8)),
    span: { low: 23, high: garden.top + 4 },
    palette: { planes: [0xf4f1e8, 0x9fe0b8, 0xd8e4ec, 0x6fbf8f], accent: 0xf2c14e, shade: 0x6a86c8 },
  },
]

export const landmarks: readonly Landmark[] = [
  { id: 'spire', name: 'Meridian Spire', region: 'sunburst', position: v(spire.x, spire.base, spire.z), top: spire.top,
    silhouette: 'A striped mast with round pads stepping up round it to a deck, and islets on toward the Garden.' },
  { id: 'exchange', name: 'The Exchange', region: 'sunburst', position: v(exchange.x, exchange.lower, exchange.z), top: exchange.roof,
    silhouette: 'An open, through-running bridge level above a lower flight line and catch decks.' },
  { id: 'helix', name: 'The Helix', region: 'sunburst', position: v(36, 21, -48), top: 33,
    silhouette: 'A banked ramp winding from the north bridge onto the east roof.' },
  { id: 'peak', name: 'Launch Peak', region: 'peak', position: v(peak.x, 4, peak.z), top: 94,
    silhouette: 'Silo lift at the summit and a cut descending the south shoulder.' },
  { id: 'colosseum', name: 'The Colosseum', region: 'ruins', position: v(colosseum.x, colosseum.floor, colosseum.z), top: colosseum.rim + 10,
    silhouette: 'An open bowl with a broad graded west exit and a broken colonnade on the south rim.' },
  { id: 'control', name: 'Cloudport Control', region: 'cloudport', position: v(101, 6, -48), top: 31,
    silhouette: 'A mushroom tower over the barrel-roofed hangars and the helipads.' },
  { id: 'arch', name: 'Sunset Arch', region: 'ruins', position: v(arch.x, 1, arch.z), top: arch.crown + 1,
    silhouette: 'Arch framing the ravine mouth and a turbine toward the east rim.' },
  { id: 'sunset-spires', name: 'Sunset Spires', region: 'ruins', position: v(109, -7, 111), top: 43,
    silhouette: 'Banded sandstone needles on both shoulders of the gorge.' },
]

export const sites: readonly Site[] = [
  { id: 'peak-summit', region: 'peak', position: v(peak.x - 12, peak.summit, -103) },
  { id: 'peak-shoulder', region: 'peak', position: v(12, 33, -83) },
  { id: 'silo', region: 'peak', position: v(peak.x, 4, peak.z) },
  { id: 'peak-plume', region: 'peak', position: v(peak.x, 90, peak.z + 1) },
  { id: 'highlands', region: 'highlands', position: v(-99, 36, -91) },
  { id: 'flume-head', region: 'highlands', position: v(-100, 35, -66) },
  { id: 'bloom-flume', region: 'bloom', position: v(-103, 2, 94) },
  { id: 'bloom-crest', region: 'bloom', position: v(-81, 6, 43) },
  { id: 'bloom-low', region: 'bloom', position: v(-72, 6, 62) },
  { id: 'grotto-entry', region: 'bloom', position: v(-120, 4, 65) },
  { id: 'grotto', region: 'underground', position: v(-104, -18, 40) },
  { id: 'north-west', region: 'sunburst', position: v(-34, 23, -54) },
  { id: 'north-roofs', region: 'sunburst', position: v(-1, 30, -41) },
  { id: 'north-east', region: 'sunburst', position: v(38, 21, -54) },
  { id: 'spire-decks', region: 'sunburst', position: v(spire.x, spire.deck, spire.z + 6) },
  { id: 'spire-approach', region: 'sunburst', position: v(spireIslets[0].x, spireIslets[0].top, spireIslets[0].z) },
  { id: 'bloom-bank', region: 'sunburst', position: v(-47, 18, -19) },
  { id: 'exchange-west', region: 'sunburst', position: v(-53, 13, 15) },
  { id: 'exchange-roof', region: 'sunburst', position: v(exchange.x, exchange.roof, exchange.z) },
  { id: 'exchange-upper', region: 'sunburst', position: v(exchange.x, exchange.crossing, exchange.z) },
  { id: 'exchange-low', region: 'sunburst', position: v(-3, exchange.middle, 11) },
  { id: 'east-street', region: 'sunburst', position: v(38, 12, centralSectionZ) },
  { id: 'ravine-north', region: 'sunburst', position: v(3, 7, -45) },
  { id: 'ravine-floor', region: 'sunburst', position: v(11, -3, centralSectionZ) },
  { id: 'plaza', region: 'sunburst', position: plaza },
  { id: 'concourse', region: 'underground', position: v(2, -3, 31) },
  { id: 'sunset-avenue', region: 'sunburst', position: v(29, 13.8, 47) },
  { id: 'sunset-east', region: 'sunburst', position: v(70, 5.3, 41) },
  { id: 'arch-intake', region: 'ruins', position: v(55, 6, 75) },
  { id: 'bowl-east', region: 'ruins', position: v(69, 5, 90) },
  { id: 'bowl', region: 'ruins', position: v(colosseum.x, colosseum.floor, colosseum.z) },
  { id: 'bowl-west', region: 'ruins', position: v(11, 0, 95) },
  { id: 'station', region: 'cloudport', position: v(122, -10, -9) },
  { id: 'hangar-roof', region: 'cloudport', position: v(107, 17, 14) },
  { id: 'service-roof', region: 'cloudport', position: v(132, 20, -40) },
  { id: 'crane-decks', region: 'cloudport', position: v(166, 23, -42), offshore: true },
  { id: 'runway', region: 'cloudport', position: v(128, 6, -4) },
  { id: 'return-cannon', region: 'cloudport', position: v(189, 6, -6), offshore: true },
  { id: 'garden-approach', region: 'garden', position: v(spireIslets[1].x, spireIslets[1].top, spireIslets[1].z) },
  { id: 'garden', region: 'garden', position: v(garden.x, garden.top, garden.z) },
  { id: 'pumpworks', region: 'underground', position: v(-84, -24, -43) },
  { id: 'switchyard', region: 'underground', position: v(-19, -25, -82) },
  { id: 'machine-hall', region: 'underground', position: v(72, -22, -48) },
  { id: 'cistern', region: 'underground', position: v(-38, -27, 78) },
  { id: 'vault', region: 'underground', position: v(66, -23, 64) },
  { id: 'gorge-door', region: 'ruins', position: v(94, -17, 82) },
  { id: 'gorge-floor', region: 'ruins', position: v(108, -22, 114) },
  { id: 'south-rim', region: 'ruins', position: v(56, -2, 157) },
  { id: 'west-rim', region: 'highlands', position: v(-165, 20, -49) },
  { id: 'highlands-return', region: 'highlands', position: v(-112, 37, -86) },
  { id: 'gorge-overlook', region: 'ruins', position: v(114, 1, 63) },
  { id: 'south-overlook', region: 'ruins', position: v(79, -1, 148) },
  { id: 'pier-launch', region: 'cloudport', position: v(171, 6, -4), offshore: true },
  ...skyIslands.map(({ id, x, z, top }) => ({ id, region: 'garden' as const, position: v(x, top, z), offshore: true })),
]

export const links: readonly Link[] = [
  { kind: 'road', name: 'Highlands ridge', path: ['highlands', 'north-west'] },
  { kind: 'ground', name: 'Highlands crest', path: ['highlands', 'flume-head'] },
  { kind: 'slide', name: 'Flume', path: ['flume-head', 'bloom-flume'] },
  { kind: 'ground', name: 'Bloom ridges', path: ['bloom-flume', 'bloom-low', 'bloom-crest', 'grotto-entry'] },
  { kind: 'road', name: 'Bloom roof approach', path: ['bloom-crest', 'bloom-bank', 'exchange-roof'] },
  { kind: 'road', name: 'Bloom cut', path: ['bloom-low', 'concourse', 'ravine-floor'] },
  { kind: 'tunnel', name: 'Grotto mouth ramp', path: ['grotto-entry', 'grotto'] },
  { kind: 'tunnel', name: 'Deep Line clearance', path: ['grotto', 'concourse', 'ravine-floor', 'station'] },
  { kind: 'subway-rail', name: 'Deep Line', path: ['grotto', 'concourse', 'ravine-floor', 'station'] },
  { kind: 'road', name: 'North bridge', path: ['north-west', 'north-east'] },
  { kind: 'air', name: 'Northern roofs and water tower', path: ['north-west', 'north-roofs', 'north-east'] },
  { kind: 'road', name: 'Exchange through crossing', path: ['bloom-crest', 'exchange-west', 'exchange-upper', 'east-street'] },
  { kind: 'air', name: 'Exchange low opening', path: ['exchange-low', 'ravine-floor', 'east-street'] },
  { kind: 'road', name: 'Sunset Avenue', path: ['plaza', 'sunset-avenue', 'sunset-east', 'runway'] },
  { kind: 'ground', name: 'Under the city', path: ['peak-shoulder', 'ravine-north', 'ravine-floor', 'concourse', 'bowl'] },
  { kind: 'dive', name: 'Plaza openings', path: ['plaza', 'concourse'] },
  { kind: 'stunt-rail', name: 'Peak coaster', path: ['peak-summit', 'peak-shoulder', 'north-west'] },
  { kind: 'stunt-rail', name: 'Sunset bridge rail', path: ['sunset-avenue', 'sunset-east'] },
  { kind: 'updraft', name: 'Silo exhaust', path: ['silo', 'peak-plume', 'garden-approach'] },
  { kind: 'air', name: 'Spire steps', path: ['north-roofs', 'spire-decks', 'spire-approach', 'garden-approach', 'garden'] },
  { kind: 'turbine', name: 'Spire turbine', path: ['spire-decks', 'garden-approach'] },
  { kind: 'cannon', name: 'Garden cannon', path: ['plaza', 'garden'] },
  { kind: 'dive', name: 'Garden east dive', path: ['garden', 'plaza'] },
  { kind: 'dive', name: 'Garden west dive', path: ['garden', 'bloom-crest'] },
  { kind: 'ground', name: 'Upper bank to the mouth', path: ['sunset-east', 'arch-intake', 'bowl-east'] },
  { kind: 'turbine', name: 'Arch turbine', path: ['arch-intake', 'bowl-east'] },
  { kind: 'ground', name: 'Bowl exits', path: ['bowl-east', 'bowl', 'bowl-west', 'bloom-low'] },
  { kind: 'road', name: 'East bank to the runway', path: ['north-east', 'east-street', 'hangar-roof', 'runway', 'return-cannon'] },
  { kind: 'air', name: 'Cloudport service decks', path: ['runway', 'service-roof', 'crane-decks'] },
  { kind: 'tunnel', name: 'Station approach', path: ['station', 'runway'] },
  { kind: 'cannon', name: 'Cloudport return', path: ['return-cannon', 'sunset-avenue'] },
  { kind: 'tunnel', name: 'Northern works', path: ['grotto', 'pumpworks', 'switchyard', 'machine-hall', 'station'] },
  { kind: 'tunnel', name: 'Switchyard portal', path: ['switchyard', 'ravine-north'] },
  { kind: 'tunnel', name: 'Southern works', path: ['grotto', 'cistern', 'vault', 'concourse'] },
  { kind: 'tunnel', name: 'Gorge portal', path: ['vault', 'gorge-door'] },
  { kind: 'ground', name: 'Sunset gorge', path: ['gorge-door', 'gorge-floor'] },
  { kind: 'road', name: 'West rim', path: ['bloom-flume', 'west-rim', 'highlands'] },
  { kind: 'road', name: 'South rim', path: ['bloom-flume', 'south-rim', 'south-overlook'] },
  { kind: 'ground', name: 'Pier apron', path: ['runway', 'pier-launch'] },
  { kind: 'cannon', name: 'Windbreak launch', path: ['west-rim', 'windbreak'] },
  { kind: 'cannon', name: 'Windbreak return', path: ['windbreak', 'highlands-return'] },
  { kind: 'cannon', name: 'Beacon launch', path: ['pier-launch', 'beacon'] },
  { kind: 'cannon', name: 'Beacon return', path: ['beacon', 'gorge-overlook'] },
  { kind: 'cannon', name: 'Sunset Isle launch', path: ['south-rim', 'sunset-isle'] },
  { kind: 'cannon', name: 'Sunset Isle return', path: ['sunset-isle', 'south-overlook'] },
]

/** Each step a link offers: from one site to the next, plus the reverse when the kind runs both ways. */
export function planEdges(all: readonly Link[] = links) {
  const edges: { from: string; to: string; link: Link }[] = []
  for (const link of all) {
    for (let i = 0; i < link.path.length - 1; i++) {
      edges.push({ from: link.path[i], to: link.path[i + 1], link })
      if (!oneWayKinds.has(link.kind)) edges.push({ from: link.path[i + 1], to: link.path[i], link })
    }
  }
  return edges
}

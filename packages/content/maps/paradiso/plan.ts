import type { Vec3 } from '../../../shared/movement/math'

/**
 * Paradiso's world plan: where each region sits, what stands on the skyline and how the transport
 * network joins the layers. It is the source for docs/paradiso.md's diagram and the seed for the
 * blockout. Nothing in the simulation reads it yet.
 *
 * Plan coordinates: +x east, +z south, +y up, in world units. The main surface sits near y = 0.
 * Distances are hypotheses until the movement laboratory measures real traversal speeds.
 */

export type RegionId = 'sunburst' | 'velocity' | 'bloom' | 'cloudport' | 'underworld' | 'gardens' | 'canyon'

/** The four height bands. A site's layer follows from its height. */
export type Layer = 'deep' | 'surface' | 'elevated' | 'sky'
export const layerFloors: Readonly<Record<Layer, number>> = { deep: -Infinity, surface: -12, elevated: 25, sky: 100 }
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
  /** Plan footprint. Underworld and gardens lie beneath and above the others. */
  outline: readonly PlanPoint[]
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
  /** A deliberate dead end that holds a reward. Exempt from the no-dead-end rule. */
  secret?: boolean
}

/**
 * Every kind of connection. Rails and ground run both ways. Launches, cannons, updrafts, ring
 * chains, slides and dives are one-way: they spend gravity or give height. None of them costs jet
 * fuel, so the network alone joins every layer.
 */
export type LinkKind =
  | 'express-rail' | 'urban-rail' | 'subway-rail' | 'sky-rail' | 'stunt-rail'
  | 'ground' | 'tunnel'
  | 'launch' | 'cannon' | 'updraft' | 'ring-chain' | 'slide' | 'dive'

export const oneWayKinds: ReadonlySet<LinkKind> = new Set(['launch', 'cannon', 'updraft', 'ring-chain', 'slide', 'dive'])
export interface Link {
  kind: LinkKind
  name: string
  /** Site IDs in travel order. */
  path: readonly string[]
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })

export const paradisoFootprint = { x: 320, z: 320 }

/** The island's rim, clockwise from the northwest. */
export const islandOutline: readonly PlanPoint[] = [
  { x: -300, z: -240 }, { x: -130, z: -300 }, { x: 100, z: -305 }, { x: 280, z: -245 }, { x: 315, z: -60 },
  { x: 305, z: 110 }, { x: 312, z: 280 }, { x: 120, z: 312 }, { x: -100, z: 308 }, { x: -292, z: 272 },
  { x: -316, z: 60 }, { x: -320, z: -130 },
]

/** The island's underside, below which a pilot is lost. */
export const undersideLevel = -75

export const regions: readonly Region[] = [
  {
    id: 'sunburst', name: 'Sunburst City',
    outline: [
      { x: -130, z: -298 }, { x: 100, z: -303 }, { x: 150, z: -262 }, { x: 130, z: -110 }, { x: 110, z: 30 },
      { x: 180, z: 110 }, { x: 40, z: 100 }, { x: -20, z: 40 }, { x: -100, z: -20 }, { x: -110, z: -150 },
    ],
    span: { low: -5, high: 175 },
    palette: { planes: [0xf2d6b3, 0xe58a6b, 0x5fa8b0, 0xf0e8dc], accent: 0xffc93c, shade: 0x5c6fb8 },
  },
  {
    id: 'velocity', name: 'Velocity Park',
    outline: [
      { x: 150, z: -262 }, { x: 280, z: -245 }, { x: 315, z: -60 }, { x: 305, z: 105 }, { x: 180, z: 110 },
      { x: 110, z: 30 }, { x: 130, z: -110 },
    ],
    span: { low: -2, high: 100 },
    palette: { planes: [0xeef0f2, 0xd9483b, 0x3a62c9, 0xc9d2da], accent: 0xffd23f, shade: 0x4e5fae },
  },
  {
    id: 'bloom', name: 'Bloom Valley',
    outline: [
      { x: -316, z: -10 }, { x: -100, z: -20 }, { x: -20, z: 40 }, { x: 40, z: 100 }, { x: -10, z: 140 },
      { x: -20, z: 305 }, { x: -100, z: 307 }, { x: -292, z: 272 }, { x: -316, z: 60 },
    ],
    span: { low: -2, high: 50 },
    palette: { planes: [0x8fbf4f, 0x4f8a45, 0xbcc35c, 0xe8e59a], accent: 0xe79ad6, shade: 0x5c78b8 },
  },
  {
    id: 'cloudport', name: 'Cloudport',
    outline: [
      { x: -320, z: -130 }, { x: -300, z: -240 }, { x: -130, z: -298 }, { x: -110, z: -150 },
      { x: -100, z: -20 }, { x: -316, z: -10 },
    ],
    span: { low: -45, high: 115 },
    palette: { planes: [0x8aa3b8, 0xe7eef2, 0x6d7f94, 0xc4ccd4], accent: 0xff8a3d, shade: 0x4a5a9c },
  },
  {
    id: 'underworld', name: 'The Underworld',
    outline: [
      { x: -235, z: -215 }, { x: 100, z: -225 }, { x: 205, z: 0 }, { x: 205, z: 255 }, { x: -40, z: 305 },
      { x: -235, z: 200 },
    ],
    span: { low: -55, high: -8 },
    palette: { planes: [0x3b3f6b, 0x5a5f8f, 0x8a7a6a, 0x2e3152], accent: 0xffb85c, shade: 0x262a55 },
  },
  {
    id: 'gardens', name: 'Celestial Gardens',
    outline: [
      { x: -205, z: -135 }, { x: 60, z: -115 }, { x: 185, z: 20 }, { x: 175, z: 225 }, { x: -110, z: 175 },
      { x: -205, z: 40 },
    ],
    span: { low: 110, high: 200 },
    palette: { planes: [0xf4f1e8, 0x9fe0b8, 0xd8e4ec, 0x6fbf8f], accent: 0xf2c14e, shade: 0x6a86c8 },
  },
  {
    id: 'canyon', name: 'Grand Canyon',
    outline: [
      { x: 40, z: 100 }, { x: 180, z: 110 }, { x: 305, z: 105 }, { x: 312, z: 280 }, { x: 120, z: 312 },
      { x: -20, z: 305 }, { x: -10, z: 140 },
    ],
    span: { low: -45, high: 75 },
    palette: { planes: [0xc8643c, 0xe48a6a, 0xd9a44a, 0xe8c99a], accent: 0x3cc7c0, shade: 0x6a5aa8 },
  },
]

/** Navigation by skyline: each region has one silhouette visible from most of the island. */
export const landmarks: readonly Landmark[] = [
  { id: 'spire', name: 'Meridian Spire', region: 'sunburst', position: v(-10, 0, -70), top: 175,
    silhouette: 'A slender needle with three halo rings, the tallest thing on the island. Its core is the launch tower to the gardens.' },
  { id: 'halo', name: 'The Halo', region: 'velocity', position: v(220, 0, -40), top: 95,
    silhouette: 'A vertical rail loop 90 across, standing on edge; the Skyway leaves from its crown.' },
  { id: 'windmills', name: 'Windmill Hill', region: 'bloom', position: v(-200, 0, 170), top: 75,
    silhouette: 'Three oversized windmills with slow sails on a round hill.' },
  { id: 'control', name: 'Cloudport Control', region: 'cloudport', position: v(-250, 0, -200), top: 115,
    silhouette: 'A mushroom control tower between two gantry cranes; a moored airship floats beside it.' },
  { id: 'arch', name: 'Sunset Arch', region: 'canyon', position: v(150, -45, 210), top: 75,
    silhouette: 'A natural sandstone arch spanning the river, 120 from the canyon floor to its crown.' },
  { id: 'cascade', name: 'The Cascade', region: 'gardens', position: v(-80, 2, 100), top: 200,
    silhouette: 'A waterfall pouring from the highest garden island into Mirror Lake, a white column joining sky and valley.' },
  { id: 'well', name: 'The Well', region: 'underworld', position: v(60, -45, 20), top: 6,
    silhouette: 'A round shaft 40 across in the central plaza, lit from below, with a rising column of air and dust.' },
]

export const sites: readonly Site[] = [
  // Cloudport
  { id: 'cp-apron', region: 'cloudport', position: v(-210, 4, -150) },
  { id: 'cp-catapult', region: 'cloudport', position: v(-170, 30, -110) },
  { id: 'cp-ring', region: 'cloudport', position: v(-200, 38, -60) },
  { id: 'cp-hangar-deep', region: 'cloudport', position: v(-220, -25, -170) },
  { id: 'cp-underside', region: 'cloudport', position: v(-300, -55, -140) },
  // Sunburst City, with the central plaza
  { id: 'city-spire', region: 'sunburst', position: v(-10, 2, -70) },
  { id: 'city-spire-top', region: 'sunburst', position: v(-10, 170, -70) },
  { id: 'city-rooftops', region: 'sunburst', position: v(40, 55, -170) },
  { id: 'city-street', region: 'sunburst', position: v(60, 8, -110) },
  { id: 'city-ring', region: 'sunburst', position: v(-60, 38, -250) },
  { id: 'well-rim', region: 'sunburst', position: v(60, 2, 20) },
  // Velocity Park
  { id: 'park-halo-foot', region: 'velocity', position: v(220, 3, -40) },
  { id: 'park-halo-top', region: 'velocity', position: v(220, 92, -40) },
  { id: 'park-halfpipe', region: 'velocity', position: v(175, 2, -130) },
  { id: 'park-coaster', region: 'velocity', position: v(200, 32, 50) },
  { id: 'park-ring', region: 'velocity', position: v(270, 38, -170) },
  // Bloom Valley
  { id: 'valley-lake', region: 'bloom', position: v(-110, 2, 110) },
  { id: 'valley-outlet', region: 'bloom', position: v(-40, 1, 150) },
  { id: 'valley-windmills', region: 'bloom', position: v(-200, 45, 170) },
  { id: 'valley-meadow', region: 'bloom', position: v(-170, 6, 250) },
  { id: 'valley-ring', region: 'bloom', position: v(-250, 38, 40) },
  { id: 'valley-halt', region: 'bloom', position: v(-215, 38, 235) },
  // Grand Canyon: rim near the surface, floor at underworld depth
  { id: 'canyon-rim', region: 'canyon', position: v(60, 10, 130) },
  { id: 'canyon-falls', region: 'canyon', position: v(10, -10, 175) },
  { id: 'canyon-floor', region: 'canyon', position: v(150, -45, 210) },
  { id: 'canyon-arch', region: 'canyon', position: v(150, 72, 210) },
  { id: 'canyon-mesa', region: 'canyon', position: v(245, 40, 250) },
  { id: 'canyon-mine', region: 'canyon', position: v(90, -40, 255) },
  { id: 'canyon-ring', region: 'canyon', position: v(255, 38, 140) },
  { id: 'canyon-trestle', region: 'canyon', position: v(40, 38, 285) },
  // The Underworld
  { id: 'city-station', region: 'underworld', position: v(-10, -28, -90) },
  { id: 'deep-well', region: 'underworld', position: v(60, -45, 20) },
  { id: 'deep-cavern', region: 'underworld', position: v(-80, -40, 30) },
  { id: 'deep-junction', region: 'underworld', position: v(100, -35, 140) },
  { id: 'deep-underside', region: 'underworld', position: v(-40, -55, 285) },
  { id: 'deep-vault', region: 'underworld', position: v(-160, -48, -40), secret: true },
  // Celestial Gardens
  { id: 'garden-terrace', region: 'gardens', position: v(-10, 140, -20) },
  { id: 'garden-crown', region: 'gardens', position: v(-80, 195, 100) },
  { id: 'garden-east', region: 'gardens', position: v(140, 125, 40) },
  { id: 'garden-west', region: 'gardens', position: v(-170, 130, -80) },
  { id: 'garden-south', region: 'gardens', position: v(130, 135, 180) },
]

export const links: readonly Link[] = [
  // Express: one loop through every surface region at rooftop height.
  { kind: 'express-rail', name: 'Ring Line', path: ['cp-ring', 'city-ring', 'park-ring', 'canyon-ring', 'canyon-trestle', 'valley-halt', 'valley-ring', 'cp-ring'] },
  // Urban: rooftop rail from the freight yard across the city, dropping into the park's bowls.
  { kind: 'urban-rail', name: 'Crosstown', path: ['cp-catapult', 'city-rooftops', 'park-halfpipe'] },
  // Underground: the buried subway that joins Cloudport to the canyon's mine.
  { kind: 'subway-rail', name: 'Deep Line', path: ['cp-hangar-deep', 'city-station', 'deep-well', 'deep-junction', 'canyon-mine'] },
  { kind: 'subway-rail', name: 'Cavern Spur', path: ['deep-well', 'deep-cavern'] },
  // Sky: the Skyway climbs from the Halo's crown; garden lines join the islands.
  { kind: 'sky-rail', name: 'Skyway', path: ['park-halo-top', 'garden-east'] },
  { kind: 'sky-rail', name: 'Garden Line', path: ['garden-west', 'garden-terrace', 'garden-east', 'garden-south'] },
  { kind: 'sky-rail', name: 'Crown Stair', path: ['garden-terrace', 'garden-crown'] },
  { kind: 'sky-rail', name: 'Spire Bridge', path: ['city-spire-top', 'garden-terrace'] },
  // Stunt: the Halo itself, and the coaster's runout that hangs across the ravine.
  { kind: 'stunt-rail', name: 'The Halo', path: ['park-halo-foot', 'park-halo-top'] },
  { kind: 'stunt-rail', name: 'Coaster Runout', path: ['park-halo-foot', 'park-coaster', 'canyon-arch', 'canyon-mesa'] },
  // Ground: streets, meadow and plaza between regions. Ring stations have ramps down.
  { kind: 'ground', name: 'Boulevard', path: ['city-street', 'city-spire', 'well-rim', 'park-halo-foot'] },
  { kind: 'ground', name: 'Plaza Steps', path: ['well-rim', 'canyon-rim'] },
  { kind: 'ground', name: 'Meadow Path', path: ['well-rim', 'valley-outlet', 'valley-lake', 'valley-meadow'] },
  { kind: 'ground', name: 'Harbor Road', path: ['cp-apron', 'city-spire'] },
  { kind: 'ground', name: 'Valley Road', path: ['cp-apron', 'valley-ring', 'valley-windmills', 'valley-lake'] },
  { kind: 'ground', name: 'Halt ramps', path: ['valley-halt', 'valley-meadow'] },
  { kind: 'ground', name: 'Hill path', path: ['valley-meadow', 'valley-windmills'] },
  { kind: 'ground', name: 'Station ramps', path: ['cp-ring', 'cp-apron'] },
  { kind: 'ground', name: 'North stairs', path: ['city-ring', 'city-street'] },
  { kind: 'ground', name: 'Park ramps', path: ['park-ring', 'park-halfpipe', 'park-halo-foot'] },
  { kind: 'ground', name: 'Rim trail', path: ['canyon-ring', 'canyon-rim'] },
  { kind: 'ground', name: 'Catapult deck', path: ['cp-apron', 'cp-catapult'] },
  { kind: 'ground', name: 'Mesa trail', path: ['canyon-mesa', 'canyon-ring'] },
  { kind: 'ground', name: 'Falls ledge', path: ['canyon-falls', 'canyon-rim'] },
  { kind: 'ground', name: 'Riverbed', path: ['canyon-floor', 'canyon-mine'] },
  // Tunnels: surface openings into the deep layer.
  { kind: 'tunnel', name: 'Covered passage', path: ['city-street', 'city-station'] },
  { kind: 'tunnel', name: 'Maintenance ramp', path: ['cp-apron', 'cp-hangar-deep'] },
  { kind: 'tunnel', name: 'Sinkhole', path: ['valley-lake', 'deep-cavern'] },
  { kind: 'tunnel', name: 'Old workings', path: ['deep-junction', 'canyon-floor'] },
  { kind: 'tunnel', name: 'South window', path: ['deep-cavern', 'deep-underside'] },
  { kind: 'tunnel', name: 'Hangar window', path: ['cp-hangar-deep', 'cp-underside'] },
  { kind: 'tunnel', name: 'Sealed vault', path: ['deep-cavern', 'deep-vault'] },
  // Height for free.
  { kind: 'launch', name: 'Spire core', path: ['city-spire', 'city-spire-top'] },
  { kind: 'launch', name: 'Street pads', path: ['city-street', 'city-rooftops'] },
  { kind: 'launch', name: 'Rim pad', path: ['canyon-rim', 'canyon-mesa'] },
  { kind: 'launch', name: 'Halfpipe lip', path: ['park-halfpipe', 'park-halo-top'] },
  { kind: 'cannon', name: 'Freight catapult', path: ['cp-catapult', 'garden-west'] },
  { kind: 'updraft', name: 'The Well', path: ['deep-well', 'well-rim'] },
  { kind: 'updraft', name: 'Canyon thermal', path: ['canyon-floor', 'canyon-rim'] },
  { kind: 'updraft', name: 'Arch thermal', path: ['canyon-arch', 'garden-south'] },
  { kind: 'updraft', name: 'Rim gust', path: ['cp-underside', 'cp-apron'] },
  { kind: 'updraft', name: 'South gust', path: ['deep-underside', 'valley-meadow'] },
  { kind: 'ring-chain', name: 'Cascade Ladder', path: ['valley-lake', 'garden-crown'] },
  // Height spent for speed.
  { kind: 'ring-chain', name: 'Park dive', path: ['garden-east', 'park-coaster'] },
  { kind: 'ring-chain', name: 'Skyline dive', path: ['city-spire-top', 'city-street'] },
  { kind: 'ring-chain', name: 'Meadow run', path: ['valley-windmills', 'valley-outlet'] },
  { kind: 'ring-chain', name: 'Harbor dive', path: ['garden-west', 'cp-apron'] },
  { kind: 'dive', name: 'The Cascade', path: ['garden-crown', 'valley-lake'] },
  { kind: 'dive', name: 'Rooftop drop', path: ['garden-terrace', 'city-rooftops'] },
  { kind: 'dive', name: 'Canyon drop', path: ['garden-south', 'canyon-floor'] },
  { kind: 'dive', name: 'Trestle drop', path: ['canyon-trestle', 'canyon-floor'] },
  { kind: 'dive', name: 'Arch drop', path: ['canyon-arch', 'canyon-floor'] },
  { kind: 'slide', name: 'River run', path: ['valley-outlet', 'canyon-falls', 'canyon-floor'] },
  { kind: 'slide', name: 'Windmill slope', path: ['valley-windmills', 'valley-meadow'] },
  { kind: 'slide', name: 'Rooftop chutes', path: ['city-rooftops', 'city-street'] },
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

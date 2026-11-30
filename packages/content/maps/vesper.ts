import { plus, scale, vec, type Vec3 } from '../../shared/movement/math'
import type { StageBox } from '../../shared/physics/stage'

const names = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Cyan', 'White'] as const
const markers = ['◆', '▲', '■', '✚', '✦', '▼', '⬢', '●'] as const
export const districtNames = ['Foundry', 'Switchyard', 'Greenhouse', 'Dynamo', 'Spindle', 'Furnace', 'Condenser', 'Observatory'] as const

export function districtPoint(seat: number, x: number, y: number, z: number) {
  const yaw = seat * Math.PI / 4
  return vec(x * Math.cos(yaw) + z * Math.sin(yaw), y, z * Math.cos(yaw) - x * Math.sin(yaw))
}

export const vesperSeats = names.map((name, seat) => ({
  name, marker: markers[seat], district: districtNames[seat],
  yaw: seat * Math.PI / 4, spawn: districtPoint(seat, 0, 0.018, 61),
  patron: districtPoint(seat, 0, 0, 68), shop: districtPoint(seat, -5, 0, 64),
  heal: districtPoint(seat, 5, 0, 64), soul: districtPoint(seat, 0, 0, 64),
}))

export type Resource = 'souls' | 'essence' | 'relics'
export interface Generator {
  id: string
  position: Vec3
  currency: Resource
  amount: number
  interval: number
}
export const vesperGenerators: Generator[] = vesperSeats.flatMap((_, seat) => [
  { id: 'soul-' + seat, position: districtPoint(seat, 0, 0, 35), currency: 'souls', amount: 20, interval: 12 },
  { id: 'essence-' + seat, position: districtPoint(seat, 10, 4.6, 36), currency: 'essence', amount: 1, interval: 32 },
])
export const relicSites = vesperSeats.map((_, seat) => districtPoint(seat, 0, seat % 2 ? 0 : 4.6, 10))
export const neutralShops = vesperSeats.map((_, seat) => districtPoint(seat, -7, -4, 35))

export const vesperBoxes: StageBox[] = []
function box(seat: number, x: number, y: number, z: number, width: number, height: number, depth: number,
  tone: StageBox['tone'], pitch = 0, bearing = 0) {
  const yaw = seat * Math.PI / 4 + bearing
  const s = Math.sin(pitch / 2)
  const c = Math.cos(pitch / 2)
  vesperBoxes.push({ center: districtPoint(seat, x, y, z), size: vec(width, height, depth), tone,
    rotation: { x: s * Math.cos(yaw / 2), y: c * Math.sin(yaw / 2), z: -s * Math.sin(yaw / 2), w: c * Math.cos(yaw / 2) } })
}

function ramp(seat: number, x: number, z0: number, z1: number, y0: number, y1: number, width: number) {
  const pitch = Math.atan2(y0 - y1, z1 - z0)
  const depth = Math.hypot(y1 - y0, z1 - z0)
  box(seat, x, (y0 + y1) / 2 - 0.2 * Math.cos(pitch), (z0 + z1) / 2 - 0.2 * Math.sin(pitch),
    width, 0.4, depth + 0.15, 'ramp', pitch)
}

function chord(seat: number, radius: number, y: number, width: number, tone: StageBox['tone']) {
  const other = districtPoint(1, 0, 0, radius)
  const middle = scale(plus(vec(0, 0, radius), other), 0.5)
  const reach = Math.hypot(other.x, other.z - radius)
  box(seat, middle.x, y, middle.z, reach + 0.8, 0.7, width, tone, 0, Math.PI / 8)
}

export interface BoostPad { position: Vec3; velocity: Vec3 }
export interface GrindRail { from: Vec3; to: Vec3 }
export const vesperTraversal = {
  pads: [] as BoostPad[],
  rails: [] as GrindRail[],
}

for (const [seat] of vesperSeats.entries()) {
  // Street: open concourse, cross streets, station yard and two flanking walks.
  chord(seat, 64, -0.35, 6.5, 'floor')
  chord(seat, 35, -0.35, 6.5, 'steel')
  box(seat, 0, -0.35, 36, 10.5, 0.7, 46, 'floor')
  box(seat, 0, -0.4, 64.5, 23, 0.8, 22, 'floor')
  box(seat, 0, 0.36, 74.6, 23, 0.72, 0.55, 'ledge')
  box(seat, 0, 0.135, 68, 2.4, 0.27, 2.4, 'steel')
  box(seat, -5, 0.55, 64.93, 2.1, 1.1, 0.28, 'steel')
  box(seat, 5, 0.55, 64.93, 2.1, 1.1, 0.28, 'steel')
  // Patron court. Streets enter between wings, or via flank stairs and the roof bridge.
  for (const side of [-1, 1]) {
    box(seat, side * 6.6, 2.3, 56.5, 5.1, 4.6, 7, 'facade')
    box(seat, side * 1.68, 0.775, 68, 0.55, 1.55, 1.62, 'steel', 0, side * 0.17)
    box(seat, side * 7.2, 0.65, 68.3, 3.3, 1.3, 1.25, 'steel')
    box(seat, side * 9, 2.6, 72.4, 3.4, 5.2, 3.8, 'facade')
    box(seat, side * 4.85, 1.1, 49, 1.3, 2.2, 2.9, 'steel')
    box(seat, side * 3.4, 0.65, 42, 1.6, 1.3, 2.8, 'steel')
    box(seat, side * 4.1, 0.55, 23, 1.15, 1.1, 2.5, 'steel')
  }
  box(seat, 0, 4.28, 56.5, 9, 0.64, 3.65, 'steel')
  ramp(seat, -6.6, 60, 69, 4.6, 0, 4.2)
  ramp(seat, 6.6, 60, 69, 4.6, 0, 4.2)

  // Roofline: filter house, sloped intake and a rail over the broken tram deck.
  box(seat, 10, 0.25, 36, 9.5, 8.7, 7.2, 'facade')
  box(seat, 12.8, 4.9, 38.2, 2.2, 0.6, 1.25, 'steel')
  box(seat, 6.6, 4.28, 49.25, 3.8, 0.64, 8.4, 'steel')
  box(seat, 8.65, 4.28, 43.8, 5.6, 0.64, 3.3, 'steel')
  box(seat, 8.25, -0.375, 20.7, 8.35, 0.7, 7.8, 'steel')
  ramp(seat, 10, 22, 32.4, 0, 4.6, 3.9)
  box(seat, 8.4, 1.55, 20.5, 0.58, 3.1, 5.5, 'wall')
  box(seat, 11.8, 1.55, 21.75, 0.58, 3.1, 4.9, 'wall')
  vesperTraversal.rails.push({ from: districtPoint(seat, 8.3, 4.63, 38.7), to: districtPoint(seat, 8.3, 4.63, 45.1) })

  // Below the concourse: a continuous service floor, transfer tunnel and ramp exits.
  box(seat, 0, -4.45, 20.5, 33.5, 0.9, 43, 'floor')
  chord(seat, 40, -4.35, 9, 'floor')
  box(seat, -10.5, -4.35, 43.5, 8, 0.7, 17, 'steel')
  ramp(seat, -11.6, 51.5, 56, -4, 0, 4.75)
  box(seat, -7, -3.45, 35.93, 2.1, 1.1, 0.28, 'steel')
  box(seat, -10.5, -2.35, 36, 0.65, 3.3, 10.2, 'wall')
  box(seat, -7.9, -0.35, 36, 4.8, 0.7, 7.8, 'steel')
  box(seat, -3.6, -2.55, 30, 1.2, 2.9, 4.5, 'wall')
  box(seat, -6.8, -2.55, 23, 1.2, 2.9, 5, 'wall')
  ramp(seat, -7.6, 20, 11.5, -4, 0, 3.8)
  vesperTraversal.pads.push({ position: districtPoint(seat, -6.8, -4, 30.1),
    velocity: districtPoint(seat, 6, 21, -3) })

  // The exchange has stair-free entry on each concourse and an upper annulus.
  box(seat, 0, -0.37, 5, 11, 0.74, 19.2, 'floor')
  box(seat, 0, 4.28, 9.9, 6.6, 0.64, 5.45, 'steel')
  chord(seat, 10, 4.25, 3.05, 'steel')
  box(seat, 2.2, 2.6, 6.4, 1.25, 5.2, 1.26, 'wall')
  ramp(seat, -4, 13.7, 6, 0, 4.6, 2.65)
  box(seat, 5.5, 0.64, 12.4, 2, 1.28, 0.67, 'steel')
  vesperTraversal.pads.push({ position: districtPoint(seat, 0, 0, 13.7),
    velocity: districtPoint(seat, 0, 16, -5.4) })
}

// Two crossed cores give every approach the same cover and roof overhang.
for (const bearing of [0, 1]) {
  box(bearing, 0, 2.75, 0, 4.1, 5.5, 4.1, 'wall')
  box(bearing, 0, 5.95, 0, 6.4, 0.9, 6.4, 'steel')
}

export const patronHitbox = { center: vec(0, 3.45, 0), half: vec(1.18, 3.16, 1.18) }

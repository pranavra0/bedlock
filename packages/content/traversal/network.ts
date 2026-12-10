import { vec, type Vec3 } from '../../shared/movement/math'

/**
 * Environmental movement infrastructure: grind rails, boost pads, launch pads, boost rings, cannons and air
 * streams (updrafts and wind tunnels). A map carries one `TraversalNetwork` as plain data, read by the motor on the
 * server, in prediction and by bots. Everything here is built with + - * / and square roots, so every engine
 * computes the same rail samples.
 */

/** Rail classes from docs/paradiso.md: express lines, urban shortcuts, sky rails, stunt rails and the subway. */
export type RailKind = 'express' | 'urban' | 'sky' | 'stunt' | 'subway'

export interface RailTuning {
  /** The rail pulls a slower rider up to this speed at `drive` per second. */
  cruise: number
  drive: number
  /** Faster than cruise, the rider bleeds `drag` per second back toward it. */
  drag: number
  /** Hard ceiling on the rail. */
  top: number
  /** Share of gravity along the rail that a slope adds or takes. */
  slope: number
  /** Jets held on the rail push `boost` per second toward `top`, at the jets' fuel rate. */
  boost: number
  /** S (against the travel) brakes this much per second, and reverses at a standstill. */
  brake: number
  /** The least speed a catch starts at. */
  entry: number
}

export const railTuning: Readonly<Record<RailKind, RailTuning>> = {
  express: { cruise: 40, drive: 16, drag: 3, top: 64, slope: 0.85, boost: 14, brake: 26, entry: 18 },
  urban: { cruise: 28, drive: 14, drag: 4, top: 52, slope: 0.95, boost: 16, brake: 30, entry: 12 },
  sky: { cruise: 34, drive: 18, drag: 3, top: 58, slope: 0.8, boost: 14, brake: 26, entry: 16 },
  stunt: { cruise: 30, drive: 10, drag: 2, top: 74, slope: 1.15, boost: 12, brake: 24, entry: 14 },
  subway: { cruise: 36, drive: 16, drag: 3, top: 60, slope: 0.85, boost: 14, brake: 26, entry: 16 },
}

export const traversalRules = {
  rail: {
    /** Feet within this of the rail, at or above it and not climbing away, catch it. */
    catchRadius: 1.3,
    /** Feet ride this far above the rail's centerline. */
    footLift: 0.24,
    /** After leaving a rail, the same rail can't catch for this long. */
    recatch: 0.35,
    /** A hop off the rail: jump height, and sideways speed from WASD across the rail. */
    hopHeight: 2.2,
    hopSide: 7,
    /** A velocity change this large between ticks (a hit, a field) knocks the rider off. */
    knock: 1.5,
    /** Vertical speed away from the rail's own slope that still catches. */
    climb: 2.5,
  },
  /**
   * Infrastructure can push a pilot past its jets' top speed. The excess is allowed to persist, falling by `decay`
   * per second, so a rail exit or a cannon shot isn't clamped back on the next tick.
   */
  overspeed: { decay: 7 },
  /** Feet inside a pad's radius and within this band of its plate trigger it. */
  padBand: { below: 0.6, above: 1.8 },
}

/** A rail as authored: dense polyline samples from `railPath`. */
export interface Rail {
  id: string
  kind: RailKind
  path: readonly Vec3[]
  loop?: boolean
}

/** A rail ready for the motor: cumulative distance at each sample and a bounding box. */
export interface RailLine extends Rail {
  lengths: readonly number[]
  total: number
  min: Vec3
  max: Vec3
}

/** Directional acceleration along `direction` when ridden over: the speed along it becomes at least `speed`. */
export interface BoostPad { kind: 'boost'; id: string; position: Vec3; direction: Vec3; radius: number; speed: number; kick: number }
/** Sets the velocity to `velocity` when touched. Tilt it to throw diagonally. */
export interface LaunchPad { kind: 'launch'; id: string; position: Vec3; radius: number; velocity: Vec3 }
/** A hoop that, flown through along `axis`, raises the speed along it to `speed` and pulls the rest toward the line. */
export interface BoostRing { kind: 'ring'; id: string; position: Vec3; axis: Vec3; radius: number; speed: number; kick: number }
/** A plate that fires the pilot on a ballistic arc landing on `target` after `flight` seconds. */
export interface Cannon { kind: 'cannon'; id: string; position: Vec3; radius: number; target: Vec3; flight: number }
/** A column of moving air from `from` to `to`: the velocity along it eases toward `speed` at `grip` per second. */
export interface AirStream { kind: 'stream'; id: string; from: Vec3; to: Vec3; radius: number; speed: number; grip: number }

export type Gadget = BoostPad | LaunchPad | BoostRing | Cannon | AirStream
export type GadgetKind = Gadget['kind']

/** A timing line: crossing the vertical plane through `position` along `axis`, within `half` of it sideways. */
export interface Gate { position: Vec3; axis: Vec3; half: number }
/** A timed course for the lab. With no `finish` it is a lap: each crossing of `start` closes one lap and opens the next. */
export interface Course { id: string; name: string; start: Gate; finish?: Gate }

export interface TraversalNetwork {
  rails: readonly RailLine[]
  gadgets: readonly Gadget[]
  courses?: readonly Course[]
}

const sub = (a: Vec3, b: Vec3) => vec(a.x - b.x, a.y - b.y, a.z - b.z)
const span = (a: Vec3, b: Vec3) => {
  const d = sub(a, b)
  return Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z)
}

/** `v` scaled to unit length, with arithmetic and a square root only. */
export function direction(x: number, y: number, z: number): Vec3 {
  const size = Math.sqrt(x * x + y * y + z * z)
  return size > 0 ? vec(x / size, y / size, z / size) : vec()
}

/**
 * A uniform Catmull-Rom curve through `points`, sampled about every `spacing` units. A loop wraps its ends,
 * and its first point isn't repeated at the end.
 */
export function railPath(points: readonly Vec3[], { spacing = 2, loop = false } = {}): Vec3[] {
  const count = points.length
  if (count < 2) return [...points]
  const at = (index: number) => loop ? points[(index % count + count) % count] : points[Math.max(0, Math.min(count - 1, index))]
  const path: Vec3[] = [points[0]]
  const spans = loop ? count : count - 1
  for (let i = 0; i < spans; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2)
    const steps = Math.max(1, Math.round(span(p2, p1) / spacing))
    for (let step = 1; step <= steps; step++) {
      if (loop && i === spans - 1 && step === steps) break
      const t = step / steps, t2 = t * t, t3 = t2 * t
      const blend = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3)
      path.push(vec(blend(p0.x, p1.x, p2.x, p3.x), blend(p0.y, p1.y, p2.y, p3.y), blend(p0.z, p1.z, p2.z, p3.z)))
    }
  }
  return path
}

/** Precomputes a rail's distances and bounds. */
export function railLine(rail: Rail): RailLine {
  const { path, loop } = rail
  const lengths = [0]
  const min = { ...path[0] }, max = { ...path[0] }
  for (let i = 1; i < path.length; i++) {
    lengths.push(lengths[i - 1] + span(path[i], path[i - 1]))
    const p = path[i]
    min.x = Math.min(min.x, p.x); min.y = Math.min(min.y, p.y); min.z = Math.min(min.z, p.z)
    max.x = Math.max(max.x, p.x); max.y = Math.max(max.y, p.y); max.z = Math.max(max.z, p.z)
  }
  const total = lengths[lengths.length - 1] + (loop ? span(path[0], path[path.length - 1]) : 0)
  return { ...rail, lengths, total, min, max }
}

/** Builds a network from authored rails and gadgets. Gadget ids must be unique. */
export function traversalNetwork(rails: readonly Rail[], gadgets: readonly Gadget[], courses?: readonly Course[]): TraversalNetwork {
  const ids = new Set<string>()
  for (const { id } of [...rails, ...gadgets]) {
    if (ids.has(id)) throw new Error(`Duplicate traversal id ${id}`)
    ids.add(id)
  }
  return { rails: rails.map(railLine), gadgets, ...(courses && { courses }) }
}

/**
 * The launch velocity a cannon gives a pilot with `gravity`: lands on `target` after `flight` seconds when nothing
 * steers it.
 */
export function cannonVelocity(cannon: Pick<Cannon, 'position' | 'target' | 'flight'>, gravity: number): Vec3 {
  const { position: from, target, flight } = cannon
  return vec((target.x - from.x) / flight, (target.y - from.y) / flight + gravity * flight / 2, (target.z - from.z) / flight)
}

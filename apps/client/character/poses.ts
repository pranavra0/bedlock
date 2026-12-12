import { Euler, Quaternion, type Object3D } from 'three'

/**
 * Stop-motion posing. A pilot's skeleton is sampled at a held cadence while the
 * world, the camera and effects keep running at the display rate. Only the
 * pose snaps; the body's root keeps moving smoothly, so the stepping reads as
 * style rather than lag.
 *
 * Moves can also be written as pose lists: a few sampled clip times, each held
 * for a count of frames. Once posing is stepped nothing needs in-betweens, so a
 * new attack, taunt or reaction is a handful of keys rather than a new clip.
 */

/** One animation frame "on ones", as animators count it. Pose holds are measured in these. */
export const frame = 1 / 24

/** Seconds a pose is held before the skeleton is sampled again. */
export const poseCadence = {
  /** On threes: idles and crouches breathe in slow, deliberate snaps. */
  idle: 3 * frame,
  /** On twos: running, flying, wind-ups and reactions. */
  move: 2 * frame,
}

const query = typeof location === 'undefined' ? undefined : new URLSearchParams(location.search)
/** `?smear=0` turns smears off, for judging them. Stepped posing is the only style. */
export const poseStepping = {
  smear: query?.get('smear') !== '0',
}

/** Decides on which frames a pilot's skeleton is sampled. */
export class PoseStepper {
  private since: number
  private pending = true
  private soft = false

  /** `phase` (0–1) offsets this pilot's beat so a crowd doesn't tick in unison. */
  constructor(phase = Math.random()) {
    this.since = phase * poseCadence.move
  }

  /** Samples on the next frame, whatever the cadence: an event changed the pose. */
  snap() { this.pending = true }

  /**
   * Samples as soon as one frame on ones has passed: a locomotion change, such as run to air on bumpy ground.
   * Those can flicker tick to tick, and snapping on every flicker would sample at the display rate.
   */
  nudge() { this.soft = true }

  /**
   * Advances by `elapsed` seconds. Returns the time to advance the animation by
   * when the pose should be sampled this frame, or undefined to hold it.
   */
  advance(elapsed: number, interval: number) {
    this.since += elapsed
    const nudged = this.soft && this.since >= frame
    if (!this.pending && !nudged && this.since < interval) return undefined
    const step = this.since
    // Keep the beat's phase on a cadence step; restart it when a change forced the sample.
    this.since = this.pending || nudged ? 0 : Math.min(this.since - interval, interval)
    this.pending = this.soft = false
    return step
  }

  reset() {
    this.pending = true
    this.soft = false
  }
}

/** Extra bone rotations layered on a sampled pose, as XYZ Euler angles in radians. */
export type BoneOffsets = Readonly<Record<string, readonly [number, number, number]>>

/** A sampled clip time held for a number of frames, optionally adjusted by hand. */
export interface PoseKey {
  at: number
  hold: number
  bones?: BoneOffsets
}

export interface PoseList<Clip extends string = string> {
  clip: Clip
  keys: readonly PoseKey[]
}

export const poseListDuration = (list: PoseList) => list.keys.reduce((total, key) => total + key.hold, 0) * frame

/** The key showing `age` seconds into a pose list, and its index; the last key holds once the list runs out. */
export function poseAt(list: PoseList, age: number) {
  let remaining = age / frame
  for (const [index, key] of list.keys.entries()) {
    if (remaining < key.hold) return { key, index }
    remaining -= key.hold
  }
  return { key: list.keys[list.keys.length - 1], index: list.keys.length - 1 }
}

const between = (from: number, to: number, amount: number) => from + (to - from) * amount

/**
 * The katana follow-throughs, from the moment the swing lands. Clip times are
 * the `Sword_*` clips' own; the loaded pose and contact frame come before these.
 */
export const swingPoses = {
  slash: { clip: 'slash', keys: [
    { at: 0.24, hold: 1 },
    { at: 0.30, hold: 2 },
    { at: between(0.30, 0.43, 0.45), hold: 1 },
    { at: 0.43, hold: 2 },
  ] },
  slashAlt: { clip: 'slashAlt', keys: [
    { at: 0.39, hold: 1 },
    { at: 0.52, hold: 2 },
    { at: between(0.52, 1.07, 0.4), hold: 2 },
    { at: 1.07, hold: 2 },
  ] },
  heavy: { clip: 'heavy', keys: [
    { at: 0.40, hold: 2 },
    { at: 0.56, hold: 3 },
    { at: between(0.56, 1.27, 0.35), hold: 2 },
    { at: between(0.56, 1.27, 0.7), hold: 2 },
    { at: 1.27, hold: 3 },
  ] },
} as const satisfies Record<string, PoseList>

/** A mantle key: a clip time shown until the mantle is `until` of the way through. */
export interface MantleKey {
  clip: 'mantleReach' | 'mantleHoist' | 'mantleVault'
  at: number
  until: number
  bones?: BoneOffsets
}

/**
 * The ledge mantle, keyed by progress rather than frames, since its length follows the ledge height (0.25–0.46 s):
 * hands catch the lip, the knees come up as the body hoists, then a crouched step through onto the top.
 */
export const mantlePoses: readonly MantleKey[] = [
  { clip: 'mantleReach', at: 0.3, until: 0.3 },
  { clip: 'mantleHoist', at: 0.4, until: 0.62 },
  { clip: 'mantleVault', at: 0.1, until: 1 },
]

export const mantleAt = (progress: number) => {
  const index = mantlePoses.findIndex(key => progress < key.until)
  return index < 0 ? mantlePoses.length - 1 : index
}

const euler = new Euler()
const offset = new Quaternion()

/** Applies a key's bone offsets after the mixer samples, and takes them off before it samples again. */
export class BoneLayer {
  private readonly applied: { bone: Object3D; rest: Quaternion }[] = []

  constructor(private readonly root: Object3D) {}

  apply(bones?: BoneOffsets) {
    if (!bones) return
    for (const [name, [x, y, z]] of Object.entries(bones)) {
      const bone = this.root.getObjectByName(name)
      if (!bone) continue
      this.applied.push({ bone, rest: bone.quaternion.clone() })
      bone.quaternion.multiply(offset.setFromEuler(euler.set(x, y, z)))
    }
  }

  restore() {
    for (let index = this.applied.length - 1; index >= 0; index--) {
      const { bone, rest } = this.applied[index]
      bone.quaternion.copy(rest)
    }
    this.applied.length = 0
  }
}

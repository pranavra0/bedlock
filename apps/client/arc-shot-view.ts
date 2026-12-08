import { Vector3, type PerspectiveCamera, type Scene } from 'three'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { ownership, transform } from '../../packages/shared/combat/components'
import { flight } from '../../packages/shared/combat/flight-components'
import type { CombatWorld } from '../../packages/shared/combat/world'
import { minus, scale, unit, type Vec3 } from '../../packages/shared/movement/math'
import type { Quality } from './environment/palette'
import { sparklePresets, type SparklePresets } from './sparkle-presets'
import { SparkleView } from './sparkle-view'
import { TrailView, type TrailPose, type TrailPreset } from './trail-view'
import { confirmationKind, type ImpactContact } from './impact-feedback'

const ribbon: TrailPreset = {
  coreWidth: 0.14, mainWidth: 0.40, outerWidth: 0.65, headSize: 0.65, headWidth: 0.32,
  age: 0.34, length: 17, glintSpacing: { low: 15, medium: 9, high: 6 },
}

export function arcShotPresets() {
  const sparkles = { ...sparklePresets }
  for (const name of Object.keys(sparkles) as (keyof SparklePresets)[]) sparkles[name] = { ...sparkles[name] }
  return { ribbon: { ...ribbon, glintSpacing: { ...ribbon.glintSpacing } }, sparkles }
}

type FlightPose = NonNullable<PilotViewState['abilities']>[number]
type Prior = Pick<TrailPose, 'position' | 'distance' | 'discontinuity'> & { owner?: string }
interface Playback { spawn?: Vec3; turnAt?: number; turnHeading?: Vec3; ended: boolean; last: number }

class RenderedFlight implements TrailPose {
  id = ''
  readonly position = new Vector3()
  direction!: Vec3
  distance = 0
  discontinuity?: TrailPose['discontinuity']
  turnAt?: number
  turnHeading?: Vec3
}

export class ArcShotView {
  private readonly sparkles: SparkleView
  private readonly trails: TrailView
  private readonly played = new Map<string, Playback>()
  private readonly rows: RenderedFlight[] = []
  private readonly rowPool = Array.from({ length: 48 }, () => new RenderedFlight())
  private readonly priorPool: Prior[] = []
  private readonly priorLocal = new Map<string, Prior>()
  private readonly offset = new Vector3()
  private now = 0
  private reduced = false
  private eye!: Vec3

  constructor(scene: Scene, tier: Quality, presets = arcShotPresets()) {
    this.sparkles = new SparkleView(scene, tier, presets.sparkles)
    this.trails = new TrailView(scene, tier, presets.ribbon)
  }

  samplePreviousTick(world: CombatWorld, origin: string) {
    this.priorLocal.clear()
    for (const [id, state, pose, owner] of world.entities.query(flight, transform, ownership)) {
      if (owner.origin !== origin || state.style.kind !== 'ability' || state.style.ability !== 'arcShot') continue
      const i = this.priorLocal.size
      const prior = this.priorPool[i] ??= { position: pose.position, distance: 0 }
      prior.position = pose.position
      prior.owner = owner.credit
      prior.distance = state.distance
      prior.discontinuity = state.discontinuity
      this.priorLocal.set(id, prior)
    }
  }

  reconcile(ids: readonly string[]) {
    for (const id of ids) {
      this.priorLocal.delete(id)
      this.trails.cut(id)
    }
  }

  impact(event: CombatEvent, contact: ImpactContact | undefined, key: string, now: number, reduced: boolean, eye: Vec3) {
    if (!('point' in event) || event.type === 'parry' || event.type === 'area' || event.type === 'hit' && event.flightId) return
    const preset = contact?.kind ?? (event.type === 'hit' ? confirmationKind(event) : undefined)
    if (!preset) return
    const direction = 'direction' in event ? event.direction
      : event.type === 'impact' ? event.deflection?.direction
        : event.type === 'ability' && event.to ? unit(minus(event.to, event.point)) : undefined
    this.sparkles.cue({ preset, key, point: event.point, direction, hold: contact?.duration,
      normal: direction && scale(direction, -1) }, now, reduced, eye)
  }

  event(event: CombatEvent, key: string, now: number, reduced: boolean, eye: Vec3) {
    if (event.type === 'parry') {
      this.sparkles.cue({ preset: 'parry', key, point: event.point, direction: event.direction,
        sizeScale: event.heavy ? 1.22 : 1 }, now, reduced, eye)
    }
    if (event.type !== 'flight' || event.style.kind !== 'ability' || event.style.ability !== 'arcShot') return true
    const { flightId, beat, point, direction, normal } = event
    let record = this.played.get(flightId)
    if (!record) {
      record = { ended: false, last: now }
      this.played.set(flightId, record)
    }
    const terminal = beat === 'direct' || beat === 'terrain' || beat === 'expire'
    if (record.ended || beat === 'launch' && record.spawn || beat === 'turn' && record.turnAt !== undefined) return false
    record.last = now
    if (beat === 'launch') record.spawn = point
    if (beat === 'turn') {
      record.turnAt = now
      record.turnHeading = direction
    }
    if (terminal) {
      record.ended = true
      this.trails.finish(flightId, event.head ?? point, now, direction, event.segment ?? 0, beat === 'expire')
    }
    const preset = beat === 'launch' ? 'arcLaunch' : beat === 'turn' ? 'arcTurn'
      : beat === 'direct' ? 'arcDirect' : beat === 'terrain' ? 'arcTerrain' : undefined
    if (preset) this.sparkles.cue({ preset, key: flightId + '/' + beat, point, direction, normal,
      correction: event.correction }, now, reduced, eye)
    return true
  }

  update(now: number, camera: PerspectiveCamera, height: number, reduced: boolean,
    local: Pick<PilotViewState, 'abilities'>, peers: readonly Pick<PilotViewState, 'abilities'>[], blend: number) {
    for (const [id, state] of this.played) if (state.last + 12 < now) this.played.delete(id)
    this.now = now
    this.reduced = reduced
    this.eye = camera.position
    this.rows.length = 0
    this.addFlights(local.abilities, blend)
    for (const peer of peers) this.addFlights(peer.abilities)
    this.trails.update(this.rows, now, camera, height, reduced, this.wake)
    this.sparkles.update(now, camera, height, reduced)
    return this.rows
  }

  private readonly wake = (row: TrailPose, point: Vec3, index: number, dominant: boolean) => {
    this.sparkles.cue({ preset: dominant ? 'arcWake' : 'arcWakeSmall', point, key: row.id + '/wake/' + index },
      this.now, this.reduced, this.eye)
  }

  private addFlights(flights: readonly FlightPose[] | undefined, blend?: number) {
    if (!flights) return
    for (const flight of flights) {
      if (flight.ability !== 'arcShot') continue
      const record = this.played.get(flight.id)
      if (record?.ended) continue
      const row = this.rowPool[this.rows.length]
      if (!row) return
      row.id = flight.id
      row.position.copy(flight.position)
      row.direction = flight.direction
      row.distance = flight.distance
      row.discontinuity = flight.discontinuity
      row.turnAt = record?.turnAt
      row.turnHeading = record?.turnHeading
      const prior = blend === undefined ? undefined : this.priorLocal.get(flight.id)
      if (blend !== undefined && prior && prior.owner === flight.owner && prior.discontinuity?.index === flight.discontinuity?.index) {
        const travel = flight.distance - prior.distance
        const offset = this.offset.copy(flight.position).sub(prior.position).addScaledVector(flight.direction, -travel)
        if (travel >= 0 && travel <= 1.5 && offset.lengthSq() < 0.18 ** 2) {
          row.position.copy(prior.position).lerp(flight.position, blend)
          row.distance = prior.distance + travel * blend
        }
      } else if (blend !== undefined && record?.spawn && !flight.discontinuity && flight.distance <= 1.1) {
        const offset = this.offset.copy(flight.position).sub(record.spawn).addScaledVector(flight.direction, -flight.distance)
        if (offset.lengthSq() < 0.12 ** 2) {
          row.position.copy(record.spawn).lerp(flight.position, blend)
          row.distance = flight.distance * blend
        }
      }
      this.rows.push(row)
    }
  }

  clear() {
    this.sparkles.clear()
    this.trails.clear()
    this.played.clear()
    this.priorLocal.clear()
    this.rows.length = 0
  }
}

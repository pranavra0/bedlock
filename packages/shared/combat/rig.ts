import type { Rig } from '../../content/rigs/pilot'
import { length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { motorCenter } from '../movement/motor'
import type { MovementRope } from '../movement/locomotion'
import { distanceToTerrain } from '../physics/stage'
import { chestPoint, directionOf, type AimInput } from './aim'
import type { Pilot } from './combatant'
import { applyRoleProfile } from './combatant'
import { rigPatches } from './patches'
import { holdSpeed } from './air-duel'
import { recoilRead } from '../../content/weapons/pilot'
import { emitCombat } from './events'
import { recovering } from './reaction'
import { clamp, ticks } from './rules'

/**
 * The pilot's rig and the state its mechanic carries. It lives on the pilot, so snapshots and replay carry it.
 * Kite's glide and Anchor's hover are motor tuning (`rigMovement`); Comet's burst and Tether's line live here.
 */
export interface RigState {
  relics?: readonly import('../../content/rigs/pilot').Relic[]
  id?: Rig
  /** Tick of the last Comet burst; the next one charges from here. */
  burstAt: number
  tether?: TetherLine
  tetherReadyAt?: number
}

export interface TetherLine { anchor: Vec3; until: number }

export const freshRig = (id?: Rig): RigState => ({ ...(id && { id }), burstAt: 0 })

/** The rig's tuning, with its movement patches applied. */
export function rigTuning(entity: Pilot) { return entity.rig.id ? rigPatches(entity, entity.rig.id).tuning : undefined }

/** The dash, with the rig's and its movement patches applied. */
export function dashTuning(entity: Pilot) { return rigPatches(entity, entity.rig.id).dash }

/** Installs a rig, or the standard flight with none. The motor keeps its state. */
export function equipRig(entity: Pilot, rig: Rig | undefined) {
  if (rig !== entity.rig.id && rigTuning(entity)?.hoverHold) {
    delete entity.defense.hoverBrake
    if (entity.defense.stored?.hover) delete entity.defense.stored
  }
  if (rig) entity.rig.id = rig
  else delete entity.rig.id
  delete entity.rig.tether
  delete entity.rig.tetherReadyAt
  entity.rig.burstAt = 0
  applyRoleProfile(entity)
}

/** Comet charge, from 0 just after a burst to 1. */
export function burstCharge(entity: Pilot) {
  const burst = rigTuning(entity)?.burst
  if (!burst) return 0
  return clamp((entity.world.tick - entity.rig.burstAt) / ticks(burst.charge), 0, 1)
}

/** A gun's kick read through the rig: Comet recharges its burst, Anchor in the air banks it for the next dart. */
export function recoilThroughRig(entity: Pilot, kick: number) {
  const tuning = rigTuning(entity)
  if (tuning?.burst) entity.rig.burstAt -= Math.round(ticks(tuning.burst.charge) * kick * recoilRead.burst)
  if (tuning?.hoverHold && !entity.movement.grounded) holdSpeed(entity, kick * recoilRead.store, recoilRead.storeSeconds)
}

/** The dash speed. Comet's burst is spent here and starts charging again. */
export function dashSpeed(entity: Pilot) {
  const burst = rigTuning(entity)?.burst
  if (!burst) return dashTuning(entity).burstSpeed
  const speed = burst.minimumSpeed + (burst.maximumSpeed - burst.minimumSpeed) * burstCharge(entity)
  entity.rig.burstAt = entity.world.tick
  return speed
}

/** The same terrain query drives targeting, prediction and the client marker. */
export function tetherAnchor(entity: Pilot, aim: Pick<AimInput, 'yaw' | 'pitch'> = entity.look.aim): Vec3 | undefined {
  const tether = rigTuning(entity)?.tether
  if (!tether || entity.rig.tether || entity.world.tick < (entity.rig.tetherReadyAt ?? 0)) return
  const origin = chestPoint(entity.movement)
  const forward = directionOf(aim.yaw, aim.pitch)
  const right = vec(Math.cos(aim.yaw), 0, -Math.sin(aim.yaw))
  const up = vec(-right.z * forward.y, right.z * forward.x - right.x * forward.z, right.x * forward.y)
  const range = tether.range + (tether.terrainReach ?? 0)
  const cone = tether.terrainCone ?? 0

  const cast = (direction: Vec3) => {
    const distance = distanceToTerrain(entity.world.terrain, origin, direction, range)
    return distance >= tether.releaseDistance && distance < range ? distance : undefined
  }
  const direct = cast(forward)
  if (direct !== undefined) return plus(origin, scale(forward, direct))
  if (cone <= 0) return

  // Prefer the smallest aim correction. Among equally close directions, take the nearer surface.
  for (const radius of [cone * 0.5, cone]) {
    let nearest = range
    let anchor: Vec3 | undefined
    for (let spoke = 0; spoke < 8; spoke++) {
      const angle = spoke * Math.PI / 4
      const offset = plus(scale(right, Math.cos(angle) * radius), scale(up, Math.sin(angle) * radius))
      const direction = unit(plus(forward, offset))
      const distance = cast(direction)
      if (distance === undefined || distance >= nearest) continue
      nearest = distance
      anchor = plus(origin, scale(direction, distance))
    }
    if (anchor) return anchor
  }
  return undefined
}

export function fireTether(entity: Pilot) {
  const tether = rigTuning(entity)?.tether
  const anchor = tether && tetherAnchor(entity)
  if (!tether || !anchor) return
  entity.rig.tether = { anchor, until: entity.world.tick + ticks(tether.duration) }
  emitCombat(entity, { type: 'tether', point: chestPoint(entity.movement), to: anchor, phase: 'hook' })
}

export function releaseTether(entity: Pilot, slingshot: boolean) {
  const line = entity.rig.tether
  if (!line) return
  const tether = rigTuning(entity)?.tether
  delete entity.rig.tether
  const m = entity.movement
  let kicked = false
  if (tether) {
    entity.rig.tetherReadyAt = entity.world.tick + ticks(tether.rearm)
    if (slingshot) {
      const toward = unit(minus(line.anchor, motorCenter(m)))
      const swingSpeed = length(reject(m.velocity, toward))
      const kick = Math.min(tether.releaseKick, swingSpeed * Math.max(0, tether.slingshot - 1))
      m.velocity = plus(m.velocity, scale(unit(m.velocity), kick))
      kicked = kick > 0
    }
  }
  emitCombat(entity, { type: 'tether', point: chestPoint(m), to: line.anchor, phase: kicked ? 'slingshot' : 'release' })
}

/** A line drops on obstruction, expiry or arrival. The player can release early to swing out. */
export function tetherRope(entity: Pilot): MovementRope | undefined {
  const line = entity.rig.tether
  const tether = rigTuning(entity)?.tether
  if (!line) return
  if (!tether) { delete entity.rig.tether; return }
  const { world } = entity
  const center = motorCenter(entity.movement)
  const offset = minus(line.anchor, center)
  const distance = length(offset)
  const clearDistance = Math.max(0, distance - 0.25)
  if (world.tick >= line.until || recovering(entity) || distance < tether.releaseDistance
    || distanceToTerrain(world.terrain, center, unit(offset), clearDistance) < clearDistance) {
    releaseTether(entity, false)
    return
  }
  return { anchor: line.anchor, reel: tether.reel, acceleration: tether.pull }
}

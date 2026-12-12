import type { Rig } from '../../content/rigs/pilot'
import { dot, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { motorCenter } from '../movement/motor'
import type { MovementRope } from '../movement/locomotion'
import { distanceToTerrain, hasClearPath } from '../physics/stage'
import { chestPoint, directionOf } from './aim'
import type { Pilot } from './combatant'
import { applyRoleProfile } from './combatant'
import { rigPatches } from './patches'
import { holdSpeed } from './air-duel'
import { recoilRead } from '../../content/weapons/pilot'
import { body, health, transform } from './components'
import { emitCombat } from './events'
import { droneId } from './drone'
import { recovering } from './reaction'
import { clamp, isDead, ticks } from './rules'
import { impulseBody } from './spatial'
import type { Entity } from '../ecs/world'

/**
 * The pilot's rig and the state its mechanic carries. It lives on the pilot, so snapshots and replay carry it.
 * Kite's glide and Anchor's hover are motor tuning (`rigMovement`); Comet's burst and Tether's line live here.
 */
export interface RigState {
  id?: Rig
  /** Tick of the last Comet burst; the next one charges from here. */
  burstAt: number
  tether?: TetherLine
}

/** A Tether line hooked to terrain (`anchor`) or to a body (`target`, whose center moves the anchor). */
export interface TetherLine { anchor: Vec3; target?: Entity; until: number }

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

function bodyCenter(entity: Pilot, id: Entity) {
  const response = entity.world.entities.get(id, body)
  return response?.center?.() ?? entity.world.entities.get(id, transform)?.position
}

function hookable(entity: Pilot, id: Entity) {
  const { world } = entity
  if (id === entity.id || id === droneId(entity.id)) return false
  const vitals = world.entities.get(id, health)
  const response = world.entities.get(id, body)
  return Boolean(vitals && response && !isDead(vitals) && response.available?.(entity.id) !== false
    && (world.policy.allowsInfluence?.(entity.id, id) ?? world.policy.allowsDamage(entity.id, id)))
}

/**
 * Tether's dash. A live body near the aim line is hooked and yanked toward the pilot; otherwise the line hooks
 * the terrain under the crosshair. Returns false when nothing is in range, so the press dashes instead.
 */
export function fireTether(entity: Pilot) {
  const tether = rigTuning(entity)?.tether
  if (!tether) return false
  const { world } = entity
  const origin = chestPoint(entity.movement)
  const aim = directionOf(entity.look.aim.yaw, entity.look.aim.pitch)
  let best: { id: Entity; center: Vec3; angle: number } | undefined
  for (const [id] of world.entities.query(body, health)) {
    if (!hookable(entity, id)) continue
    const center = bodyCenter(entity, id)
    if (!center) continue
    const offset = minus(center, origin)
    const distance = length(offset)
    if (distance > tether.range || distance < tether.releaseDistance) continue
    const angle = Math.acos(clamp(dot(scale(offset, 1 / distance), aim), -1, 1))
    if (angle > tether.cone || best && angle >= best.angle || !hasClearPath(world.terrain, origin, center)) continue
    best = { id, center, angle }
  }
  const until = world.tick + ticks(tether.duration)
  if (best) {
    entity.rig.tether = { anchor: best.center, target: best.id, until }
    impulseBody(world, best.id, { vector: scale(unit(minus(origin, best.center)), tether.yank), strong: false,
      cause: { kind: 'actor', source: entity.id } })
  } else {
    const range = tether.range + (tether.terrainReach ?? 0)
    const cone = tether.terrainCone ?? 0
    const right = vec(Math.cos(entity.look.aim.yaw), 0, -Math.sin(entity.look.aim.yaw))
    const up = vec(-right.z * aim.y, right.z * aim.x - right.x * aim.z, right.x * aim.y)
    const offsets = [vec(), scale(right, cone), scale(right, -cone), scale(up, cone), scale(up, -cone)]
    let anchor: Vec3 | undefined
    let nearest = range
    for (const [index, offset] of offsets.entries()) {
      if (index && !cone) break
      const direction = unit(plus(aim, offset))
      const distance = distanceToTerrain(world.terrain, origin, direction, range)
      if (distance >= nearest - 0.01 || distance < tether.releaseDistance) continue
      anchor = plus(origin, scale(direction, distance))
      if (!index) break
      nearest = distance
    }
    if (!anchor) return false
    entity.rig.tether = { anchor, until }
  }
  emitCombat(entity, { type: 'tether', point: origin, to: entity.rig.tether.anchor, phase: 'hook' })
  return true
}

/** Lets go of the line. A deliberate release (or reaching a hooked body) slingshots the pilot along its velocity. */
export function releaseTether(entity: Pilot, slingshot: boolean) {
  const line = entity.rig.tether
  const tether = rigTuning(entity)?.tether
  if (!line) return
  delete entity.rig.tether
  const m = entity.movement
  if (slingshot && tether) m.velocity = scale(m.velocity, tether.slingshot)
  emitCombat(entity, { type: 'tether', point: chestPoint(m), to: line.anchor, phase: slingshot ? 'slingshot' : 'release' })
}

/**
 * The line for this tick's motor step, or nothing. A hooked body moves the anchor with it. The line drops when it
 * times out, the pilot is launched, the target dies or goes out of sight, and slingshots when the pilot reaches it.
 */
export function tetherRope(entity: Pilot): MovementRope | undefined {
  const line = entity.rig.tether
  const tether = rigTuning(entity)?.tether
  if (!line) return
  if (!tether) { delete entity.rig.tether; return }
  const { world } = entity
  if (world.tick >= line.until || recovering(entity)) { releaseTether(entity, false); return }
  const center = motorCenter(entity.movement)
  if (line.target !== undefined) {
    const at = hookable(entity, line.target) ? bodyCenter(entity, line.target) : undefined
    if (!at || !hasClearPath(world.terrain, center, at)) { releaseTether(entity, false); return }
    line.anchor = at
  }
  if (length(minus(line.anchor, center)) < tether.releaseDistance) { releaseTether(entity, true); return }
  return { anchor: line.anchor, reel: tether.reel }
}

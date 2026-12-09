import { operatorMotor } from './components'
import type { Collider } from '@dimforge/rapier3d-compat'
import { sluiceSalvage, type SalvageSite } from '../../content/maps/salvage'
import { length, minus, plus, scale, vec, type Vec3 } from '../movement/math'
import { motorCenter, syncCollider, type MovementMotor } from '../movement/motor'
import { addStageCollider, removeStageCollider, terrainQueries, upright } from '../physics/stage'
import { castStageShape } from '../physics/stage-queries'
import type { FractureState } from './fracture'
import { clamp, isDead, ticks } from './rules'
import type { CombatWorld } from './world'

export interface SalvagePose {
  position: Vec3
  yaw: number
  phase: 'lifting' | 'docked'
}

export interface SalvageRuntime {
  collider: Collider
  pose: SalvagePose
  tick: number
}

const half = scale(sluiceSalvage.deck.size, 0.5)

// The lift path is authored for the Sluice canal: it follows the two transfer leaves.
export function salvagePose(fractures: readonly FractureState[] | undefined, tick: number,
  site: SalvageSite = sluiceSalvage): SalvagePose | undefined {
  const delay = ticks(site.delay)
  const duration = ticks(site.duration)
  const west = fractures?.[0]
  const east = fractures?.[1]
  if (!west?.fallen && !east?.fallen) return
  const left = Boolean(west?.fallen && (!east?.fallen || west.collapseAt <= east.collapseAt))
  const start = (left ? west! : east!).collapseAt + delay
  if (tick < start) return
  if (tick >= start + duration) {
    return { position: plus(site.dock, vec(0, -half.y)), yaw: (left ? -1 : 1) * Math.PI / 2, phase: 'docked' }
  }

  const t = clamp((tick - start) / duration, 0, 1)
  const ease = t * t * (3 - 2 * t)
  const lift = Math.sin(t * Math.PI) ** 2
  // Clear the intake ramp with the load square before rotating across the canal.
  const turn = clamp((t - 0.30) / 0.70, 0, 1)
  const rotation = turn * turn * (3 - 2 * turn)
  const side = left ? -1 : 1
  return {
    position: vec(side * (1 - ease) ** 2 * 10.5, -half.y - 1.15 * (1 - ease) + 9 * lift, 8.15 + 3.85 * ease),
    yaw: side * (Math.PI / 2 * rotation), phase: 'lifting',
  }
}

function rotate(point: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return vec(point.x * c + point.z * s, point.y, -point.x * s + point.z * c)
}

function onDeck(motor: MovementMotor, pose: SalvagePose) {
  const foot = rotate(minus(motor.position, pose.position), -pose.yaw)
  return motor.grounded && Math.abs(foot.y - half.y) < 0.21 && Math.abs(foot.x) < half.x && Math.abs(foot.z) < half.z
}

export function syncSalvage(world: CombatWorld, tick: number, carry: boolean) {
  const site = world.map?.salvage
  if (!world.fractures || !site) return
  const current = world.salvage
  const pose = salvagePose(world.fractures, tick, site)
  if (!pose) {
    if (current) {
      removeStageCollider(world.terrain, site.deck)
      world.salvage = undefined
      world.terrain.step()
    }
    return
  }
  if (current?.tick === tick || current?.pose.phase === 'docked' && pose.phase === 'docked') return

  const collider = current?.collider ?? addStageCollider(world.terrain, site.deck)
  const { yaw } = pose
  collider.setTranslation(pose.position)
  collider.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
  world.terrain.step()
  world.salvage = { collider, pose, tick }
  if (!carry) return

  for (const actor of world.entities.values(operatorMotor)) {
    if (isDead(actor.vitals)) continue
    const m = actor.movement
    if (current && onDeck(m, current.pose)) {
      const relative = minus(m.position, current.pose.position)
      const destination = plus(pose.position, rotate(relative, pose.yaw - current.pose.yaw))
      carryRider(m, collider, destination)
    }
    separateFromSalvage(m, collider, pose)
  }
}

function carryRider(motor: MovementMotor, deck: Collider, destination: Vec3) {
  const delta = minus(destination, motor.position)
  const distance = length(delta)
  if (distance < 1e-6) return
  const shape = motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching
  const hit = castStageShape(motor.physics.world, motorCenter(motor), scale(delta, 1 / distance), shape, 0, distance, false, deck)
  motor.position = plus(motor.position, scale(delta, hit ? Math.max(0, hit.time_of_impact - 0.023) / distance : 1))
  syncCollider(motor)
}

function separateFromSalvage(motor: MovementMotor, deck: Collider, pose: SalvagePose) {
  const offset = minus(motor.position, pose.position)
  if (Math.abs(offset.x) > 10 || Math.abs(offset.z) > 10 || offset.y < -motor.height - half.y || offset.y > half.y) return
  const shape = motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching
  const center = motorCenter(motor)
  const contact = deck.contactShape(shape, center, upright, 0)
  if (!contact || contact.distance >= -0.001) return
  // Prefer the shortest exit. The upper face also offers an escape when the deck passes the canal floor.
  const away = scale(contact.normal1, 0.027 - contact.distance)
  const top = half.y - offset.y + 0.027
  for (const delta of [away, vec(0, top), vec(0, top + 0.35)]) {
    if (motor.physics.world.intersectionWithShape(plus(center, delta), upright, shape, undefined, terrainQueries)) continue
    motor.position = plus(motor.position, delta)
    syncCollider(motor)
    return
  }
}

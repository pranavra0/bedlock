import type { Collider } from '@dimforge/rapier3d-compat'
import { liftDeck, liftDeckSolid } from '../../content/maps/lift'
import type { Vec3 } from '../movement/math'
import { vec, plus, scale } from '../movement/math'
import { motorCenter, syncCollider, type MovementMotor } from '../movement/motor'
import { addStageCollider, removeStageCollider, terrainQueries, upright, type StageHull } from '../physics/stage'
import { operatorMotor } from './components'
import { isDead } from './rules'
import type { CombatWorld } from './world'

/** One Lift visit. Ticks are absolute. The deck is solid from `landAt` until `departAt`. */
export interface LiftState {
  id: number
  pad: Vec3
  beaconAt: number
  landAt: number
  departAt: number
  /** Chips banked per second while standing on the landed deck. */
  rate: number
  last: boolean
}

export interface LiftRuntime {
  state: LiftState
  deck?: { solid: StageHull; collider: Collider }
}

export const liftLanded = (state: LiftState | undefined, tick: number) =>
  Boolean(state && tick >= state.landAt && tick < state.departAt)

/**
 * Keeps the landed deck in the terrain. Simulation and prediction both derive it from the
 * visit and the tick, so a replica needs only the visit. Pilots caught under a landing deck
 * are lifted onto it.
 */
export function syncLift(world: CombatWorld, tick: number, state = world.lift?.state) {
  const current = world.lift
  const landed = liftLanded(state, tick)
  if (current?.deck && (!landed || current.state.id !== state!.id)) {
    removeStageCollider(world.terrain, current.deck.solid)
    current.deck = undefined
    world.terrain.step()
  }
  if (!state) {
    world.lift = undefined
    return
  }
  const deck = current?.state.id === state.id ? current.deck : undefined
  world.lift = { state, deck }
  if (!landed || deck) return
  const solid = liftDeckSolid(state.pad)
  world.lift.deck = { solid, collider: addStageCollider(world.terrain, solid) }
  world.terrain.step()
  for (const actor of world.entities.values(operatorMotor)) {
    if (!isDead(actor.vitals)) liftOut(actor.movement, world.lift.deck.collider, state.pad)
  }
}

function liftOut(motor: MovementMotor, deck: Collider, pad: Vec3) {
  const shape = motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching
  const center = motorCenter(motor)
  const contact = deck.contactShape(shape, center, upright, 0)
  if (!contact || contact.distance >= -0.001) return
  const top = pad.y + liftDeck.height + 0.027 - motor.position.y
  for (const delta of [vec(0, top), vec(0, top + 0.35), scale(contact.normal1, 0.027 - contact.distance)]) {
    if (motor.physics.world.intersectionWithShape(plus(center, delta), upright, shape, undefined, terrainQueries)) continue
    motor.position = plus(motor.position, delta)
    syncCollider(motor)
    return
  }
}

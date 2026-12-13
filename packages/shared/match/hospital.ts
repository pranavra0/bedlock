import { hospital as rules } from '../../content/match/hospital'
import { health, operatorMotor, transform } from '../combat/components'
import type { Pilot } from '../combat/combatant'
import { isDead, resetVitals, ticks } from '../combat/rules'
import { impulseBody } from '../combat/spatial'
import type { CombatWorld } from '../combat/world'
import { component, type Entity } from '../ecs/world'
import { stepMovement } from '../movement/locomotion'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { createMotor, disposeMotor, resetMovement, type MovementMotor } from '../movement/motor'
import { TICK } from '../movement/tuning'
import { pilotMovement } from '../movement/pilot'
import { catchRail, settleTraversal, stepRail, touchGadgets } from '../movement/traversal'
import { canPlace, fallDeathOf, groundPosition, hasClearPath } from '../physics/stage'
import { findRoute, type RouteStep } from './navigation'

interface Bill {
  target?: Entity
  start: number
  end: number
  spawned: number
  shoveAt: number
}
export const bill = component<Bill>('hospital bill')
export const responder = component<{
  motor: MovementMotor; index: number; route: RouteStep[]; planAt: number
}>('second opinion')
const tuning = { ...pilotMovement, runSpeed: rules.runSpeed }
const chest = vec(0, 1)
const direction = (angle: number) => vec(Math.cos(angle), 0, Math.sin(angle))

export function postBill(world: CombatWorld, provider: Entity, source: Entity) {
  const start = world.tick
  return world.entities.set(provider, bill, {
    target: world.entities.get(source, operatorMotor)?.id, start, end: start + ticks(rules.seconds), spawned: 0, shoveAt: start,
  })
}

export function outstanding(world: CombatWorld, id: Entity) {
  return world.entities.values(bill).find(b => b.target === id && world.tick < b.end)
}

export function dismissResponders(world: CombatWorld) {
  for (const [id] of world.entities.query(responder)) world.entities.destroy(id)
}

// Try several ground probes at the patient's level, including underground. The last
// fallback is the patient's own position, where the motor has standing clearance.
function arrival(world: CombatWorld, at: Vec3, index: number) {
  for (let i = 0; i < 8; i++) {
    const offset = scale(direction(index * 2.4 + i), rules.arrival * (1 - i / 9))
    const site = groundPosition(world.terrain, plus(plus(at, offset), vec(0, 3)), 14)
    if (site && canPlace(world.terrain, plus(site, chest), .85)) return site
  }
  return { ...at }
}

function dispatch(world: CombatWorld, patient: Pilot, index: number) {
  const id = world.entities.create('responder-' + index)
  const motor = createMotor(world.terrain, arrival(world, patient.movement.position, index), tuning)
  world.entities.onDestroy(id, () => disposeMotor(motor))
  world.entities.set(id, transform, motor)
  world.entities.set(id, responder, { motor, index, route: [], planAt: world.tick })
}

export function advanceHospital(world: CombatWorld) {
  const { entities, tick, map } = world
  for (const [id, state, vitals] of entities.query(bill, health)) {
    if (tick >= state.end) {
      dismissResponders(world)
      entities.remove(id, bill)
      resetVitals(vitals)
      continue
    }
    const patient = state.target && entities.get(state.target, operatorMotor)
    if (!patient || isDead(patient.vitals)) {
      state.target = undefined
      dismissResponders(world)
      continue
    }
    if (state.spawned < rules.count && tick - state.start >= ticks(state.spawned * rules.interval)) {
      dispatch(world, patient, state.spawned++)
    }
    const at = patient.movement.position
    const network = map?.traversal
    for (const agent of entities.values(responder)) {
      const { motor, index } = agent
      if (motor.position.y < fallDeathOf(world.terrain) || length(minus(at, motor.position)) > rules.recall) {
        resetMovement(motor, arrival(world, at, index))
        agent.route = []
      }
      const before = motor.position
      const distance = length(minus(at, before))
      if (distance < 5) agent.route = []
      else if (tick >= agent.planAt) {
        agent.planAt = tick + ticks(rules.routeSeconds)
        agent.route = hasClearPath(world.terrain, plus(before, chest), plus(at, chest)) ? [] : findRoute(patient, before, at)
      }
      while (agent.route.length && length(minus(agent.route[0].position, before)) < 2) agent.route.shift()
      // Leave a lane for the next surgeon. Rotate which members of the crowd rush in.
      const rush = (index + Math.floor(tick / ticks(rules.recovery))) % rules.rushGroups === 0
      const offset = scale(direction(index * 2.4 + tick * TICK * rules.orbitSpeed), rush ? 0 : rules.spread * (1 + index % 3 * .4))
      const delta = minus(agent.route[0]?.position ?? plus(at, offset), before)
      const wish = unit(flat(delta))
      const boost = delta.y > rules.climb || distance > rules.arrival
      const input = { wish, facing: wish, crouch: false, jump: delta.y > 1 && motor.grounded, boost,
        pitch: Math.atan2(delta.y, length(flat(delta))) }
      const rail = network ? stepRail(motor, network, input) : 'off'
      if (rail !== 'riding') stepMovement(motor, input)
      if (network) {
        if (rail === 'off') catchRail(motor, network)
        touchGadgets(motor, network, before)
      }
      settleTraversal(motor)
      const separation = minus(at, motor.position)
      if (tick < state.shoveAt || length(separation) > rules.contact
        || !hasClearPath(world.terrain, plus(motor.position, chest), plus(at, chest))) continue
      // One shared cooldown prevents a pile of forty contacts from launching the victim out of the map.
      state.shoveAt = tick + ticks(rules.recovery)
      impulseBody(world, patient.id, { cause: { kind: 'environment' }, strong: false,
        vector: plus(scale(unit(flat(separation)), rules.shove), vec(0, rules.lift)) })
    }
  }
}

export function hospitalState(world: CombatWorld) {
  const state = world.entities.values(bill)[0]
  if (!state) return
  const crowd = world.entities.values(responder).map(({ index, motor }) => ({
    index, position: { ...motor.position }, grounded: motor.grounded, boosting: motor.rocket.boosting,
  }))
  return { start: state.start, end: state.end, target: state.target, crowd }
}
export type HospitalState = NonNullable<ReturnType<typeof hospitalState>>

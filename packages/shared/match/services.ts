import { applyRoleProfile, type Pilot } from '../combat/combatant'
import { hospital } from '../../content/match/hospital'
import { dismissResponders } from './hospital'
import { targetHitboxes } from '../combat/practice-targets'
import { addPropHurtbox } from '../combat/hitboxes'
import { health, hurtbox, transform } from '../combat/components'
import { createVitals, isDead } from '../combat/rules'
import type { CombatWorld } from '../combat/world'
import { component, type Entity } from '../ecs/world'
import { length, minus, plus, vec } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import type { Patch } from '../../content/patches/pilot'

export const patchService = component<{ patch: Patch; amount: number; radius: number }>('patch service')
export const treatment = component<{ provider: Entity; patch: Patch; floor: number }>('treatment')

export function clearServices(world: CombatWorld) {
  dismissResponders(world)
  for (const [id] of world.entities.query(patchService)) world.entities.destroy(id)
  for (const [id] of world.entities.query(treatment)) world.entities.remove(id, treatment)
}

export function placeServices(world: CombatWorld) {
  clearServices(world)
  const site = world.map?.clinic
  if (!site) return
  const id = world.entities.create('clinic')
  world.entities.set(id, transform, { position: { ...site.position } })
  addPropHurtbox(world, id, targetHitboxes, createVitals(hospital.health))
  world.entities.get(id, hurtbox)!.scoresKill = false
  world.entities.set(id, patchService, { patch: site.patch, amount: site.amount, radius: site.radius })
}

/** A deliberate visit can pass the down-patch limit. Normal pickups still change the resulting count. */
export function visitService(pilot: Pilot) {
  const { entities, terrain } = pilot.world
  if (isDead(pilot.vitals) || entities.get(pilot.id, treatment)) return
  const at = pilot.movement.position
  for (const [provider, service, pose, vitals] of entities.query(patchService, transform, health)) {
    if (isDead(vitals)) continue
    if (length(minus(at, pose.position)) > service.radius
      || !hasClearPath(terrain, plus(at, vec(0, 1)), plus(pose.position, vec(0, 1)))) continue
    const { patch, amount } = service
    pilot.patches[patch] += amount
    entities.set(pilot.id, treatment, { provider, patch, floor: Math.min(0, pilot.patches[patch]) })
    applyRoleProfile(pilot)
    return service
  }
  return undefined
}

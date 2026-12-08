import type { ExplosionDefinition } from '../../content/weapons/projectiles'
import type { Ability } from '../../content/abilities/pilot'
import { component, type Component } from '../ecs/world'
import { plus, scale, type Vec3 } from '../movement/math'
import { chestPoint, directionOf } from './aim'
import { isDead } from './rules'
import type { Grapple, KnockdownMark, LandingPreview, RailCharge, RiftDash } from './abilities'
import type { Pilot } from './combatant'

export interface Tether extends Grapple {
  cue: Ability
  minimum: number
  reelSpeed: number
  stiffness: number
  damping: number
  maxPull: number
}

export const tether = component<Tether>('tether')
export const dashMotion = component<RiftDash & { speed: number; exitSpeed: number }>('dash motion')
export const chargedShot = component<RailCharge>('charged shot')
export const descentMark = component<KnockdownMark>('descent mark')
export const forcedDescent = component<{ until: number }>('forced descent')
export const pendingLanding = component<LandingPreview>('landing preview')
export const attachedReflector = component<{ until: number; offset: number; radius: number; cue: Ability }>('attached reflector')
export const landingImpact = component<(LandingPreview & { damage: number; aftershock?: true })
  | (LandingPreview & { action: number; intensity: number; blast: ExplosionDefinition })
  | { point: Vec3; aftershock: true }>('landing impact')

export const tetherOf = ({ world, id }: Pilot) => world.entities.get(id, tether)
export const chargeOf = ({ world, id }: Pilot) => world.entities.get(id, chargedShot)
export const dashOf = ({ world, id }: Pilot) => world.entities.get(id, dashMotion)
export const landingOf = ({ world, id }: Pilot) => world.entities.get(id, pendingLanding)
export const markOf = ({ world, id }: Pick<Pilot, 'world' | 'id'>) => world.entities.get(id, descentMark)
export const downUntil = ({ world, id }: Pick<Pilot, 'world' | 'id'>) => world.entities.get(id, forcedDescent)?.until ?? 0

export function attachedEffects({ world: { entities }, id }: Pilot) {
  return {
    tether: entities.get(id, tether),
    dash: entities.get(id, dashMotion),
    charge: entities.get(id, chargedShot),
    mark: entities.get(id, descentMark),
    down: entities.get(id, forcedDescent),
    landing: entities.get(id, pendingLanding),
    reflector: entities.get(id, attachedReflector),
  }
}

export function restoreEffects({ world: { entities }, id }: Pilot, state: ReturnType<typeof attachedEffects>) {
  entries(state.tether, tether)
  entries(state.dash, dashMotion)
  entries(state.charge, chargedShot)
  entries(state.mark, descentMark)
  entries(state.down, forcedDescent)
  entries(state.landing, pendingLanding)
  entries(state.reflector, attachedReflector)
  entities.remove(id, landingImpact)

  function entries<T>(value: T | undefined, type: Component<T>) {
    if (value === undefined) entities.remove(id, type)
    else entities.set(id, type, value)
  }
}

export function clearEffects({ world: { entities }, id }: Pilot) {
  for (const effect of [tether, dashMotion, chargedShot, descentMark, forcedDescent, pendingLanding, attachedReflector, landingImpact]) {
    entities.remove(id, effect)
  }
  for (const [target, mark] of entities.query(descentMark)) {
    if (mark.source === id) entities.remove(target, descentMark)
  }
}

export function setLanding({ world: { entities }, id }: Pilot, point: Vec3 | undefined, direction: Vec3, radius?: number) {
  if (point) entities.set(id, pendingLanding, { point, direction, ...(radius !== undefined && { radius }) })
  else entities.remove(id, pendingLanding)
}

export function expireAttachedEffects({ entities, tick }: Pilot['world']) {
  for (const type of [attachedReflector, forcedDescent]) {
    for (const [id, effect] of entities.query(type)) {
      if (effect.until <= tick) entities.remove(id, type)
    }
  }
}

export function mirrorBarrier(entity: Pilot) {
  const mirror = entity.world.entities.get(entity.id, attachedReflector)
  if (!mirror || isDead(entity.vitals) || entity.world.tick >= mirror.until) return
  const direction = directionOf(entity.look.aim.yaw, entity.look.aim.pitch)
  const anchor = chestPoint(entity.movement)
  return { ...mirror, direction, point: plus(anchor, scale(direction, mirror.offset)), anchor }
}

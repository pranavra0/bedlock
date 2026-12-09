import type { ExplosionDefinition } from '../../content/weapons/projectiles'
import { component, type Component } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import type { LandingPreview, RiftDash } from './abilities'
import type { Pilot } from './combatant'

export const dashMotion = component<RiftDash & { speed: number; exitSpeed: number }>('dash motion')
export const pendingLanding = component<LandingPreview>('landing preview')
export const landingImpact = component<(LandingPreview & { damage: number })
  | (LandingPreview & { action: number; intensity: number; blast: ExplosionDefinition; spike?: string })>('landing impact')

export const dashOf = ({ world, id }: Pilot) => world.entities.get(id, dashMotion)
export const landingOf = ({ world, id }: Pilot) => world.entities.get(id, pendingLanding)

export function attachedEffects({ world: { entities }, id }: Pilot) {
  return {
    dash: entities.get(id, dashMotion),
    landing: entities.get(id, pendingLanding),
  }
}

export function restoreEffects({ world: { entities }, id }: Pilot, state: ReturnType<typeof attachedEffects>) {
  entries(state.dash, dashMotion)
  entries(state.landing, pendingLanding)
  entities.remove(id, landingImpact)

  function entries<T>(value: T | undefined, type: Component<T>) {
    if (value === undefined) entities.remove(id, type)
    else entities.set(id, type, value)
  }
}

export function clearEffects({ world: { entities }, id }: Pilot) {
  for (const effect of [dashMotion, pendingLanding, landingImpact]) entities.remove(id, effect)
}

export function setLanding({ world: { entities }, id }: Pilot, point: Vec3 | undefined, direction: Vec3, radius?: number) {
  if (point) entities.set(id, pendingLanding, { point, direction, ...(radius !== undefined && { radius }) })
  else entities.remove(id, pendingLanding)
}

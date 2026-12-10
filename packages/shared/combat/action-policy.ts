import { parryTuning, pilotAttackMovement } from '../../content/combat/pilot'
import { swordTuning } from '../../content/weapons/pilot'
import type { Pilot } from './combatant'
import { guarding, staggered } from './reaction'
import { dashState } from './recovery'
import { ticks } from './rules'
import { canGetUp, exposed, knockedDown, techOpensAt } from './air-melee'
import { whiffCarrying } from './air-duel'

/**
 * What a pilot's current action allows. Movement, the gunbot and the blade all read this one answer,
 * so a pilot can tell from its action whether it can fire, dash or steer hard.
 */
export interface ActionPolicy {
  /** The gunbot may fire. Weapon readiness, ammo and the drone phase still apply. */
  fire: boolean
  dash: boolean
  /** Scales new thrust. Existing velocity always carries. */
  thrust: number
  /** Scales how much of that thrust can turn the trajectory sideways. */
  lateral: number
  /** Jets are cut: the parried attacker falls, and a knocked-down pilot stays down. */
  jetsCut: boolean
}

export type HeavyPhase = 'preparing' | 'committed' | undefined

/** A held heavy is preparing (and vulnerable to a light hit or a dash feint) until the commitment point. */
export function heavyPhase(entity: Pilot): HeavyPhase {
  const { meleeSince } = entity.swordControl
  if (!meleeSince) return entity.swordControl.swordSwing?.heavy ? 'committed' : undefined
  const held = entity.world.tick - meleeSince
  if (held < ticks(swordTuning.heavyCue)) return undefined
  return held < ticks(swordTuning.heavyCommit) ? 'preparing' : 'committed'
}

export function attacksBlocked(entity: Pilot) {
  return entity.world.tick < Math.max(entity.defense.guard.attackAt, entity.defense.attackLockUntil) || knockedDown(entity)
}

export function actionPolicy(entity: Pilot): ActionPolicy {
  const { tick } = entity.world
  const commitment = dashState(entity)?.commitment
  const committed = commitment && tick < commitment.until ? commitment.kind : undefined
  const swing = entity.swordControl.swordSwing
  const heavy = heavyPhase(entity)
  const stagger = staggered(entity)
  // A heavy holds fire from its first tell until it connects. A whiff keeps it held through the whiff lock.
  const fire = !attacksBlocked(entity) && !guarding(entity) && !heavy
    && !(swing?.heavy && !swing.struck.length)
  const recovery = entity.defense.recovery
  const reacting = tick < recovery.until && tick < techOpensAt(entity)
  const down = knockedDown(entity)
  const open = exposed(entity)
  const dash = down ? canGetUp(entity) : !stagger && !committed && !reacting && !open
  // A whiff carries its speed: the heavy's recovery still holds the dash, but not the thrust.
  const movement = whiffCarrying(entity) ? undefined : committed === 'heavy' ? pilotAttackMovement.heavy
    : committed === 'parry' || guarding(entity) || open ? pilotAttackMovement.parry
      : entity.look.aim.ads ? pilotAttackMovement.sights : undefined
  return {
    fire: fire && !down, dash,
    thrust: down ? 0 : Math.min(movement?.thrust ?? 1, stagger ? parryTuning.staggerSteering : 1),
    lateral: movement?.lateral ?? 1,
    jetsCut: stagger || down,
  }
}

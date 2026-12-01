import { disposeMotor } from '../movement/motor'
import { createDummy, stepPracticeTargets, Dummy, type TargetDefinition } from './practice'
import { advanceProjectiles } from './projectiles'
import { clearBufferedInput, createPilot, type Pilot, type PilotOptions } from './combatant'
import { movePilot, resolvePilot } from './motion'
import { collectMelee, resolveMelee } from './weapons'
import type { ArenaInput, CombatEventRecord } from './combat-input'
import type { CombatPose, CombatTarget, StructureTarget } from './hitboxes'
import type RAPIER from '@dimforge/rapier3d-compat'
import { createStage, type StageSolid } from '../physics/stage'
import type { AbilityProjectile, BouncePad, EasyCastTarget, GravityField } from './abilities'
import type { MechProjectile, PilotProjectile } from './pilot'
import type { Vec3 } from '../movement/math'
import type { SecondaryWeapon } from '../../content/weapons/pilot'
import { combatTuning, type Damage } from './rules'

// Indexed by the launcher's ID. A reflection changes damage ownership while the
// projectile retains its launch identity, tick order and wire ID.
interface Projectiles {
  launcher: PilotProjectile[]
  ability: AbilityProjectile[]
  mech: MechProjectile[]
}

export interface CombatPolicy {
  allowsDamage(source: string, target: string): boolean
  respawn(id: string): { spawn: Vec3; yaw: number } | undefined
  respawnTime: number
  rewind(source: string, target: Pilot): CombatPose | undefined
  damaged(damage: Damage, amount: number): void
  killed(target: CombatTarget, damage: Damage): void
  dropWeapon(pilot: Pilot, weapon: SecondaryWeapon): void
}

const practicePolicy: CombatPolicy = {
  allowsDamage: () => true, respawn: () => undefined, respawnTime: combatTuning.respawnTime,
  rewind: () => undefined, damaged() {}, killed() {}, dropWeapon() {},
}

export interface CombatWorld {
  readonly policy: CombatPolicy
  readonly terrain: RAPIER.World
  readonly pilots: Map<string, Pilot>
  readonly dummies: Map<string, Dummy>
  readonly projectiles: Map<string, Projectiles>
  readonly structures: Map<string, StructureTarget>
  readonly events: CombatEventRecord[]
  readonly authoritative: boolean
  tick: number
  observed: readonly { pad?: BouncePad; field?: GravityField; aimTarget?: EasyCastTarget }[]
}

export function createCombatWorld(solids: readonly StageSolid[], options: {
  policy?: CombatPolicy
  authoritative?: boolean
  targets?: readonly TargetDefinition[]
} = {}): CombatWorld {
  return {
    policy: options.policy ?? practicePolicy, terrain: createStage(solids), authoritative: options.authoritative ?? false, tick: 0,
    pilots: new Map(), projectiles: new Map(), structures: new Map(), events: [],
    dummies: new Map(options.targets?.map(target => [target.id, createDummy(target)])),
    observed: [],
  }
}

export function spawnPilot(world: CombatWorld, spawn: Vec3, options?: PilotOptions) {
  const pilot = createPilot(world, spawn, options)
  world.pilots.set(pilot.id, pilot)
  return pilot
}

export function removePilot(world: CombatWorld, id: string) {
  const pilot = world.pilots.get(id)
  if (!pilot) return
  disposeMotor(pilot.movement)
  world.pilots.delete(id)
  world.projectiles.delete(id)
}

export function disposeCombatWorld(world: CombatWorld) {
  world.terrain.free()
  world.pilots.clear()
  world.projectiles.clear()
  world.structures.clear()
  world.dummies.clear()
  world.events.length = 0
}

export function projectilesFor({ world, id }: Pilot) {
  return world.projectiles.get(id)!
}

export interface CombatTurn { pilot: Pilot; input: ArenaInput & { active?: boolean } }

export function stepCombat(world: CombatWorld, turns: readonly CombatTurn[], active = true, rotate = world.authoritative) {
  world.tick++
  if (!active) return
  stepPracticeTargets(world)
  const ready = turns.filter(({ pilot, input }) => {
    if (input.active === false) clearBufferedInput(pilot)
    return movePilot(pilot, input)
  })
  // Move everyone first, then capture all melee contacts before a hit can change a pose or guard.
  if (rotate && ready.length > 1) ready.push(...ready.splice(0, world.tick % ready.length))
  const melee = ready.map(({ pilot }) => collectMelee(pilot))
  for (const contact of melee) if (contact) resolveMelee(contact)
  for (const { pilot, input } of ready) resolvePilot(pilot, input.combat)
  for (const { pilot } of turns) advanceProjectiles(pilot)
}

export function stepPilot(pilot: Pilot, input: ArenaInput) {
  stepCombat(pilot.world, [{ pilot, input }])
}

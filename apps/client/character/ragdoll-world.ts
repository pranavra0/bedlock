import type RAPIER from '@dimforge/rapier3d-compat'
import type { Breakable } from '../../../packages/content/maps/failures'
import { salvageDeck } from '../../../packages/content/maps/salvage'
import type { FractureState } from '../../../packages/shared/combat/fracture'
import type { SalvagePose } from '../../../packages/shared/combat/salvage'
import { addStageCollider, createStage, removeStageCollider, type StageSolid, type StageSource } from '../../../packages/shared/physics/stage'
import { carveStage, sameHoles, type TerrainHole } from '../../../packages/shared/physics/holes'

const stepSize = 1 / 60

/** One client-only physics world shared by every pilot presentation. */
export class RagdollWorld {
  readonly world: RAPIER.World
  private accumulator = 0
  private readonly fallen = new Set<Breakable>()
  private salvage?: RAPIER.Collider
  private holes: TerrainHole[] = []

  constructor(solids: StageSource, private readonly breakables: readonly Breakable[] = []) {
    this.world = createStage(solids)
    this.world.gravity = { x: 0, y: -9.81, z: 0 }
    this.world.timestep = stepSize
    this.world.numSolverIterations = 8
    this.world.maxCcdSubsteps = 4
  }

  /** Bodies fall through the shafts orbital strikes burn. */
  carve(solids: readonly StageSolid[], holes: readonly TerrainHole[]) {
    if (sameHoles(this.holes, holes)) return
    this.holes = holes.map(hole => ({ ...hole }))
    carveStage(this.world, solids, this.holes)
  }

  step(elapsed: number, fractures?: readonly FractureState[], salvage?: SalvagePose) {
    for (const [index, part] of this.breakables.entries()) {
      const collapsed = fractures?.[index]?.fallen ?? false
      if (collapsed === this.fallen.has(part)) continue
      if (collapsed) {
        this.fallen.add(part)
        removeStageCollider(this.world, part.intact)
        for (const solid of part.wreck) addStageCollider(this.world, solid)
      } else {
        this.fallen.delete(part)
        for (const solid of part.wreck) removeStageCollider(this.world, solid)
        addStageCollider(this.world, part.intact)
      }
    }
    if (salvage) {
      this.salvage ??= addStageCollider(this.world, salvageDeck)
      this.salvage.setTranslation(salvage.position)
      this.salvage.setRotation({ x: 0, y: Math.sin(salvage.yaw / 2), z: 0, w: Math.cos(salvage.yaw / 2) })
    } else if (this.salvage) {
      removeStageCollider(this.world, salvageDeck)
      this.salvage = undefined
    }

    this.accumulator = Math.min(this.accumulator + elapsed, stepSize * 6)
    while (this.accumulator >= stepSize) {
      this.world.step()
      this.accumulator -= stepSize
    }
  }
}

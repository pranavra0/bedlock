import type { EquippableAbility } from '../../../packages/content/abilities/pilot'
import type { SecondaryWeapon } from '../../../packages/content/weapons/pilot'
import type { ArenaInput, CombatEvent } from '../../../packages/shared/combat/combat-input'
import type { FractureState } from '../../../packages/shared/combat/fracture'
import type { OperatorState } from '../../../packages/shared/match/protocol'
import type { Vec3 } from '../../../packages/shared/movement/math'

export interface CaptureSetup {
  mode?: 'menu' | 'practice'
  seed: number
  bots: number
  spawn: Vec3
  yaw: number
  abilities: EquippableAbility[]
  secondary: SecondaryWeapon
  seats?: Vec3[]
  mech?: boolean
}

export interface CaptureFrame {
  input?: ArenaInput
  eye?: Vec3
  focus?: Vec3
  finishGpu?: boolean
  elapsedMs?: number
  fixture?: 'collapse' | 'deaths'
}

export interface CaptureReport {
  actors: readonly OperatorState[]
  fractures: readonly FractureState[]
  events: CombatEvent[]
  tick: number
  simulationMs: number
  presentationMs: number
  renderMs: number
  draws: number
  triangles: number
}

declare global {
  interface Window {
    bedlockCapture?: {
      start(setup: CaptureSetup): void
      frame(frame?: CaptureFrame): CaptureReport
    }
  }
}

import type { Vec3 } from '../../shared/movement/math'

export interface ObjectiveSite {
  name: string
  position: Vec3
  radius: number
  reward: number
  rest: number
  action: { kind: 'carry'; goal: Vec3; destination: string; returnAfter: number }
    | { kind: 'hold'; seconds: number; visibility: number }
}

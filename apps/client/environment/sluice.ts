import { Quaternion, Vector3, type Group, type Scene } from 'three'
import { sluiceSolids } from '../../../packages/content/maps/sluice'
import { addStageSolid } from './architecture'
import type { EnvironmentKit } from './kit'
import { placeModules } from './modules'
import type { Quality } from './palette'
import { plantSluice } from './planting'
import { buildSluiceSetting } from './spillway'

function dressTransfer(kit: EnvironmentKit) {
  const bridge = kit.frame(0, 0, 0)
  for (const side of [-1, 1]) {
    const face = -12 + side * 5
    bridge.stroke([[-41, 7.25, face], [40, 7.25, face]], .91)
    bridge.stroke([[-40.8, 8.19, face], [39.8, 8.19, face]], .66)
    bridge.part('recess', [-0.5, 7.77, face + side * .013], [80.5, .70, .028])
    bridge.part('steel', [-0.5, 7.46, face + side * .025], [80.7, .19, .044])
    bridge.part('trim', [-0.5, 8.26, face + side * .019], [80.7, .13, .036])
    for (const x of [-36, -31, -25, -12, 1, 13, 25, 33, 38]) {
      bridge.part('concrete', [x, 7.9, face + side * .037], [.31, .91, .065])
      bridge.part('hazard', [x + 1.02, 7.76, face + side * .034], [1.4, .20, .06])
    }
    bridge.part('lane', [-0.5, 8.509, -12 + side * 3.58], [80.35, .006, .11])
    bridge.part('facade', [5.0 + side * 2.55, -4.990, -13.05], [.17, .006, 35.2])
    for (const [x, z] of [[-31, -12], [34, -12]]) {
      bridge.part('recess', [x + side * .89, 1.65, z + side * 2.414], [.24, 10.1, .022])
      bridge.part('trim', [x, 6.94, z + side * 2.418], [3.44, .39, .030])
      bridge.stroke([[x - 1.7, 6.72, z + side * 2.4], [x + 1.7, 6.72, z + side * 2.4]], .66)
      const corner = x + side * 1.75
      for (const dz of [-2.4, 2.4]) bridge.stroke([[corner, -4.7, z + dz], [corner, 7.24, z + dz]], .57)
    }
  }
  for (const x of [-37, -26, -15, -4, 7, 18, 29, 38]) {
    bridge.part('concrete', [x, 7.239, -12], [.36, .034, 9.87])
  }
  for (const z of [-15.28, -12.35, -9.45]) {
    bridge.part('recess', [-.50, 7.218, z], [80.5, .065, .28])
    bridge.part('steel', [-.5, 7.186, z + .16], [80.5, .043, .045])
  }
  // Drain lid and shallow inlaid expansion joints in the dry channel.
  for (const z of [-27.0, -22.6, -18.2, -13.8, -9.4, -5.0, -.6, 3.8]) {
    bridge.part('steel', [5.05, -4.996, z], [1.18, .010, .59])
    for (const offset of [-.18, 0, .18]) {
      bridge.part('recess', [5.05, -4.983, z + offset], [1.07, .008, .047])
    }
  }
}

function dressIntake(kit: EnvironmentKit) {
  const gate = kit.frame(0, 0, 0)
  for (const z of [-44.75, -39.25]) gate.stroke([[34.25, 19.6, z], [58.25, 19.6, z]], .77)
  gate.part('recess', [56.48, 12.8, -38.988], [1.62, 15.5, .028])
  gate.part('steel', [56.48, 11.5, -38.966], [.74, 17.7, .028])
  gate.part('hazard', [36.0, 13.3, -39.486], [1.8, 10.6, .027])
  gate.part('recess', [36.0, 12.6, -39.467], [.68, 12.2, .028])
  for (const x of [35.3, 36.7, 55.85, 57.15]) {
    gate.part('trim', [x, 8.9, x > 50 ? -38.96 : -39.46], [.102, 16.2, .029])
  }
  for (const y of [3.65, 9.35, 15.05]) {
    gate.part('facade', [56.5, y, -38.968], [2.97, .42, .051])
    gate.part('concrete', [36, y, -39.461], [3.47, .41, .052])
  }
  for (const z of [-44.765, -39.235]) {
    gate.part('hazard', [46.25, 20.67, z], [23.77, .89, .028])
    for (const x of [36.5, 39.7, 42.9, 46.1, 49.3, 52.5, 55.7]) {
      gate.part('recess', [x, 20.67, z < -42 ? z - .018 : z + .018], [2.02, .28, .018])
    }
  }
}

function dressRunways(kit: EnvironmentKit) {
  const pavement = kit.frame(0, 0, 0)
  for (const side of [-1, 1]) {
    pavement.part('lane', [19 + side * 5.32, .008, 48.5], [.16, .01, 10.8])
    pavement.part('facade', [19 + side * 5.71, .009, 48.5], [.20, .01, 10.8])
    for (const z of [47.7, 50.6]) {
      const chevron = kit.frame(19 + side * .88, .008, z,
        new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), side * .36))
      chevron.part('lane', [0, 0, 0], [1.94, .008, .27])
    }
  }
  for (const x of [-47, 48]) {
    for (const dx of [-4.25, 4.25]) {
      pavement.part('lane', [x + dx, .008, 32.3], [.11, .007, 8.8])
      pavement.part('lane', [x + dx, .008, 40.7], [.11, .007, 3.1])
    }
  }
  for (const [x, y, z, width] of [[-34, 3.401, 33, 10.75], [17, 2.801, -54, 10.75], [-10, -2.099, -1, 9.78]]) {
    for (const side of [-1, 1]) {
      pavement.part('hazard', [x + side * (width * .43), y + .010, z], [.68, .019, 1.73])
    }
  }
}

export function buildSluice(kit: EnvironmentKit, gate: Group | undefined, tier: Quality) {
  for (const solid of sluiceSolids) addStageSolid(kit, solid, !gate)
  if (!gate) return false
  dressTransfer(kit)
  dressIntake(kit)
  dressRunways(kit)
  buildSluiceSetting(kit, gate)
  plantSluice(kit, tier === 'low')
  return true
}

export function addSluiceModules(scene: Scene) {
  placeModules(scene, 'support', [-36, -26, 26, 34].flatMap(x => [-16.2, -7.8]
    .map(z => [x, 7.70, z, 0.8, 0.9, 0.8, 0, -Math.PI / 2] as const)))
}

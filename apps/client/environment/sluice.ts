import { sluiceFailures } from '../../../packages/content/maps/failures'
import { Quaternion, Vector3, type Scene } from 'three'
import { sluiceIntakeSolids, sluiceSolids } from '../../../packages/content/maps/sluice'
import { addStageSolid } from './architecture'
import type { EnvironmentKit } from './kit'
import { placeModules } from './modules'
import type { Quality } from './palette'
import { plantSluice } from './planting'
import { buildPressureWorks, buildSluiceSetting } from './spillway'
import type { StageBuild } from './stage'
import { addSluiceSteam } from './steam'

function dressTransfer(kit: EnvironmentKit) {
  const bridge = kit.frame(0, 0, 0)
  for (const side of [-1, 1]) {
    bridge.part('facade', [5.0 + side * 2.55, -4.990, -13.05], [.17, .006, 35.2])
    for (const [x, z] of [[-31, -12], [34, -12]]) {
      bridge.part('recess', [x + side * .89, 1.65, z + side * 2.414], [.24, 10.1, .022])
      bridge.part('trim', [x, 6.94, z + side * 2.418], [3.44, .39, .030])
      bridge.stroke([[x - 1.7, 6.72, z + side * 2.4], [x + 1.7, 6.72, z + side * 2.4]], .66)
      const corner = x + side * 1.75
      for (const dz of [-2.4, 2.4]) bridge.stroke([[corner, -4.7, z + dz], [corner, 7.24, z + dz]], .57)
    }
  }
  // Drain lid and shallow inlaid expansion joints in the dry channel.
  for (const z of [-27.0, -22.6, -18.2, -13.8, -9.4, -5.0, -.6, 3.8]) {
    bridge.part('steel', [5.05, -4.996, z], [1.18, .010, .59])
    for (const offset of [-.18, 0, .18]) {
      bridge.part('recess', [5.05, -4.983, z + offset], [1.07, .008, .047])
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

export function buildSluice(kit: EnvironmentKit, dressed: boolean, tier: Quality) {
  for (const solid of sluiceSolids) {
    if (sluiceFailures.some(part => part.intact === solid)) continue
    const appearance = !dressed ? 'graybox' : sluiceIntakeSolids.has(solid) ? 'plain' : 'standard'
    addStageSolid(kit, solid, appearance)
  }
  if (!dressed) return false
  dressTransfer(kit)
  dressRunways(kit)
  buildSluiceSetting(kit)
  buildPressureWorks(kit)
  plantSluice(kit, tier === 'low')
  return true
}

export function addSluiceModules(scene: Scene) {
  placeModules(scene, 'support', [-36, -26, 26, 34].flatMap(x => [-16.2, -7.8]
    .map(z => [x, 7.70, z, 0.8, 0.9, 0.8, 0, -Math.PI / 2] as const)))
}

export function sluiceStage(dressed: boolean): StageBuild {
  return (kit, tier) => buildSluice(kit, dressed, tier)
    ? (root, materials) => addSluiceSteam(root, materials, tier) : undefined
}

import type { Scene } from 'three'
import { sluiceSolids } from '../../../packages/content/maps/sluice'
import { addStageSolid } from './architecture'
import type { EnvironmentKit } from './kit'
import { placeModules } from './modules'

export function buildSluice(kit: EnvironmentKit, graybox: boolean) {
  for (const solid of sluiceSolids) addStageSolid(kit, solid, graybox)
  if (graybox) return

  const basin = kit.frame(0, 0, 0)
  for (const side of [-1, 1]) {
    basin.part('lane', [19 + side * 5.32, 0.008, 48.5], [0.16, 0.01, 10.8])
    basin.part('facade', [5 + side * 0.9, -4.991, -12.9], [0.18, 0.01, 34])
    basin.part('recess', [-0.5, 7.62, -12 + side * 4.98], [80.8, 0.14, 0.06])
  }
  // Paint the gate's old counterweight guides on the solid legs.
  basin.part('recess', [56.48, 12.8, -38.988], [1.62, 15.5, 0.028])
  basin.part('hazard', [36, 14, -39.488], [1.32, 9, 0.028])
}

export function addSluiceModules(scene: Scene) {
  placeModules(scene, 'support', [-36, -26, 26, 34].flatMap(x => [-16.2, -7.8]
    .map(z => [x, 7.70, z, 0.8, 0.9, 0.8, 0, -Math.PI / 2] as const)))
}

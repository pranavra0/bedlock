import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, TorusGeometry, type Object3D } from 'three'
import { pilotRigs, type Rig } from '../../packages/content/rigs/pilot'
import { CelMaterial } from './environment/materials'

const ink = new CelMaterial({ color: 0x231d3d })
const materials = new Map<Rig, CelMaterial>()
const material = (rig: Rig) => {
  let made = materials.get(rig)
  if (!made) materials.set(rig, made = new CelMaterial({ color: pilotRigs[rig].color }))
  return made
}

const wing = new BoxGeometry(0.9, 0.035, 0.32)
const ring = new TorusGeometry(0.34, 0.045, 8, 28)
const spool = new CylinderGeometry(0.13, 0.13, 0.26, 14)
const hook = new ConeGeometry(0.06, 0.2, 6)
const thruster = new CylinderGeometry(0.17, 0.11, 0.62, 14)
const bell = new ConeGeometry(0.22, 0.26, 14, 1, true)
const strut = new BoxGeometry(0.05, 0.05, 0.18)

/**
 * Each rig reads from across the map by its outline on the pilot's back:
 * Kite's swept wings, Anchor's gyro ring, Tether's spool and hook, Comet's single big thruster.
 * Mounted in body space: +z is behind the pilot, y is up from the feet.
 */
function build(rig: Rig): Object3D {
  const group = new Group()
  const color = material(rig)
  switch (rig) {
    case 'kite':
      for (const side of [-1, 1]) {
        const panel = new Mesh(wing, color)
        panel.position.set(side * 0.48, 0.05, 0.05)
        panel.rotation.set(0.2, side * -0.45, side * 0.32)
        const edge = new Mesh(strut, ink)
        edge.scale.set(1, 1, 3.5)
        edge.position.set(side * 0.2, 0.04, 0)
        edge.rotation.y = side * -0.45
        group.add(panel, edge)
      }
      break
    case 'anchor': {
      const gyro = new Mesh(ring, color)
      const inner = new Mesh(ring, ink)
      inner.scale.setScalar(0.55)
      inner.rotation.y = Math.PI / 2
      group.add(gyro, inner)
      group.position.z = 0.1
      break
    }
    case 'tether': {
      const drum = new Mesh(spool, color)
      drum.rotation.z = Math.PI / 2
      const tip = new Mesh(hook, ink)
      tip.position.set(0.24, 0.18, -0.02)
      tip.rotation.z = -0.6
      const arm = new Mesh(strut, ink)
      arm.scale.set(1, 4, 1)
      arm.position.set(0.17, 0.08, 0)
      arm.rotation.z = -0.6
      group.add(drum, arm, tip)
      break
    }
    case 'comet': {
      const body = new Mesh(thruster, color)
      body.rotation.x = 0.25
      const nozzle = new Mesh(bell, ink)
      nozzle.position.y = -0.4
      nozzle.rotation.x = Math.PI + 0.25
      nozzle.position.z = 0.1
      group.add(body, nozzle)
      break
    }
  }
  return group
}

/** The rig mounted on a pilot's back. Changes only when the rig does. */
export class RigSilhouette {
  private rig?: Rig
  private model?: Object3D
  constructor(private readonly mount: Object3D) {}

  set(rig: Rig | undefined) {
    if (rig === this.rig) return
    this.rig = rig
    this.model?.removeFromParent()
    this.model = rig && build(rig)
    if (this.model) this.mount.add(this.model)
  }
}

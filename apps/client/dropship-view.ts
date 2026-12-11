import { AdditiveBlending, CylinderGeometry, DoubleSide, Group, MathUtils, Mesh, ShaderMaterial, SkinnedMesh,
  type Object3D } from 'three'
import { supplyFlight, type CrateSize, type SupplyDelivery } from '../../packages/shared/match/ffa'
import { fitModel, model } from './assets/models'

const engines = ['engine_FL', 'engine_FR', 'engine_RL', 'engine_RR']
const airframeScale = [0.86, 0.77, 0.48] as const
// The capsule clears the end of the fully extended ramp here.
const rampLip = [0, 0.88, -14.1] as const
const plumeShape = new CylinderGeometry(0.64, 0.025, 1, 12, 1, true)
plumeShape.translate(0, -0.5, 0)
plumeShape.rotateX(Math.PI / 2)
const plumeMaterial = new ShaderMaterial({
  side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
  forceSinglePass: true, toneMapped: false,
  vertexShader: /* glsl */ `
    varying vec3 vNormal, vEye;
    varying float vLength;
    void main() {
      vec4 view = modelViewMatrix * vec4(position, 1.0);
      vNormal = normalMatrix * normal;
      vEye = -view.xyz;
      vLength = -position.z;
      gl_Position = projectionMatrix * view;
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vNormal, vEye;
    varying float vLength;
    void main() {
      float depth = length(vEye);
      float face = abs(dot(normalize(vNormal), normalize(vEye)));
      float core = smoothstep(.62, .99, face) * (1.0 - smoothstep(.06, .56, vLength));
      vec3 flame = mix(vec3(.12, .42, 1.0), vec3(1.0, .93, .71), core);
      float alpha = smoothstep(.02, .75, face) * (1.0 - smoothstep(.12, .98, vLength))
        * (1.0 - smoothstep(90.0, 260.0, depth));
      gl_FragColor = vec4(flame, alpha * (gl_FrontFacing ? .73 : .23));
      #include <colorspace_fragment>
    }
  `,
})

/** Kenney Platformer Kit crates, oversized to read across the island: the item crate, and the banded strong one for a big crate. */
export function crateModel(size: CrateSize) {
  const crates = model('crates')
  crates.getObjectByName(size === 'big' ? 'crate-item-mesh' : 'crate-item-strong-mesh')?.removeFromParent()
  return fitModel(crates, size === 'big' ? 3.2 : 2)
}

export function supplyCapsuleModel() {
  const shell = fitModel(model('capsule'), 1.31)
  shell.scale.x *= 1.20
  shell.scale.z *= 1.20
  return shell
}

export class DropshipView {
  readonly root = new Group()
  private readonly hull = new Group()
  private readonly cargo = supplyCapsuleModel()
  private readonly ramp: Object3D
  private readonly pods: { pod: Object3D; plume: Mesh }[]
  private time: number

  constructor(delivery: SupplyDelivery) {
    this.time = delivery.time
    const ship = model('supply-dropship', true)
    ship.scale.set(...airframeScale)
    ship.position.set(-rampLip[0] * airframeScale[0], -rampLip[1] * airframeScale[1], -rampLip[2] * airframeScale[2])
    this.ramp = ship.getObjectByName('ramp')!
    this.pods = engines.map(name => {
      const pod = ship.getObjectByName(name)!
      const plume = new Mesh(plumeShape, plumeMaterial)
      plume.position.z = -2.18
      pod.add(plume)
      return { pod, plume }
    })
    this.hull.add(ship, this.cargo)
    this.root.add(this.hull)
    this.root.rotation.y = delivery.release.x > 0 ? -1.72 : 1.42
  }

  dispose() {
    this.root.removeFromParent()
    this.root.traverse(node => { if (node instanceof SkinnedMesh) node.skeleton.dispose() })
  }

  update(delivery: SupplyDelivery, realtime: number, advance: number, elapsed: number) {
    this.time = MathUtils.clamp(MathUtils.damp(this.time + advance, delivery.time, 14, elapsed),
      delivery.time - 0.05, delivery.time + 0.05)
    const t = delivery.released ? Math.max(0, this.time) : this.time
    const approach = MathUtils.clamp((-t - 0.76) / Math.max(0.01, delivery.approach - 0.76), 0, 1)
    const departure = MathUtils.clamp((t - 0.24) / (supplyFlight.departure - 0.24), 0, 1)
    const glide = approach ** 2
    const lift = departure ** 1.5
    const travel = -170 * glide + 274 * lift
    const hover = Math.sin(t * 6.8) * 0.10 * (1 - approach) * (1 - departure)
    const yaw = this.root.rotation.y
    this.root.position.set(delivery.release.x + Math.sin(yaw) * travel, delivery.release.y + 45 * glide + 69 * lift + hover,
      delivery.release.z + Math.cos(yaw) * travel)
    this.hull.rotation.x = glide * 0.14 - MathUtils.smoothstep(departure, 0, 0.34) * 0.17
    this.hull.rotation.z = Math.sin(t * 4.6) * 0.018 * (1 - approach) - Math.sin(yaw) * 0.11 * approach

    const open = MathUtils.smoothstep(t, -0.96, -0.31) * (1 - MathUtils.smoothstep(t, 0.30, 1.08))
    this.ramp.rotation.x = -open * 1.90
    const roll = MathUtils.smoothstep(t, -0.64, 0) * (1 - MathUtils.smoothstep(t, 0.04, 0.46))
    this.cargo.visible = !delivery.released
    this.cargo.position.set(0, (1 - roll) * 0.46, (1 - roll) * 2.8)
    const tilt = MathUtils.smoothstep(approach, 0, 0.8) + MathUtils.smoothstep(departure, 0, 0.65)
    for (const [index, { pod, plume }] of this.pods.entries()) {
      pod.rotation.x = -Math.PI / 2 + 0.90 * tilt
      const pulse = Math.sin(realtime * 0.043 + index * 2.3) * 0.20 + Math.sin(realtime * 0.017) * 0.11
      plume.scale.z = 6.3 + 2.9 * tilt + pulse
    }
  }
}

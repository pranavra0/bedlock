import {
  Color, CylinderGeometry, DynamicDrawUsage, InstancedMesh, MathUtils, Matrix4, MeshBasicMaterial, Quaternion,
  Vector3, type Scene,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { TICK } from '../../packages/shared/movement/tuning'

const segments = 24
const partsPerGrapple = segments + 8
const up = new Vector3(0, 1, 0)
const cableDark = new Color(0x214656)
const cableLight = new Color(pilotAbilities.grapple.color)
const spark = new Color(0xe2f9ff)

export type GrappleOrigin = (id: string, target: Vector3) => Vector3 | undefined

export class GrappleView {
  readonly mesh = new InstancedMesh(new CylinderGeometry(1, 1, 1, 8),
    new MeshBasicMaterial({ toneMapped: false }), partsPerGrapple * 16)
  private readonly from = new Vector3()
  private readonly tip = new Vector3()
  private readonly normal = new Vector3()
  private readonly left = new Vector3()
  private readonly right = new Vector3()
  private readonly start = new Vector3()
  private readonly end = new Vector3()
  private readonly axis = new Vector3()
  private readonly center = new Vector3()
  private readonly size = new Vector3()
  private readonly rotation = new Quaternion()
  private readonly matrix = new Matrix4()
  private readonly tint = new Color()
  private count = 0

  constructor(scene: Scene, private readonly origin: GrappleOrigin) {
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.setColorAt(0, cableLight)
    this.mesh.instanceColor!.setUsage(DynamicDrawUsage)
    scene.add(this.mesh)
  }

  draw(actor: PilotViewState, tick: number) {
    const grapple = actor.grapple
    if (!grapple || this.count + partsPerGrapple > this.mesh.instanceMatrix.count) return
    const from = this.origin(actor.id, this.from)
    if (!from) return
    const distance = this.center.copy(actor.position).addScaledVector(up, actor.height * 0.74).distanceTo(grapple.point)
    const age = Math.max(0, (tick - grapple.startedAt) * TICK)
    const flight = MathUtils.clamp(age / MathUtils.clamp(distance / 225, 0.045, 0.14), 0, 1)
    const taut = MathUtils.clamp((distance - grapple.restLength) / 4, 0, 1)
    const slack = flight * MathUtils.clamp((grapple.restLength - distance) * 0.29, 0, 2.3)
    const normal = this.normal.copy(grapple.normal)
    const tip = this.tip.copy(grapple.point).addScaledVector(normal, 0.18).lerp(from, 1 - flight)

    this.start.copy(from)
    for (let i = 1; i <= segments; i++) {
      const t = i / segments
      this.end.lerpVectors(from, tip, t)
      this.end.y -= slack * 4 * t * (1 - t)
      const travelingPulse = Math.pow(Math.max(0, Math.cos(t * 19 - age * 21)), 9)
      this.tint.copy(cableDark).lerp(cableLight, 0.28 + taut * 0.33 + travelingPulse * 0.3)
      this.link(this.start, this.end, 0.034 + taut * 0.012, this.tint)
      this.start.copy(this.end)
    }

    if (flight < 1) normal.subVectors(from, tip).normalize()
    this.left.crossVectors(Math.abs(normal.y) > 0.85 ? this.right.set(1, 0, 0) : up, normal).normalize()
    this.right.crossVectors(normal, this.left)
    this.link(this.start.copy(tip).addScaledVector(normal, -0.12), this.end.copy(tip).addScaledVector(normal, 0.17), 0.13, cableDark)
    this.link(this.start.copy(tip), this.end.copy(tip).addScaledVector(normal, 0.07), 0.143, spark)
    for (let jaw = 0; jaw < 3; jaw++) {
      const angle = jaw * Math.PI * 2 / 3
      const x = Math.cos(angle), y = Math.sin(angle)
      const elbow = this.end.copy(tip).addScaledVector(this.left, 0.27 * x).addScaledVector(this.right, 0.27 * y)
      this.link(this.start.copy(tip).addScaledVector(normal, 0.09), elbow, 0.056, cableDark)
      this.link(elbow, this.start.copy(tip).addScaledVector(this.left, 0.19 * x)
        .addScaledVector(this.right, 0.19 * y).addScaledVector(normal, -0.2), 0.037, cableLight)
    }
  }

  finishFrame() {
    this.mesh.count = this.count
    if (this.count) {
      this.mesh.instanceMatrix.needsUpdate = true
      this.mesh.instanceColor!.needsUpdate = true
    }
    this.count = 0
  }

  private link(from: Vector3, to: Vector3, radius: number, tint: Color) {
    const axis = this.axis.subVectors(to, from)
    const length = axis.length()
    if (length < 0.001) return
    this.rotation.setFromUnitVectors(up, axis.divideScalar(length))
    this.matrix.compose(this.center.lerpVectors(from, to, 0.5), this.rotation, this.size.set(radius, length + 0.013, radius))
    this.mesh.setMatrixAt(this.count, this.matrix)
    this.mesh.setColorAt(this.count++, tint)
  }
}

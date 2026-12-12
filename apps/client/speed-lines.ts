import {
  InstancedMesh, MathUtils, MeshBasicMaterial, Object3D, OctahedronGeometry, Vector3,
  type PerspectiveCamera, type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'

export class SpeedLines {
  private readonly canvas = document.createElement('canvas')
  private readonly g = this.canvas.getContext('2d')!
  private readonly direction = new Vector3()
  private redraw = 0

  private readonly streaks = new InstancedMesh(new OctahedronGeometry(1),
    new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }), 32)
  private readonly axis = new Vector3(0, 0, 1)
  private readonly streak = new Object3D()
  private cursor = 0
  private distance = 0

  constructor(view: HTMLElement, scene: Scene) {
    this.streaks.frustumCulled = false
    this.streaks.count = 0
    scene.add(this.streaks)
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' })
    this.canvas.setAttribute('aria-hidden', 'true')
    view.after(this.canvas)
  }

  update(strength: number, elapsed: number, camera: PerspectiveCamera, velocity: Vec3) {
    this.worldStreaks(strength, elapsed, camera, velocity)
    this.redraw -= elapsed
    if (this.redraw > 0) return
    this.redraw = 1 / 30
    const { canvas, g } = this
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
    g.clearRect(0, 0, width, height)
    if (strength < 0.03) return

    // Project in the rolled view. Bound the vanishing point for sideways and reverse travel.
    camera.updateMatrixWorld()
    const v = this.direction.copy(velocity).transformDirection(camera.matrixWorldInverse)
    const focal = height * 0.5 * camera.projectionMatrix.elements[5] / Math.max(0.2, -v.z)
    const cx = width / 2 + v.x * focal, cy = height / 2 - v.y * focal
    g.fillStyle = '#fff'
    for (let i = 0; i < 22 + 52 * strength; i++) {
      const horizontal = Math.random() < width / (width + height)
      const edge = Math.random() < 0.5 ? 0 : 1
      const x = width * (horizontal ? Math.random() : edge)
      const y = height * (horizontal ? edge : Math.random())
      const dx = cx - x, dy = cy - y
      // Only the trailing edges emit lines when the focus moves offscreen.
      if ((horizontal ? dy : dx) * (1 - 2 * edge) <= 0) continue
      const span = Math.hypot(dx, dy)
      const reach = Math.min(0.66, height * (0.03 + Math.random() ** 2 * 0.32 * strength) / span)
      const half = height * (0.0005 + Math.random() ** 3 * 0.004 * strength)
      g.globalAlpha = (0.15 + Math.random() * 0.55) * strength
      g.beginPath()
      g.moveTo(x + dx * reach, y + dy * reach)
      g.lineTo(x - dy * half / span, y + dx * half / span)
      g.lineTo(x + dy * half / span, y - dx * half / span)
      g.fill()
    }
    g.globalAlpha = 1
  }

  // Recycle by distance travelled. Placed streaks stay fixed until replaced.
  private worldStreaks(strength: number, elapsed: number, camera: PerspectiveCamera, velocity: Vec3) {
    const { streaks, streak, direction } = this
    const speed = direction.copy(velocity).length()
    streaks.material.opacity = 0.68 * strength * MathUtils.smoothstep(speed, 16, 40)
    if (streaks.material.opacity < 0.01) {
      this.cursor = this.distance = streaks.count = 0
      return
    }
    this.distance += speed * elapsed
    if (this.distance < 0.5) return
    streak.quaternion.setFromUnitVectors(this.axis, direction.normalize())
    const capacity = streaks.instanceMatrix.count
    this.distance = Math.min(this.distance, capacity * 0.5)
    while (this.distance >= 0.5) {
      this.distance -= 0.5
      const depth = 6 + Math.random() * 14
      const angle = Math.random() * Math.PI * 2
      const radius = depth * (0.48 + Math.random() * 0.72) / camera.projectionMatrix.elements[5]
      streak.position.set(Math.cos(angle) * radius * camera.aspect, Math.sin(angle) * radius, -depth)
        .applyQuaternion(camera.quaternion).add(camera.position)
      streak.scale.set(0.014, 0.014, 0.35 + Math.random() * strength)
      streak.updateMatrix()
      streaks.setMatrixAt(this.cursor, streak.matrix)
      streaks.count = Math.min(capacity, streaks.count + 1)
      this.cursor = (this.cursor + 1) % capacity
    }
    streaks.instanceMatrix.needsUpdate = true
  }
}

import {
  CylinderGeometry, Group, MathUtils, Mesh, PerspectiveCamera, TorusGeometry, Vector3, type Scene,
} from 'three'
import type { Appearance } from '../../packages/content/cosmetics/appearance'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import { vec, type Vec3 } from '../../packages/shared/movement/math'
import type { RagdollWorld } from './character/ragdoll-world'
import { cel, inked } from './character/outfit/paint'
import type { EditorFocus } from './pilot-editor'
import { Runner } from './rendering'

export function createMenuCamera() {
  const camera = new PerspectiveCamera(40, 1, 0.1, 400)
  camera.position.set(35, 26, 57)
  camera.lookAt(7, 12.5, -23)
  return camera
}

/** Where the menu looks from, and toward, over Sluice. */
const overlook = new Vector3(35, 26, 57)
const toward = new Vector3(7, 12.5, -23).sub(overlook).normalize()
/** The hover pad hangs in the sky between the overlook and the arena. */
const spot = overlook.clone().addScaledVector(toward, 7)

interface Framing { distance: number; height: number; target: number; lateral: number; turn: number }
const framings: Record<'home' | EditorFocus, Framing> = {
  home: { distance: 4.6, height: 1.45, target: 1.0, lateral: -0.9, turn: 0.35 },
  body: { distance: 3.6, height: 1.3, target: 1.0, lateral: -1.05, turn: 0.3 },
  face: { distance: 1.35, height: 1.78, target: 1.7, lateral: -0.3, turn: 0.12 },
  feet: { distance: 2.5, height: 0.75, target: 0.5, lateral: -0.75, turn: 0.45 },
  back: { distance: 3.4, height: 1.4, target: 1.1, lateral: -0.95, turn: Math.PI - 0.35 },
  gunbot: { distance: 2.1, height: 1.85, target: 1.65, lateral: -0.2, turn: 1.05 },
}

/**
 * The pilot on the front-end screens: standing on a hover pad above the
 * arena, idling with the gunbot, framed per page and slot. It owns its own
 * Runner, which is pure presentation and never enters a match.
 */
export class MenuStage {
  private runner: Runner
  private readonly pad = new Group()
  private framing: Framing = { ...framings.home }
  private goal: Framing = framings.home
  private active = true
  private spin = 0
  private dragging?: number
  private readonly pose = {
    height: pilotMovement.standingHeight, velocity: new Vector3(), grounded: true, boost: new Vector3(), plunging: false,
  }
  private readonly position: Vec3 = vec(spot.x, spot.y, spot.z)
  private readonly lookAt = new Vector3()
  private readonly sideways = new Vector3()

  constructor(private readonly scene: Scene, private readonly ragdollWorld: RagdollWorld, readonly camera: PerspectiveCamera,
    private appearance: Appearance, canvas: HTMLCanvasElement) {
    this.runner = new Runner(scene, ragdollWorld, true, false, appearance)
    const deck = inked(new Mesh(new CylinderGeometry(0.72, 0.6, 0.12, 28), cel(0x3b4350, 'gear')))
    deck.position.y = -0.06
    const rim = new Mesh(new TorusGeometry(0.7, 0.02, 6, 40), cel(0xdfa18e, 'gear'))
    rim.rotation.x = Math.PI / 2
    rim.position.y = 0.005
    this.pad.add(deck, rim)
    this.pad.position.copy(spot)
    scene.add(this.pad)
    canvas.addEventListener('pointerdown', event => {
      if (!this.active || this.goal === framings.home) return
      this.dragging = event.clientX
      canvas.setPointerCapture(event.pointerId)
    })
    canvas.addEventListener('pointermove', event => {
      if (this.dragging === undefined) return
      this.spin += (event.clientX - this.dragging) * 0.012
      this.dragging = event.clientX
    })
    const release = () => { this.dragging = undefined }
    canvas.addEventListener('pointerup', release)
    canvas.addEventListener('pointercancel', release)
  }

  setAppearance(appearance: Appearance) {
    if (appearance === this.appearance) return
    const bodyChanged = appearance.body !== this.appearance.body
    this.appearance = appearance
    if (bodyChanged || !this.runner.setAppearance(appearance)) {
      this.runner.dispose()
      this.runner = new Runner(this.scene, this.ragdollWorld, true, false, appearance)
    }
    this.runner.express('happy', 1.1)
  }

  /** Frames the pilot for a front-end page, or hides the stage. */
  show(active: boolean, focus: 'home' | EditorFocus = 'home') {
    this.active = active
    this.goal = framings[focus]
    if (focus === 'home') this.spin = 0
    this.pad.visible = active
    this.runner.visible(active)
  }

  update(elapsed: number) {
    if (!this.active) return
    const goal = this.goal
    for (const key of Object.keys(goal) as (keyof Framing)[]) {
      this.framing[key] = MathUtils.damp(this.framing[key], goal[key], 5, elapsed)
    }
    const { distance, height, target, lateral, turn } = this.framing
    // The camera sits back toward the overlook, the pilot turned three-quarters toward it.
    this.sideways.set(-toward.z, 0, toward.x).normalize()
    this.camera.position.copy(spot).addScaledVector(toward, -distance).setY(spot.y + height)
    this.lookAt.copy(spot).addScaledVector(this.sideways, lateral).setY(spot.y + target)
    this.camera.lookAt(this.lookAt)
    const facing = Math.atan2(toward.x, toward.z) + turn + this.spin
    this.runner.update(this.position, this.pose, facing, vec(-Math.sin(facing), 0, -Math.cos(facing)), elapsed, true, undefined,
      undefined, this.position, false, () => this.position)
  }
}

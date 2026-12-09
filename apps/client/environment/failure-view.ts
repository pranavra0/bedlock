import {
  BoxGeometry, Color, Group, InstancedMesh, MathUtils, MeshBasicMaterial,
  Object3D, Vector3, type Scene,
} from 'three'
import type { Breakable } from '../../../packages/content/maps/failures'
import type { FractureState } from '../../../packages/shared/combat/fracture'
import { TICK } from '../../../packages/shared/movement/tuning'
import { addStageSolid } from './architecture'
import { EnvironmentKit } from './kit'
import type { EnvironmentMaterials } from './materials'
import type { Quality } from './palette'

const amber = new Color(0xffaa51)
const steel = new Color(0x535966)
const dust = new Color(0x9f8272)
const box = new BoxGeometry()
const gritMaterial = new MeshBasicMaterial({ color: 0xffffff })
const shake = new Vector3()
const chipsPerPart = { low: 18, medium: 32, high: 54 }

export class FailureView {
  private readonly parts
  private readonly chips: InstancedMesh
  private readonly dummy = new Object3D()
  private readonly color = new Color()
  private readonly chipCount: number

  constructor(scene: Scene, materials: EnvironmentMaterials, tier: Quality, graybox: boolean,
    private readonly failures: readonly Breakable[]) {
    this.chipCount = chipsPerPart[tier]
    this.chips = new InstancedMesh(box, gritMaterial, this.chipCount * failures.length)
    this.chips.count = 0
    this.chips.frustumCulled = false
    scene.add(this.chips)
    this.parts = failures.map((part, index) => {
      const deck = new Group()
      const center = new Vector3().copy(part.bounds)
      const kit = new EnvironmentKit(deck, materials)
      addStageSolid(kit, part.intact, graybox ? 'graybox' : 'standard')
      const dress = kit.frame(center.x, center.y, center.z)
      const large = index < 2
      if (!graybox && large) {
        for (const side of [-1, 1]) {
          dress.part('steel', [0, -0.52, side * 4.94], [part.reach.x * 1.98, 0.58, 0.14])
          for (let x = -part.reach.x + 1.5; x < part.reach.x; x += 3) {
            dress.part('hazard', [x, -0.34, side * 5.01], [1.3, 0.32, 0.06])
          }
        }
      }
      kit.build({ bakeShadow: false, drawInk: false })
      // Reparent around the module's center so its fall has a readable rotation.
      const hinge = new Group()
      deck.position.copy(center).negate()
      hinge.position.copy(center)
      hinge.add(deck)

      const wreck = new Group()
      const wreckKit = new EnvironmentKit(wreck, materials)
      for (const piece of part.wreck) addStageSolid(wreckKit, piece, graybox ? 'graybox' : 'standard')
      wreckKit.build({ bakeShadow: false, drawInk: false })
      wreck.visible = false

      const marker = new Group()
      const lamps = new InstancedMesh(box, new MeshBasicMaterial({ color: 0xef925f }), large ? 14 : 4)
      lamps.frustumCulled = false
      const markers = large ? 7 : 2
      for (let i = 0; i < 2 * markers; i++) {
        const x = ((i % markers + 0.5) / markers * 2 - 1) * part.reach.x
        const z = (i < markers ? -1 : 1) * part.reach.z
        this.dummy.position.set(x, large ? 0.43 : 1.35, z)
        this.dummy.scale.set(0.52, 0.185, 0.3)
        this.dummy.updateMatrix()
        lamps.setMatrixAt(i, this.dummy.matrix)
      }
      marker.add(lamps)
      marker.visible = !graybox
      hinge.add(marker)
      scene.add(hinge, wreck)
      return { hinge, wreck, lamps, center, previous: undefined as FractureState | undefined, chipAt: -Infinity, seed: 0 }
    })
  }

  clearCues() {
    for (const part of this.parts) {
      part.previous = undefined
      part.chipAt = -Infinity
    }
  }

  update(states: readonly FractureState[] | undefined, tick: number, now: number,
    cue: (part: Breakable, index: number, state: FractureState) => void): void {
    let count = 0
    for (const [index, draw] of this.parts.entries()) {
      const def = this.failures[index]
      const state = states?.[index]
      const prev = draw.previous
      const time = state?.collapseAt ? (tick - state.collapseAt) * TICK : 0
      const unstable = Boolean(state?.collapseAt && !state.fallen)
      const fallen = Boolean(state?.fallen)
      if (prev && state && (!prev.collapseAt && unstable || !prev.fallen && fallen)) cue(def, index, state)
      if (prev && state && state.health < prev.health) {
        draw.chipAt = now
        draw.seed = state.health
      } else if (!state || prev?.fallen && !state.fallen) draw.chipAt = -Infinity
      draw.previous = state ? { ...state } : undefined
      draw.hinge.visible = !fallen || time < 0.88
      draw.wreck.visible = fallen
      const age = Math.max(0, time)
      const warning = unstable ? MathUtils.clamp(1 + time / def.warning, 0, 1) : 0
      const stripe = unstable ? 0.5 + 0.5 * Math.sin(now * (18 + 17 * warning)) : 0
      draw.lamps.material.color.copy(steel).lerp(amber, unstable ? 0.38 + stripe * 0.62 : state && state.health < def.health * 0.66 ? 0.66 : 0.38)
      shake.set(unstable ? Math.sin(now * 49) * warning * 0.10 : 0,
        fallen ? -20 * age * age : unstable ? Math.sin(now * 65) * warning * 0.08 : 0, 0)
      draw.hinge.position.copy(draw.center).add(shake)
      draw.hinge.rotation.set(fallen ? age * 0.74 : 0, 0,
        fallen ? age * (index === 0 ? 0.62 : -0.57) : Math.sin(now * 55) * warning * 0.009)

      const crumble = now - draw.chipAt
      const collapsing = fallen && age < 2.15
      if (!collapsing && !unstable && crumble >= 0.42) continue
      const amount = collapsing || unstable ? this.chipCount : Math.floor(this.chipCount / 4)
      for (let i = 0; i < amount; i++) {
        const seed = draw.seed + i * 37.14
        const r = Math.sin(seed * 1.171)
        const s = Math.sin(seed * 2.748)
        const p = collapsing ? age : unstable ? (now * 1.8 + (i + 0.2) / amount) % 1 : crumble
        const dx = def.reach.x * r
        const dy = collapsing ? Math.max(-11.4, 1.25 + p * s * 4 - p * p * 9) : -p * p * 3.2
        const dz = def.reach.z * s
        this.dummy.position.set(draw.center.x + dx + p * r * (collapsing ? 5 : 1),
          draw.center.y + dy, draw.center.z + dz + p * s * (collapsing ? 5 : 0.8))
        this.dummy.rotation.set(seed + p * 3, p * s * 5, seed + p * r * 7)
        const size = (collapsing ? 0.3 + Math.abs(s) * 0.62 : 0.06 + Math.abs(s) * 0.16)
          * (collapsing ? 1 - MathUtils.smoothstep(p, 1.6, 2.15) : 1)
        this.dummy.scale.set(size * (1 + Math.abs(r)), size * 0.55, size)
        this.dummy.updateMatrix()
        this.chips.setMatrixAt(count, this.dummy.matrix)
        this.chips.setColorAt(count++, this.color.copy(dust).lerp(steel, (r + 1) / 2))
      }
    }
    this.chips.count = count
    if (count) {
      this.chips.instanceMatrix.needsUpdate = true
      if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true
    }
  }
}

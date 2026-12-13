import * as THREE from 'three'
import { heavensBell as bell } from '../../packages/content/match/bell'
import { transform } from '../../packages/shared/combat/components'
import { gravityShift } from '../../packages/shared/combat/gravity'
import type { CombatWorld } from '../../packages/shared/combat/world'
import type { Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { heavensBellModel } from './bell-model'
import { pressureWave } from './orbital-view'
import { marker } from './map-marker'

export function createBellView(scene: THREE.Scene) {
  const root = new THREE.Group()
  const model = heavensBellModel()
  root.add(model.frame)
  scene.add(root)
  const waves = Array.from({ length: 7 }, () => pressureWave())
  for (const wave of waves) scene.add(wave.group)
  const stars = new THREE.InstancedMesh(new THREE.OctahedronGeometry(),
    new THREE.MeshBasicMaterial({ color: 0xfffbd5 }), 480)
  stars.frustumCulled = false
  root.add(stars)
  const star = new THREE.Object3D()
  const pin = marker('bell')
  const screen = new THREE.Vector3(), origin = new THREE.Vector3()
  let last = ''
  return (world: CombatWorld, camera: THREE.Camera, pilot: Vec3, engaged: boolean,
    ring: (point: Vec3, fall: boolean) => void) => {
    const row = world.entities.query(gravityShift, transform)[0]
    root.visible = Boolean(row)
    for (const wave of waves) wave.group.visible = false
    pin(camera)
    if (!row) {
      last = ''
      return
    }
    const [id, field, pose] = row
    root.position.copy(pose.position)
    const t = world.tick * TICK
    const waiting = field.start === undefined
    const remaining = ((field.end ?? 0) - world.tick) * TICK
    const falling = !waiting && remaining <= 0
    const elapsed = falling ? -remaining : bell.seconds - remaining
    const phase = id + (falling ? 'fall' : waiting ? 'ready' : 'rise')
    if (last !== phase && !waiting) {
      origin.copy(pilot)
      if (elapsed < 1) ring(pose.position, falling)
    }
    last = phase
    model.frame.rotation.y = Math.atan2(camera.position.x - root.position.x, camera.position.z - root.position.z)
    model.animate(t, waiting ? 0 : Math.exp(-elapsed * 3))
    // Two fronts sweep the island. Smaller concentric breaks travel up each pilot's launch path.
    if (!waiting && elapsed < 3) waves.forEach(({ group, alpha, time }, i) => {
      const local = i >= 2
      const age = elapsed - (local ? (i - 2) * 0.32 : i * 0.24)
      const progress = age / (local ? 0.88 : 2.25)
      if (progress < 0 || progress >= 1) return
      group.visible = true
      group.position.copy(local ? origin : root.position)
      if (local) group.position.y += (falling ? -1 : 1) * (i - 2) * 9
      const r = 1 + (local ? 19 : 280) * (1 - (1 - progress) ** 2)
      group.scale.set(r, r * (local ? 0.38 : 0.83), r)
      group.rotation.z = i === 1 ? 0.28 : 0
      alpha.value = (1 - progress) * 1.65
      time.value = t
    })
    stars.visible = !waiting && !falling
    if (stars.visible) {
      for (let i = 0; i < stars.count; i++) {
        const a = i * 2.4 + t * 0.28
        const r = Math.sqrt(i / stars.count) * bell.cloudRadius
        const y = bell.cloudHeight + bell.cloudDepth * Math.sin(i + t)
        star.position.set(r * Math.cos(a), y, r * Math.sin(a))
        star.scale.set(0.13, 0.48 + Math.sin(i + t * 5) * 0.34, 0.13)
        star.updateMatrix()
        stars.setMatrixAt(i, star.matrix)
      }
      stars.instanceMatrix.needsUpdate = true
    }
    if (!engaged || falling) return
    screen.copy(root.position)
    screen.y += waiting ? 7 : bell.cloudHeight
    if (screen.distanceTo(camera.position) < 12) return
    pin(camera, screen, '', 0, waiting ? undefined : remaining / bell.seconds)
  }
}

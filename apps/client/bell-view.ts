import * as THREE from 'three'
import { heavensBell as bell } from '../../packages/content/match/bell'
import { transform } from '../../packages/shared/combat/components'
import { gravityShift } from '../../packages/shared/combat/gravity'
import type { CombatWorld } from '../../packages/shared/combat/world'
import type { Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { celestialGong } from './bell-model'
import { pressureWave } from './orbital-view'
import { glyphBadgeCanvas } from './patch-badges'

// Crown, flared body with a cutout highlight, rim and clapper.
const bellGlyph = `
  M205 81a51 51 0 1 1 102 0q-51-16-102 0Z
  M86 327C146 268 88 103 256 103S366 268 426 327Z
  M156 289L199 280Q191 194 237 139Q164 155 156 289Z
  M74 354H438L468 406H44Z
  M201 431H311A55 55 0 0 1 201 431Z
`

function bellMarker() {
  const marker = document.createElement('div')
  marker.style.cssText = 'position:fixed;width:44px;height:44px;pointer-events:none;transform:translate(-50%,-50%);filter:drop-shadow(0 2px 2px #25173888)'
  marker.innerHTML = `<svg viewBox="0 0 44 44" fill="none">
    <circle cx="22" cy="22" r="20" stroke="#594816" stroke-width="4"/>
    <circle cx="22" cy="22" r="20" stroke="#fff3a3" stroke-width="2" pathLength="1" transform="rotate(-90 22 22)"/>
  </svg>`
  const badge = glyphBadgeCanvas(bellGlyph, 0xffcf40)
  badge.style.cssText = 'position:absolute;inset:5px;width:34px;height:34px;transform:rotate(15deg)'
  marker.append(badge)
  document.body.append(marker)
  return { marker, timer: marker.querySelectorAll('circle')[1] }
}

export function createBellView(scene: THREE.Scene) {
  const root = new THREE.Group()
  const gong = celestialGong()
  root.add(gong.frame)
  scene.add(root)
  const waves = Array.from({ length: 7 }, () => pressureWave())
  for (const wave of waves) scene.add(wave.group)
  const stars = new THREE.InstancedMesh(new THREE.OctahedronGeometry(),
    new THREE.MeshBasicMaterial({ color: 0xfffbd5 }), 480)
  stars.frustumCulled = false
  root.add(stars)
  const star = new THREE.Object3D()
  const { marker, timer } = bellMarker()
  const screen = new THREE.Vector3(), origin = new THREE.Vector3()
  let last = ''
  return (world: CombatWorld, camera: THREE.Camera, pilot: Vec3, engaged: boolean,
    ring: (point: Vec3, fall: boolean) => void) => {
    const row = world.entities.query(gravityShift, transform)[0]
    root.visible = Boolean(row)
    for (const wave of waves) wave.group.visible = false
    marker.hidden = true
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
    gong.animate(t, waiting ? 0 : Math.exp(-elapsed * 3))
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
    screen.applyMatrix4(camera.matrixWorldInverse)
    // Clamp behind-camera targets to the edge in the direction of the turn.
    screen.z = Math.min(-0.01, screen.z)
    screen.applyMatrix4(camera.projectionMatrix)
    const edge = Math.max(1, Math.abs(screen.x) / 0.91, Math.abs(screen.y) / 0.76)
    marker.style.left = (1 + screen.x / edge) * 50 + '%'
    marker.style.top = (1 - screen.y / edge) * 50 + '%'
    timer.style.strokeDasharray = (waiting ? 1 : remaining / bell.seconds) + ' 1'
    marker.hidden = false
  }
}

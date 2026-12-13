import * as THREE from 'three'
import { hospital } from '../../packages/content/match/hospital'
import type { Appearance } from '../../packages/content/cosmetics/appearance'
import type { HospitalState } from '../../packages/shared/match/hospital'
import { seconds } from '../../packages/shared/combat/rules'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { RagdollWorld } from './character/ragdoll-world'
import type { Sparkles } from './sparkles'
import { makeSurgeon } from './surgeon-view'
import { marker } from './map-marker'

const gowns = new WeakMap<Appearance, Appearance>()
export function hospitalGown(base: Appearance) {
  let gown = gowns.get(base)
  if (!gown) {
    gown = { ...base, items: {
      top: { id: 'dress', tints: [16, 0] },
      legwear: { id: 'socks', tints: [0, 23] },
      shoes: { id: 'sneakers', tints: [0, 16] },
    } }
    gowns.set(base, gown)
  }
  return gown
}

const box = new THREE.BoxGeometry()
const paint = (color: number) => new THREE.MeshBasicMaterial({ color })
const ink = paint(0x30203e), white = paint(0xfffaf0), teal = paint(0x10caa5)

function block(group: THREE.Group, material: THREE.Material, y: number, width: number, height: number, depth: number) {
  const piece = new THREE.Mesh(box, material)
  piece.scale.set(width, height, depth)
  piece.position.y = y
  group.add(piece)
  return piece
}

function caseModel() {
  const bag = new THREE.Group()
  block(bag, ink, -.08, .09, .12, .18)
  block(bag, teal, -.27, .19, .32, .43)
  block(bag, white, -.27, .2, .065, .21)
  block(bag, white, -.27, .2, .21, .065)
  return bag
}

function lightBar() {
  const group = new THREE.Group()
  block(group, ink, 0, .9, .1, .32)
  block(group, white, .13, .22, .2, .26)
  const lights = [0xff2048, 0x2c7bff].map((color, i) => {
    const light = block(group, paint(color), .13, .32, .23, .28)
    light.position.x = i ? .28 : -.28
    return light
  })
  for (const light of lights) {
    const glint = new THREE.Mesh(box, white)
    glint.position.set(-.2, .15, .51)
    glint.scale.set(.13, .38, .04)
    light.add(glint)
  }
  return { group, lights }
}

// Each gait has one animated skeleton at the origin. Detached skins share
// its bone texture while the individual groups follow authoritative motors.
function gait(scene: THREE.Scene, physics: RagdollWorld, flying: boolean, speed: number) {
  const stage = new THREE.Scene()
  const runner = makeSurgeon(stage, physics)
  runner.carryCase(caseModel())
  const zero = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, -1)
  const pose = { height: pilotMovement.standingHeight, grounded: !flying,
    velocity: new THREE.Vector3(0, flying ? 5 : 0, -speed), boost: flying ? forward : zero, plunging: false }
  function animate(elapsed: number) {
    runner.update(zero, pose, 0, forward, elapsed, true, undefined, undefined, flying ? undefined : zero)
    runner.hideEquipment()
    stage.updateMatrixWorld()
  }
  animate(.08)
  const parts: THREE.Mesh[] = []
  stage.traverseVisible(node => { if (node instanceof THREE.Mesh) parts.push(node) })
  const copies: THREE.Group[] = []
  let count = 0
  function copy() {
    const group = new THREE.Group()
    for (const source of parts) {
      let part
      if (source instanceof THREE.SkinnedMesh) {
        const skin = new THREE.SkinnedMesh(source.geometry, source.material)
        skin.bindMode = THREE.DetachedBindMode
        skin.bind(source.skeleton, source.bindMatrix)
        skin.matrix.copy(source.bindMatrix)
        part = skin
      } else {
        part = new THREE.Mesh(source.geometry, source.material)
        part.matrix = source.matrixWorld
      }
      part.renderOrder = source.renderOrder
      part.matrixAutoUpdate = false
      part.frustumCulled = false
      group.add(part)
    }
    scene.add(group)
    return group
  }
  return {
    reset() {
      for (let i = 0; i < count; i++) copies[i].visible = false
      count = 0
    },
    show(position: THREE.Vector3, yaw: number, elapsed: number, close: boolean) {
      if (!count) animate(elapsed)
      const group = copies[count] ??= copy()
      count++
      group.visible = true
      group.position.copy(position)
      group.rotation.y = yaw
      group.children.forEach((mesh, i) => { mesh.visible = close || parts[i].name !== 'outfit:ink' })
    },
  }
}

export function hospitalView(scene: THREE.Scene, physics: RagdollWorld, sparkles: Sparkles) {
  const bar = lightBar()
  bar.group.visible = false
  scene.add(bar.group)
  const pin = marker('siren')
  const banner = document.createElement('div')
  banner.style.cssText = 'position:fixed;top:17%;left:50%;transform:translateX(-50%) rotate(-2deg);pointer-events:none;text-align:center;color:white;background:#2b1d40;border:3px solid #fff;border-radius:12px;padding:6px 16px;box-shadow:0 4px #ff4168;font:800 14px system-ui'
  banner.hidden = true
  document.body.append(banner)
  const gaits: ReturnType<typeof gait>[] = []
  const positions = new Map<number, THREE.Vector3>()
  const facing = new THREE.Vector3()
  const frustum = new THREE.Frustum(), view = new THREE.Matrix4(), bounds = new THREE.Sphere(new THREE.Vector3(), 1.6)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const smoke = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0xdffafa, transparent: true, depthWrite: false }), hospital.count * 5)
  smoke.frustumCulled = false
  smoke.visible = false
  scene.add(smoke)
  const poofs: THREE.Vector3[] = []
  const ball = new THREE.Object3D()
  let smokeAge = 1
  let lastStart: number | undefined, nextTone = 0
  function puff(point: Vec3) {
    if (!reduced.matches) sparkles.burst({ ...point, y: point.y + 1 }, { count: 18, radius: .55, speed: [1, 6],
      hue: .48, saturation: .2, size: [.18, .48], life: [.3, .65], gravity: -1, drag: 3 })
  }
  return (event: HospitalState | undefined, tick: number, camera: THREE.Camera, elapsed: number,
    target: Vec3 | undefined, name: string, mine: boolean, engaged: boolean, siren: (at: Vec3) => void) => {
    const active = Boolean(event?.target && target)
    bar.group.visible = active
    banner.hidden = true
    pin(camera)
    if (event && target && event.target) {
      const age = seconds(tick - event.start)
      const time = Math.ceil(seconds(event.end - tick))
      if (lastStart !== event.start) nextTone = 0
      const notice = age < 4 ? 'THE SURGEON IS DOWN! A SECOND OPINION HAS BEEN REQUESTED'
        : 'HOSPITAL BILL · ' + time + 's'
      banner.hidden = !engaged || (!mine && age >= 4)
      if (banner.textContent !== notice) banner.textContent = notice
      bar.group.position.copy(target)
      bar.group.position.y += 2.24
      bar.group.quaternion.copy(camera.quaternion)
      bar.lights.forEach((light, i) => {
        light.scale.y = reduced.matches || Math.floor(age * 4) % 2 === i ? .31 : .13
      })
      if (engaged && !mine) pin(camera, target, name + ' · ' + hospital.reward + '× All Patch · ' + time + 's', 3.6)
      if (engaged && age >= nextTone) {
        siren(target)
        nextTone = age + 4
      }
    }
    lastStart = event?.start
    if (!event?.crowd.length && positions.size && !reduced.matches) {
      poofs.splice(0, poofs.length, ...positions.values())
      smokeAge = 0
    }
    smokeAge += elapsed * 2
    smoke.visible = smokeAge < 1
    if (smoke.visible) {
      smoke.count = 0
      smoke.material.opacity = .8 * (1 - smokeAge)
      for (const origin of poofs) for (let i = 0; i < 5; i++) {
        const angle = i * 2.4
        const spread = .28 + smokeAge * .6
        ball.position.set(origin.x + Math.sin(angle) * spread, origin.y + .5 + i * .23 + smokeAge, origin.z + Math.cos(angle) * spread)
        ball.scale.setScalar(.26 + .32 * Math.sin(smokeAge * Math.PI))
        ball.updateMatrix()
        smoke.setMatrixAt(smoke.count++, ball.matrix)
      }
      smoke.instanceMatrix.needsUpdate = true
    }
    for (const animation of gaits) animation?.reset()
    if (!target || !event?.crowd.length) {
      for (const position of positions.values()) puff(position)
      positions.clear()
      return
    }
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    for (const pose of event.crowd) {
      let position = positions.get(pose.index)
      if (!position || position.distanceTo(pose.position) > 12) {
        position = new THREE.Vector3().copy(pose.position)
        positions.set(pose.index, position)
        if (camera.position.distanceTo(position) < 100) puff(position)
      }
      facing.copy(pose.position).sub(position)
      if (facing.lengthSq() < .01) facing.copy(target).sub(position)
      position.lerp(pose.position, 1 - Math.exp(-elapsed * 14))
      bounds.center.copy(position).y += 1
      const distance = camera.position.distanceTo(position)
      if (distance > 100 || !frustum.intersectsSphere(bounds)) continue
      const slot = pose.boosting || !pose.grounded ? 2 : pose.index % 2
      const animation = gaits[slot] ??= gait(scene, physics, slot === 2, slot === 0 ? 8 : 12)
      animation.show(position, Math.atan2(-facing.x, -facing.z), elapsed, distance < 14)
    }
  }
}

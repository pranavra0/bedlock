import * as THREE from 'three'
import type { ObjectiveSite } from '../../packages/content/match/objectives'
import type { ObjectiveState } from '../../packages/shared/match/objectives'
import { ticks } from '../../packages/shared/combat/rules'
import type { Vec3 } from '../../packages/shared/movement/math'

import { marker } from './map-marker'

function ring(scene: THREE.Scene, radius: number, color: number) {
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius - .32, radius, 64),
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }))
  mesh.rotation.x = -Math.PI / 2
  mesh.visible = false
  scene.add(mesh)
  return mesh
}

function pennant(scene: THREE.Scene) {
  const group = new THREE.Group()
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, 2.6), new THREE.MeshBasicMaterial({ color: 0x321d44 }))
  pole.position.y = 1.3
  group.add(pole)
  const cloth = new THREE.PlaneGeometry(1.8, 1, 12, 2).translate(.9, 2, 0)
  group.add(new THREE.Mesh(cloth, new THREE.MeshBasicMaterial({ color: 0xff3153, side: THREE.DoubleSide })))
  const tip = new THREE.Mesh(new THREE.SphereGeometry(.13), new THREE.MeshBasicMaterial({ color: 0xffda40 }))
  tip.position.y = 2.65
  group.add(tip)
  scene.add(group)
  const vertices = cloth.attributes.position
  return (at?: Vec3, carried = false) => {
    group.visible = Boolean(at)
    if (!at) return
    group.position.copy(at)
    group.position.y += carried ? 1.6 : 0
    const phase = performance.now() * .01
    for (let i = 0; i < vertices.count; i++) {
      const x = vertices.getX(i)
      vertices.setZ(i, .18 * x * Math.sin(x * 4 - phase))
    }
    vertices.needsUpdate = true
  }
}

function crownEmblem(scene: THREE.Scene, at: Vec3) {
  const root = new THREE.Group()
  scene.add(root)
  root.position.copy(at)
  const gold = new THREE.MeshBasicMaterial({ color: 0xffcb32 })
  const dark = new THREE.MeshBasicMaterial({ color: 0x332043 })
  const jewel = new THREE.MeshBasicMaterial({ color: 0xff395b })
  const points = [[-1,-.6],[-1.25,.53],[-.56,.03],[0,.88],[.56,.03],[1.25,.53],[1,-.6]]
  const shape = new THREE.Shape(points.map(([x,y]) => new THREE.Vector2(x,y)))
  const crest = new THREE.ExtrudeGeometry(shape, { depth: .24, bevelThickness: .06, bevelSize: .06, bevelSegments: 2 })
  root.add(new THREE.Mesh(crest, gold))
  const border = new THREE.Mesh(crest, dark)
  border.scale.set(1.1,1.16,.7)
  border.position.z = -.14
  const ruby = new THREE.Mesh(new THREE.OctahedronGeometry(.3), jewel)
  ruby.position.set(0,-.12,.32)
  root.add(border, ruby)
  return (visible: boolean, camera: THREE.Camera) => {
    root.visible = visible
    root.position.y = at.y + 3 + .15 * Math.sin(performance.now() * .003)
    root.rotation.y = Math.atan2(camera.position.x - at.x, camera.position.z - at.z)
  }
}

export function createObjectiveView(scene: THREE.Scene, sites: readonly ObjectiveSite[] = []) {
  const views = sites.map(({ action, radius, position }) => ({
    emblem: action.kind === 'hold' ? crownEmblem(scene, position) : undefined,
    pin: marker(action.kind === 'carry' ? 'flag' : 'crown'),
    base: ring(scene, radius, action.kind === 'carry' ? 0xff395b : 0xffca39),
    run: action.kind === 'carry' ? { flag: pennant(scene), goal: marker('goal'), end: ring(scene, radius, 0x62ffe1) } : undefined,
  }))
  return (states: ObjectiveState[] | undefined, camera: THREE.Camera, self: string, pilot: Vec3,
    remote: readonly { id: string; position: Vec3 }[], label: (id: string) => string | undefined, engaged: boolean) => {
    views.forEach(({ pin, base, run, emblem }, index) => {
      const state = states?.find(s => s.site === index)
      const { position, action, name, radius } = sites[index]
      const active = state && !state.readyAt
      const range = camera.position.distanceTo(position)
      const mine = state?.owner === self
      base.visible = Boolean(active && !(run && state.owner))
      base.position.copy(state?.dropped ?? position)
      base.position.y += .12
      if (run && action.kind === 'carry') {
        const carrier = mine ? pilot : remote.find(p => p.id === state?.owner)?.position
        const at = state?.owner ? carrier : state?.dropped ?? position
        run.flag(active ? at : undefined, Boolean(state?.owner))
        run.end.visible = Boolean(active && state.owner)
        run.end.position.copy(action.goal)
        run.end.position.y += .12
        const showGoal = engaged && run.end.visible && (mine || !carrier || run.end.position.distanceTo(carrier) > 30)
        run.goal(camera, showGoal ? action.goal : undefined, mine ? 'Deliver · ' + action.destination : action.destination)
        pin(camera, engaged && active && !mine ? at : undefined,
          state?.owner ? label(state.owner) ?? 'Flag carrier' : state?.dropped ? 'Dropped flag' : range < 60 ? name : '', state?.owner ? 5 : 4)
      } else if (action.kind === 'hold') {
        emblem?.(Boolean(active), camera)
        const inside = Math.hypot(position.x - pilot.x, position.y - pilot.y, position.z - pilot.z) <= radius
        const seconds = Math.ceil((ticks(action.seconds) - (state?.progress ?? 0)) / ticks(1))
        const message = state?.contested ? 'Contested' : (inside ? 'Hold' : name) + ' · ' + seconds + 's'
        pin(camera, engaged && active && range < action.visibility ? position : undefined, range < 32 || inside ? message : '', 6)
      }
    })
  }
}

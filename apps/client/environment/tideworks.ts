import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from 'three'
import { drop, gates, museum, pools, rules, sites, solids } from '../../../packages/content/match/spies'
import type { SpyFrame } from '../../../packages/shared/match/spies'
import { characterLooks, setCharacterLook } from '../character/lighting'
import { explosionLightUniforms, setExplosionLight } from '../explosion-lighting'
import { addStageSolid } from './architecture'
import { EnvironmentKit } from './kit'
import { EnvironmentMaterials } from './materials'

export function buildStation(scene: Scene) {
  const materials = new EnvironmentMaterials()
  const fixtures = pools.map((p) => new Vector3().copy(p))
  const lights = materials.nightLighting(fixtures)
  setCharacterLook({ ...characterLooks.hard, fill: .24, rim: .06, outline: .18 }, 0x345050, 0x674235)
  const kit = new EnvironmentKit(scene, materials)
  const box = new BoxGeometry()
  const floor = kit.frame(0, 0, 0)
  // Painted cut-paper reef layers, schools of fish and slanting caustics.
  function aquarium(seed: number) {
    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 512
    const g = canvas.getContext('2d')!
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
    const water = g.createLinearGradient(0, 0, 0, 512)
    ;['#a6fff2', '#16b4a0', '#086079', '#092438', '#041525'].forEach((c, i) => water.addColorStop(i / 4, c))
    g.fillStyle = water
    g.fillRect(0, 0, 1024, 512)
    for (let i = 0; i < 40; i++) {
      const x = rand() * 1200
      g.fillStyle = 'rgba(180,255,220,.055)'
      g.beginPath()
      g.moveTo(x, 0)
      g.lineTo(x + rand() * 60, 0)
      g.lineTo(x - 250, 470)
      g.fill()
    }
    for (let i = 0; i < 100; i++) {
      const x = rand() * 1024, y = rand() * 210 + 95 + 60 * Math.sin(x * .007), r = rand() ** 4 * 28 + 4
      g.fillStyle = i % 6 ? '#053746' : '#ffd46a'
      g.beginPath()
      g.ellipse(x, y, r, r * .43, -.18, 0, 7)
      g.fill()
      g.beginPath()
      g.moveTo(x - r * .6, y)
      g.lineTo(x - r * 1.5, y - r * .44)
      g.lineTo(x - r * 1.4, y + r * .8)
      g.fill()
    }
    // A different large silhouette anchors each exhibit.
    g.save()
    g.translate(420 + rand() * 150, 170 + rand() * 100)
    g.rotate(rand() * .35 - .17)
    g.fillStyle = '#032839'
    g.beginPath()
    if (seed % 2) {
      g.moveTo(-165, -8)
      g.quadraticCurveTo(-40, -61, 110, -32)
      g.lineTo(152, -115)
      g.lineTo(158, 15)
      g.lineTo(195, 96)
      g.lineTo(110, 14)
      g.lineTo(8, 30)
      g.lineTo(48, 80)
      g.lineTo(-38, 32)
      g.quadraticCurveTo(-128, 32, -165, -8)
    } else {
      g.moveTo(-220, 0)
      g.lineTo(-65, -12)
      g.quadraticCurveTo(20, -114, 126, -157)
      g.quadraticCurveTo(48, -56, 151, -18)
      g.lineTo(146, 16)
      g.quadraticCurveTo(67, 32, 112, 167)
      g.quadraticCurveTo(24, 121, -65, 14)
    }
    g.fill()
    g.restore()
    for (const color of ['#075463', '#063243', '#031725']) {
      g.fillStyle = color
      for (let i = 0; i < 240; i++) {
        const x = rand() * 1024, h = rand() * (color === '#075463' ? 245 : 125)
        g.beginPath()
        g.moveTo(x, 512)
        g.quadraticCurveTo(x - 30, 465, x + 14, 512 - h)
        g.lineTo(x + 10, 512)
        g.fill()
      }
    }
    const map = new CanvasTexture(canvas)
    map.anisotropy = 8
    map.colorSpace = SRGBColorSpace
    return new MeshBasicMaterial({ map })
  }
  const tanks: MeshBasicMaterial[] = []
  museum.forEach(({ region }, i) => {
    const solid = solids[i], { center: c, size: s } = solid
    if (region === 'Pipe') {
      const tube = new Mesh(new CylinderGeometry(.15, .15, s.x, 16), new MeshBasicMaterial({ color: 0x75432c }))
      tube.rotation.z = Math.PI / 2
      tube.position.copy(c)
      scene.add(tube)
      return
    }
    const frame = kit.frame(c.x, c.y, c.z)
    if (region === 'Tank') {
      const paint = aquarium(i + 21)
      tanks.push(paint)
      const tank = new Mesh(box, paint)
      tank.position.copy(c)
      tank.scale.copy(s)
      scene.add(tank)
      for (const side of [-1, 1]) {
        frame.part('recess', [0, side * (s.y / 2 - .17), 0], [s.x + .18, .36, s.z + .18])
        for (const sign of [-1, 1]) frame.part('plainSteel', [side * s.x / 2, 0, sign * s.z / 2], [.16, s.y, .16])
      }
      const reflection = new Mesh(
        new PlaneGeometry(s.x, s.y * .6),
        new MeshBasicMaterial({ map: paint.map, transparent: true, opacity: .16, depthWrite: false }),
      )
      reflection.rotation.x = -Math.PI / 2
      reflection.scale.y = -1
      reflection.position.set(c.x, .018, c.z + s.z / 2 + s.y * .3)
      scene.add(reflection)
      return
    }
    if (
      region === 'Manifold' || region === 'Pump' || region === 'Coats' || region === 'Reading' || region === 'Cases'
    ) {
      const count = Math.ceil(s.x / .9)
      for (let j = 0; j < count; j++) {
        const x = (j + .5) * s.x / count - s.x / 2
        for (const side of [-1, 1]) {
          const z = side * s.z / 2
          frame.part('recess', [x, 0, z], [s.x / count - .06, s.y * .85, .045])
          frame.part('towerPorcelain', [x, s.y * .22, z * 1.01], [.35, .12, .05])
          for (let k = 0; k < 5; k++) frame.part('plainSteel', [x, -s.y * .12 - k * .055, z], [.5, .027, .085])
        }
      }
    }
    if (region === 'Rail') {
      for (const y of [0, .42]) frame.part('plainSteel', [0, y, 0], [s.x, .08, s.z])
      for (const k of [-.47, 0, .47]) frame.part('plainSteel', [s.x * k, 0, s.z * k], [.09, .96, .09])
      return
    }
    addStageSolid(
      kit,
      solid,
      'standard',
      solid.tone === 'wall' ? 'towerConcrete' : solid.tone === 'steel' ? 'plainSteel' : undefined,
    )
    if (solid.tone === 'wall') {
      for (const sign of [-1, 1]) frame.part('recess', [0, sign * (s.y / 2 - .16), 0], [s.x + .04, .23, s.z + .04])
    }
  })
  function stripe(x: number, y: number, z: number, w: number, h: number, d: number, color: number) {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color }))
    mesh.position.set(x, y, z)
    mesh.scale.set(w, h, d)
    scene.add(mesh)
  }
  const doors = gates.map(({ center, size }, i) => {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color: i ? 0xb65c35 : 0x275660 }))
    mesh.position.copy(center)
    mesh.scale.copy(size)
    scene.add(mesh)
    for (let j = -4; j <= 4; j++) {
      const bar = new Mesh(box, new MeshBasicMaterial({ color: 0x101921 }))
      bar.position.y = j * .1
      bar.scale.set(.96, .048, 1.1)
      mesh.add(bar)
    }
    return mesh
  })
  for (let i = 0; i < 24; i++) {
    const z = 3.25 - i * .5, y = (i + 1) / 6
    floor.part('plainSteel', [6, y - .1, z], [4, .2, .51])
    floor.part('roadPaint', [6, y, z + .21], [3.8, .01, .04])
  }
  for (const side of [-1, 1]) {
    for (let z = -16; z <= 20; z += 4) {
      floor.part('recess', [28 * side, 1.22, z], [4, .05, .15])
      stripe(28 * side, 1.18, z, .84, .02, .06, 0xff8242)
    }
    for (const x of [8.55, 11.45]) floor.part('towerMarigold', [side * x, 1.32, 16], [.1, 2.64, .78])
    stripe(side * 10, 2.7, 16, 3, .08, .72, 0xff9234)
    for (let x = 18; x <= 24; x++) floor.part('towerIndigo', [x, 1.5, -5 + side * .42], [.81, 2.95, .28])
  }
  // Raised conduits lead from the chiller pumps to the valve room.
  for (let i = 0; i < 3; i++) {
    const tube = new Mesh(
      new CylinderGeometry(.105, .105, 11, 12),
      new MeshBasicMaterial({ color: [0x773229, 0x385156, 0x343c49][i] }),
    )
    tube.rotation.z = Math.PI / 2
    tube.position.set(19.7, 3.35, 6 + i * .45)
    scene.add(tube)
    for (const x of [15, 19, 23]) floor.part('plainSteel', [x, 3.42, 6 + i * .45], [.1, .43, .27])
  }
  for (const side of [-1, 1]) {
    for (let z = -15; z < 20; z += 2.5) {
      floor.part('recess', [side * 29.94, .57, z], [.08, .92, 2.36])
      floor.part('plainSteel', [side * 29.88, .22, z], [.08, .06, 2.36])
    }
    for (const x of [8, 11]) {
      floor.part('plainSteel', [x * side, 6.75, -4], [.18, .5, 22])
    }
    for (const z of [-16, -10, -4, 2, 8, 14]) {
      floor.part('recess', [side * 9.5, 6.82, z], [4, .35, .25])
    }
    for (let x = 1; x <= 8; x += 2) {
      floor.part('recess', [x * side, 3.42, -12], [.18, .19, 8])
    }
    // Backlit instruments recessed into the archive's north wall.
    for (let x = 1; x <= 3; x++) {
      floor.part('recess', [x * side, 5.06, -15.44], [.96, .65, .12])
      for (let j = -3; j <= 3; j++) {
        stripe(x * side + j * .11, 5, -15.36, .064, .12 + (x + j + 4) % 4 * .06, .025, 0xc6873b)
      }
    }
  }
  for (const p of pools.slice(0, 4)) {
    floor.part('recess', [p.x, 3.1, p.z], [1.8, .12, .36])
    stripe(p.x, 3.02, p.z, 1.55, .04, .24, 0xfeb363)
    for (const dx of [-.76, .76]) floor.part('plainSteel', [p.x + dx, 5.05, p.z], [.035, 3.9, .035])
  }
  stripe(drop.x, drop.y, drop.z, .82, .5, .24, sites[1].color)
  floor.part('recess', [0, .42, 17], [1, .84, .48])
  function sign(label: string, x: number, y: number, z: number, yaw = 0) {
    const canvas = document.createElement('canvas')
    canvas.width = 768
    canvas.height = 160
    const g = canvas.getContext('2d')!
    g.fillStyle = '#07191e'
    g.fillRect(0, 0, 768, 160)
    g.fillStyle = '#74dcc3'
    g.font = 'bold 32px system-ui'
    g.fillText('PELAGIC    /    OCEAN MUSEUM', 32, 46)
    g.fillStyle = '#f9e4c3'
    g.font = 'bold 68px system-ui'
    g.fillText(label, 30, 125, 705)
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    const mesh = new Mesh(new PlaneGeometry(4.6, .96), new MeshBasicMaterial({ map }))
    mesh.position.set(x, y, z)
    mesh.rotation.y = yaw
    scene.add(mesh)
  }
  sign('←  A   REEF', -5, 2.05, 16.36)
  sign('C   COOLING  →', 5, 2.05, 16.36)
  sign('B   DISK RETURN', 0, 3.14, 16.36)
  sign('B   ARCHIVE   ↗', 0, 2.55, -2.89)
  sign('B   ARCHIVE', 0, 5.92, -15.42)
  sign('A   REEF', -21, 2.25, -16.36, Math.PI)
  sign('C   COOLING', 21, 2.25, -16.36, Math.PI)
  sign('LOW ACCESS  →', 19, 2.1, 12.36)
  sign('←  KELP FOREST', -20, 3.15, 11.56)
  sign('A   BLACKOUT', -22, 2.06, -8.96)
  sign('C   PURGE', 21, 2.2, -4.34)
  const clouds: Mesh<SphereGeometry, MeshBasicMaterial>[] = []
  const sphere = new SphereGeometry(1, 24, 16)
  const panels = sites.map(({ point: p, color }, i) => {
    const console = kit.frame(p.x, p.y, p.z)
    console.part('recess', [0, -.55, 0], [.7, 1, .45])
    if (i === 2) {
      const ring = new Mesh(new TorusGeometry(.46, .065, 10, 32), new MeshBasicMaterial({ color: 0xef6243 }))
      ring.position.copy(p)
      scene.add(ring)
      for (const y of [.24, 1.7]) console.part('plainSteel', [0, y - 1, 0], [.32, .14, .32])
      console.part('plainSteel', [0, 0, 0], [.15, 1.9, .15])
    } else console.part('towerPorcelain', [0, 0, 0], [1.14, .84, .24])
    const screen = new Mesh(box, new MeshBasicMaterial({ color }))
    screen.position.copy(p)
    screen.scale.set(i === 2 ? .3 : 1, i === 2 ? .3 : .7, .26)
    scene.add(screen)
    for (let bar = 0; bar <= i && i !== 2; bar++) console.part('recess', [(bar - i / 2) * .2, 0, 0], [.1, .42, .28])
    return { screen, tint: new Color(color), origin: { ...p, y: p.y + 2 } }
  })
  const { ink } = kit.build({ bakeShadow: false })
  return {
    ...lights,
    ink,
    update({ progress, opened, effects, vision, stolen }: SpyFrame, spy: boolean) {
      lights.optics.value = spy ? vision : 0
      doors.forEach((d, i) => d.visible = !opened[i])
      tanks.forEach((t) => t.color.setScalar(progress[0] === 1 ? .04 : 1))
      fixtures.forEach((f, i) => {
        f.copy(pools[i])
        if (progress[0] === 1) f.y = -100
      })
      clouds.forEach((m) => m.visible = false)
      effects.forEach(({ kind, point }, i) => {
        if (!clouds[i]) {
          const cloud = new Mesh(sphere, new MeshBasicMaterial({ transparent: true, depthWrite: false, side: 2 }))
          scene.add(cloud)
          clouds.push(cloud)
        }
        const m = clouds[i]
        m.visible = true
        m.position.copy(point)
        m.scale.setScalar(kind === 'trap' ? .14 : kind === 'flash' ? .3 : rules.radius)
        m.material.color.setHex(kind === 'trap' ? 0xff6421 : kind === 'chaff' ? 0x7baaff : 0xadb4ae)
        m.material.opacity = kind === 'chaff' || spy && vision === 2 ? .14 : .87
      })
      explosionLightUniforms.uExplosionCount.value = panels.length
      panels.forEach(({ screen, tint, origin }, i) => {
        const active = progress[i] < 1 && !(i === 1 && stolen)
        if (active) screen.material.color.copy(tint)
        else screen.material.color.setHex(0x172334)
        setExplosionLight(i, origin, rules.lightRadius, active ? 1.65 : 0, 0, tint)
      })
      for (const lamp of lights.lamps) lamp.w = 0
    },
  }
}

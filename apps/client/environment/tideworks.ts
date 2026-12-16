import {
  BoxGeometry,
  CanvasTexture,
  Color,
  BackSide,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  ShaderMaterial,
  Vector3,
} from 'three'
import { pelagic, type InfiltrationMap } from '../../../packages/content/match/spies'
import type { SpyFrame } from '../../../packages/shared/match/spies'
import { characterLooks, setCharacterLook } from '../character/lighting'
import { addStageSolid } from './architecture'
import { EnvironmentKit } from './kit'
import { EnvironmentMaterials } from './materials'

export function buildStation(scene: Scene, map: InfiltrationMap) {
  const { breaker, cameras, drop, landmarks, museum, security, sites, solids } = map
  const gates = map.doors.map(door => door.solid)
  const pools = map.fixtures.map(fixture => fixture.point)
  const materials = new EnvironmentMaterials()
  const fixtures = pools.map((p) => new Vector3().copy(p))
  const lights = materials.nightLighting(fixtures)
  setCharacterLook({ ...characterLooks.hard, fill: .21, rim: 0, outline: 0 }, 0x345050, 0x674235)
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
      const tube = new Mesh(new CylinderGeometry(.15, .15, s.x, 16), new MeshBasicMaterial({ color: 0x422a19 }))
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
      return
    }
    if (
      region === 'Manifold' || region === 'Pump' || region === 'Cases'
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
    return mesh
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
  const bulbs = pools.map((p, i) => {
    floor.part('recess', [p.x, p.y + .12, p.z], [1.75, .2, .42])
    const bulb = stripe(p.x, p.y, p.z, 1.53, .06, .27, map.fixtures[i].emergency ? 0xe6b36d : 0x73b6ab)
    for (const dx of [-.75, .75]) floor.part('plainSteel', [p.x + dx, (p.y + 6.9) / 2, p.z], [.05, 6.9 - p.y, .05])
    return bulb
  })
  stripe(drop.x, drop.y, drop.z + .7, .75, .1, .25, 0x6caa9f)
  stripe(breaker.x, breaker.y, breaker.z + .13, .35, .49, .08, 0x916b42)
  const wires = security.map(({ point, end }) => {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color: 0xc34a36, transparent: true, opacity: .55 }))
    const span = new Vector3().copy(end).sub(point)
    mesh.position.copy(new Vector3().copy(point).lerp(end, .5))
    mesh.scale.set(span.length(), .013, .015)
    mesh.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), span.normalize())
    scene.add(mesh)
    return mesh
  })
  for (const feed of cameras) {
    floor.part('plainSteel', [feed.point.x, feed.point.y + .13, feed.point.z], [.34, .22, .29])
    stripe(feed.point.x, feed.point.y + .04, feed.point.z, .058, .05, .038, 0x92442a)
  }
  function sign(label: string, x: number, y: number, z: number, yaw: number) {
    const canvas = document.createElement('canvas')
    canvas.width = 768
    canvas.height = 160
    const g = canvas.getContext('2d')!
    g.fillStyle = '#13201d'
    g.fillRect(0, 0, 768, 160)
    g.fillStyle = '#658779'
    g.font = '600 28px system-ui'
    g.fillText(map.name.toUpperCase(), 34, 51)
    g.fillStyle = '#bfad84'
    g.font = '600 58px system-ui'
    g.fillText(label.toUpperCase(), 32, 120, 700)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    const mesh = new Mesh(new PlaneGeometry(3.6, .75), new MeshBasicMaterial({ map: texture, color: 0x879087 }))
    mesh.position.set(x, y, z)
    mesh.rotation.y = yaw
    scene.add(mesh)
  }
  if (map.id === pelagic.id) {
    for (const x of [15, 16, 17]) {
      floor.part('plainSteel', [x, 4.51, .2], [.16, .16, 9.5])
      for (const z of [-3.9, .2, 4.3]) floor.part('plainSteel', [x, 4.6, z], [.29, .31, .25])
    }
  }
  for (let i = -2; i <= 2; i++) {
    floor.part('roadPaint', [drop.x + i * .75, .011, drop.z - .65], [.42, .012, .12])
  }
  for (const { label, point, yaw } of landmarks) sign(label, point.x, point.y, point.z, yaw)
  const panels = sites.map(({ point, color }) => {
    const frame = kit.frame(point.x, point.y - .48, point.z)
    frame.part('recess', [0, 0, 0], [.62, .73, .55])
    const mesh = new Mesh(box, new MeshBasicMaterial({ color }))
    mesh.position.copy(point)
    mesh.scale.set(.32, .15, .27)
    scene.add(mesh)
    return mesh
  })

  const { ink } = kit.build({ bakeShadow: false })
  const occluders = solids.slice(0, museum.length).filter((s) => !s.rotation && s.tone !== 'floor' &&
    s.center.y < 6.9 && s.size.y > .24)
  const fogGeometry = new SphereGeometry(1, 20, 14)
  const fogMaterial = new ShaderMaterial({
    transparent: true, depthWrite: false, side: BackSide,
    uniforms: { uThin: { value: 0 } },
    vertexShader: `
      varying vec3 vPoint, vCenter;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        vPoint = world.xyz;
        vCenter = modelMatrix[3].xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform float uThin;
      varying vec3 vPoint, vCenter;
      void main() {
        vec3 ray = normalize(vPoint - cameraPosition);
        vec3 offset = vCenter - cameraPosition;
        float radius = distance(vPoint, vCenter);
        float depth = clamp(dot(offset, ray), 0., distance(vPoint, cameraPosition));
        float miss = length(offset - ray * depth);
        float core = sqrt(max(0., 1. - miss * miss / (radius * radius)));
        float drift = .94 + .06 * sin(vPoint.x * 2.7 + sin(vPoint.y * 4. + vPoint.z * 3.));
        gl_FragColor = vec4(vec3(.19, .223, .205), mix(.97, .29, uThin) * smoothstep(.05, .82, core) * drift);
        #include <colorspace_fragment>
      }
    `,
  })
  const devices = new Map<string, Mesh>()
  let previousDoors = ''
  const deviceColor = new Color()
  return {
    ...lights, ink,
    update(frame: SpyFrame, spy: boolean) {
      const { opened, effects, vision, disks } = frame
      lights.optics.value = spy ? vision : vision ? vision + 2 : 0
      lights.adaptation.value = spy || vision || frame.view ? 0 : frame.adapted
      fogMaterial.uniforms.uThin.value = (spy && vision === 2) || (!spy && vision === 2) ? 1 : 0
      const signature = opened.join(',')
      if (signature !== previousDoors) {
        lights.setOccluders([...gates.filter((_, i) => !opened[i]), ...occluders])
        previousDoors = signature
      }
      doors.forEach((d, i) => d.visible = !opened[i])
      wires.forEach((w) => w.visible = !frame.outage)
      tanks.forEach((t) => t.color.setHex(frame.outage > 0 ? vision ? 0x616660 : 0x191d1c : vision ? 0xa9b5ae : 0x84908a))
      bulbs.forEach((b, i) => b.visible = !frame.outage || map.fixtures[i].emergency)
      fixtures.forEach((f, i) => {
        f.copy(pools[i])
        if (frame.outage > 0 && !map.fixtures[i].emergency) f.y = -100
      })
      panels.forEach((m, i) => {
        const d = disks[i]
        m.visible = !d.carried && !d.banked
        m.position.copy(d.dropped ?? sites[i].point)
      })
      for (const lamp of lights.lamps) lamp.w = 0
      for (const flare of lights.flares) flare.w = 0
      for (const actor of lights.signatures) actor.w = 0
      let flare = 0, hot = 0
      for (const p of frame.players) {
        if (p.signature && hot < lights.signatures.length) lights.signatures[hot++].set(
          p.position.x, p.position.y + p.height / 2, p.position.z, p.height * .72,
        )
      }
      const active = new Set(effects.map((effect) => effect.id))
      for (const [id, mesh] of devices) {
        if (active.has(id)) continue
        scene.remove(mesh)
        if (mesh.material instanceof MeshBasicMaterial) mesh.material.dispose()
        devices.delete(id)
      }
      for (const { id, kind, point, radius } of effects) {
        const fog = (kind === 'gas' || kind === 'smoke') && radius > .2
        let mesh = devices.get(id)
        if (!mesh) {
          mesh = fog
            ? new Mesh(fogGeometry, fogMaterial)
            : new Mesh(box, new MeshBasicMaterial())
          devices.set(id, mesh)
          scene.add(mesh)
        }
        mesh.position.copy(point)
        mesh.scale.setScalar(fog ? radius : kind === 'pack' ? .36 : kind === 'flash' ? .22 : .135)
        if (mesh.material instanceof MeshBasicMaterial) mesh.material.color.copy(deviceColor.setHex(
          kind === 'flare' ? 0xff9147 : kind === 'flash' ? 0xddc5a4 : kind === 'chaff' ? 0x587080 : 0x41362a,
        ))
        if (kind === 'flare' && radius > .2 && flare < lights.flares.length) {
          lights.flares[flare++].set(point.x, point.y + .055, point.z, radius)
        }
      }
    },
  }
}

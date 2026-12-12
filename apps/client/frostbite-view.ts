import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, InstancedMesh, Mesh,
  MeshBasicMaterial, Object3D, OctahedronGeometry, ShaderMaterial, type Scene,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState, SlickView } from '../../packages/shared/combat/presentation'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { distanceToTerrain } from '../../packages/shared/physics/stage'
import type { CombatWorld } from '../../packages/shared/combat/world'
import { AbilityBatch, abilityInk, effectPlane, type AbilityInk, type makeAbilityMaterial } from './ability-material'

type Cue = Extract<CombatEvent, { type: 'ability' }>
type InkCallback = (ink: AbilityInk & { life: number }) => void
const tint = pilotAbilities.frostbite.color
const up = vec(0, 1)
const colors = [0x6bdfff, 0xa8f4ff, 0xeaffff, 0x8d9dff, 0x4594eb]
const goldAngle = Math.PI * (3 - Math.sqrt(5))
const columns = 26
const waveEchoes = [0, 0.065, 0.135]
const crystalGeometry = new OctahedronGeometry(1)
const facets = [0xbbeeff, 0xeaffff, 0x92cafa, 0xdfffff, 0x4779bd, 0x78c8ff, 0x5b97d8, 0xa2e6fb]
crystalGeometry.setAttribute('color', new BufferAttribute(new Float32Array(facets.flatMap(tint => {
  const { r, g, b } = new Color(tint)
  return [r, g, b, r, g, b, r, g, b]
})), 3))

interface Wave {
  from: Vec3
  direction: Vec3
  range: number
  duration: number
  at: number
  mesh: Mesh<BufferGeometry, ShaderMaterial>
  stops: number[]
}

interface Shatter { from: Vec3; at: number; count: number; speed: number }

function waveMesh() {
  const geometry = new BufferGeometry()
  const positions = new BufferAttribute(new Float32Array((columns + 1) * 3 * 3), 3).setUsage(DynamicDrawUsage)
  const uv = []
  const triangles = []
  for (let i = 0; i <= columns; i++) {
    for (let row = 0; row < 3; row++) uv.push(i / columns, row / 2)
    if (i === columns) continue
    for (let row = 0; row < 2; row++) {
      const a = i * 3 + row, b = a + 3
      triangles.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  geometry.setIndex(triangles)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  const material = new ShaderMaterial({
    side: DoubleSide, transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { age: { value: 0 }, opacity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 stroke;
      void main() {
        stroke = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 stroke;
      uniform float age, opacity;
      void main() {
        float x = stroke.x, y = stroke.y;
        float swell = pow(max(0., sin(3.14159 * x)), .35);
        float teeth = abs(fract(x * 17. + y * .58) - .5) * .42;
        float crest = .57 + swell * .26 - teeth;
        float ink = 1. - smoothstep(.019, .055, abs(y - crest));
        float split = 1. - smoothstep(.012, .036, abs(y - crest + .19));
        float wind = 1. - smoothstep(.025, .28, abs(y - crest + .13));
        float spike = (1. - smoothstep(.01, .26, teeth)) * smoothstep(.23, .78, y);
        float alpha = max(ink, split * .66 + wind * .62) * smoothstep(0., .12, swell);
        alpha *= opacity * (1. - smoothstep(.72, 1., age));
        vec3 blue = mix(vec3(.075, .27, .8), vec3(.15, .73, 1.), wind + spike * .12);
        gl_FragColor = vec4(mix(blue, vec3(.82, .97, 1.), ink), alpha);
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}

export class FrostbiteView {
  private readonly waves: Wave[] = []
  private readonly shatters: Shatter[] = []
  private readonly crystals = new InstancedMesh(crystalGeometry, new MeshBasicMaterial({ color: 0xffffff, vertexColors: true, toneMapped: false }), 448)
  private readonly matrix = new Object3D()
  private readonly color = new Color()
  private readonly slicks: AbilityBatch
  private clock = 0
  private crystalCount = 0
  private slickCount = 0

  constructor(private readonly scene: Scene, material: ReturnType<typeof makeAbilityMaterial>, private readonly detailed: boolean) {
    this.slicks = new AbilityBatch(384, material)
    this.slicks.mesh.renderOrder = 1
    this.crystals.frustumCulled = false
    this.crystals.instanceMatrix.setUsage(DynamicDrawUsage)
    scene.add(this.slicks.mesh, this.crystals)
    this.clear()
  }

  event(world: CombatWorld, event: Cue, pulse: InkCallback) {
    const { point, to, cue } = event
    if (cue === 'cast' && to) {
      const offset = minus(to, point)
      const direction = unit(flat(offset))
      const range = length(offset)
      const duration = event.duration ?? pilotAbilities.frostbite.travel
      const stops = Array.from({ length: columns + 1 }, (_, i) =>
        distanceToTerrain(world.terrain, point, this.heading(direction, i), range + 2))
      for (const delay of waveEchoes) {
        const mesh = waveMesh()
        mesh.material.uniforms.opacity.value = 1 - delay * 4.2
        mesh.visible = delay === 0
        this.waves.push({ from: point, direction, range, duration, at: this.clock + delay, mesh, stops })
        this.scene.add(mesh)
      }
      pulse({ shape: abilityInk.pressure, point, axis: direction, width: 1.45, height: 1.45, color: tint,
        opacity: 1, life: .37, growth: 3.5, drift: scale(direction, 3.5) })
      this.star(pulse, point, 2.2, .28)
      return
    }
    if (cue !== 'impact' && cue !== 'recover') return
    const shatter = cue === 'recover'
    this.shatters.push({ from: point, at: this.clock, count: shatter ? 24 : 12, speed: shatter ? 7.6 : 4.7 })
    this.star(pulse, point, shatter ? 2.5 : 1.8, .36)
    pulse({ shape: abilityInk.ripple, point, axis: up, width: .65, height: .65, color: tint,
      opacity: 1, life: .46, growth: 4.4 })
    const rays = this.detailed ? 12 : 7
    for (let i = 0; i < rays; i++) {
      const angle = i * goldAngle
      const axis = unit(vec(Math.cos(angle), (i % 5 - 1) * .32, Math.sin(angle)))
      pulse({ shape: abilityInk.ribbon, point, axis, width: .18, height: 1.05 + i % 3 * .24,
        color: colors[i % colors.length], opacity: .96, phase: i, life: .35 + (i % 4) * .07,
        plane: effectPlane.ribbon, drift: scale(axis, shatter ? 4.8 : 2.8), growth: .45 })
    }
  }

  begin(elapsed: number) {
    this.clock += elapsed
    this.slickCount = this.crystalCount = 0
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const wave = this.waves[i]
      const age = (this.clock - wave.at) / (wave.duration + .14)
      if (age >= 1) {
        this.disposeWave(wave)
        this.waves.splice(i, 1)
      } else if (age >= 0) {
        this.drawWave(wave, age)
      }
    }
    for (let i = this.shatters.length - 1; i >= 0; i--) {
      const burst = this.shatters[i]
      const age = this.clock - burst.at
      if (age >= .85) {
        this.shatters.splice(i, 1)
        continue
      }
      for (let j = 0; j < burst.count; j++) {
        const angle = j * goldAngle
        const speed = burst.speed * (.48 + j % 6 * .13)
        const point = plus(burst.from, vec(Math.cos(angle) * speed * age,
          (.8 + j % 7 * .67) * age - 4.3 * age * age, Math.sin(angle) * speed * age))
        const size = (.19 + (j % 5) * .05) * Math.min(1, (1 - age / .85) * 2.8)
        this.crystal(point, size, size * 2.25, angle - 7 * age, angle + 9 * age, j)
      }
    }
  }

  surface(surface: SlickView, tick: number) {
    if (surface.cue !== 'frostbite' || tick < surface.from || tick >= surface.until || this.slickCount >= this.slicks.capacity) return
    const age = (tick - surface.from) * TICK
    const remaining = (surface.until - tick) * TICK
    const opacity = Math.min(age * 12, 1, remaining * 2.8) * .83
    const radius = surface.radius * Math.min(1, .66 + 3 * age)
    const { point, normal } = surface
    this.slicks.write(this.slickCount++, { shape: abilityInk.ice, point: plus(point, scale(normal, .043 + (surface.from % 9) * .002)),
      axis: normal, width: radius, height: radius, color: 0x65d8ff, opacity, phase: point.x * .57 + point.z * .46 })
    if (remaining < .3) return
    const size = Math.min(1, age * 6, remaining) * .28
    const theta = point.x * .57
    for (let i = 0; i < (this.detailed ? 4 : 2); i++) {
      const a = i * goldAngle + theta
      const edge = plus(point, vec(Math.cos(a) * radius * .68, 0, Math.sin(a) * radius * .68))
      edge.y += (normal.x * (point.x - edge.x) + normal.z * (point.z - edge.z)) / normal.y
      this.crystal(plus(edge, vec(0, .12)), size * (.7 + i * .12), size * (1.8 + i * .7), a, (i % 3 - 1) * .33, i)
    }
  }

  frozen(actor: Pick<PilotViewState, 'position' | 'velocity' | 'height'>, add: (ink: AbilityInk) => void) {
    const { position, velocity, height } = actor
    for (let i = 0; i < 7; i++) {
      const angle = i * goldAngle + this.clock * .36
      const level = i % 3
      const side = .54 + level * .08
      const point = plus(position, vec(Math.cos(angle) * side, .21 + level * height * .32, Math.sin(angle) * side))
      this.crystal(point, .19 + i % 2 * .08, .42 + .12 * (i % 4), angle, -.36 + level * .38, i)
      if (i % 2) add({ shape: abilityInk.flare, point: plus(point, vec(0, .37)), axis: up,
        width: .21, height: .3, opacity: .55 + .39 * Math.sin(i * 3.3 + this.clock * 13), color: colors[i % colors.length],
        plane: effectPlane.billboard })
    }
    if (length(flat(velocity)) < 2) return
    const direction = unit(flat(velocity))
    for (let i = 0; i < 3; i++) {
      const age = (this.clock * 4 + i / 3) % 1
      const point = plus(plus(position, scale(direction, -age * 2.6)), vec(0, .18 + age * .52))
      add({ shape: abilityInk.ribbon, point, axis: direction, width: .17 + age * .21, height: 1.3 + age,
        opacity: .9 * (1 - age), color: tint, plane: effectPlane.ribbon, phase: i })
    }
  }

  finish() {
    this.crystals.count = this.crystalCount
    if (this.crystalCount) {
      this.crystals.instanceMatrix.needsUpdate = true
      this.crystals.instanceColor!.needsUpdate = true
    }
    this.slicks.upload(this.slickCount)
    this.slicks.show(this.slickCount)
  }

  clear() {
    for (const wave of this.waves) this.disposeWave(wave)
    this.waves.length = this.shatters.length = 0
    this.crystalCount = this.slickCount = 0
    this.finish()
  }

  private heading(direction: Vec3, column: number) {
    const angle = (column / columns * 2 - 1) * pilotAbilities.frostbite.halfAngle
    return plus(scale(direction, Math.cos(angle)), scale(vec(-direction.z, 0, direction.x), Math.sin(angle)))
  }

  private drawWave({ from, direction, range, duration, at, mesh, stops }: Wave, age: number) {
    const reach = Math.min(range + 1.25, (this.clock - at) / duration * range)
    const positions = mesh.geometry.getAttribute('position')
    for (let column = 0; column <= columns; column++) {
      const heading = this.heading(direction, column)
      const distance = Math.min(reach, stops[column])
      const crest = Math.min(1, reach * .25) * (1.65 + .7 * Math.sin(column / columns * Math.PI))
      const lost = Math.min(1, Math.max(0, (reach - distance) * .48))
      for (let row = 0; row < 3; row++) {
        const point = plus(from, scale(heading, Math.max(0, distance - row * .23)))
        positions.setXYZ(column * 3 + row, point.x, point.y + (row - .84) * crest * (1 - lost), point.z)
      }
    }
    positions.needsUpdate = true
    mesh.material.uniforms.age.value = age
    mesh.visible = true
  }

  private disposeWave({ mesh }: Wave) {
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }

  private star(pulse: InkCallback, point: Vec3, size: number, life: number) {
    pulse({ shape: abilityInk.flare, point, axis: up, width: size, height: size * .82, color: 0xdbfaff,
      opacity: 1, life, growth: 1.6, plane: effectPlane.billboard })
  }

  private crystal(point: Vec3, width: number, height: number, yaw: number, tilt: number, tintIndex: number) {
    if (this.crystalCount >= this.crystals.instanceMatrix.count) return
    this.matrix.position.copy(point)
    this.matrix.rotation.set(tilt * .7, yaw, tilt)
    this.matrix.scale.set(width, height, width * .78)
    this.matrix.updateMatrix()
    const index = this.crystalCount++
    this.crystals.setMatrixAt(index, this.matrix.matrix)
    this.crystals.setColorAt(index, this.color.setHex(colors[tintIndex % colors.length]))
  }
}

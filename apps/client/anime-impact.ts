import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial,
  RingGeometry, ShaderMaterial, Sprite, SpriteMaterial, SRGBColorSpace, Vector3,
  type PerspectiveCamera, type Scene,
} from 'three'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { length, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { Glitter, glitzHues } from './glitter'

/** World-space slash, parry and finish accents. */
export const animeImpact = {
  frame: { invert: 0.05, ink: 0.06 },
  focusLines: { duration: 0.26, count: 72 },
  arc: {
    light: { size: 1.7, life: 0.2, color: 0xffd9a0 },
    heavy: { size: 3.4, life: 0.3, color: 0xff6a3a },
    parry: { size: 3.8, life: 0.36, color: 0x8ff3ff },
    deflect: { size: 1.4, life: 0.18, color: 0xc7fbff },
  },
  ring: { heavy: { size: 3.2, life: 0.32 }, parry: { size: 5.5, life: 0.42 }, spike: { size: 3.6, life: 0.36 } },
  word: { rise: 0.9, life: 0.78 },
} as const

interface Word { text: string; color: string; size: number }
const words = {
  light: [{ text: 'ザシュッ', color: '#ff9a3c', size: 0.75 }, { text: 'ズバッ', color: '#ff7a3c', size: 0.75 },
    { text: 'シュパッ', color: '#ffb03c', size: 0.7 }],
  heavy: [{ text: 'ドゴォッ!!', color: '#ff3b2f', size: 1.5 }, { text: 'ズドンッ!!', color: '#ff4a2a', size: 1.45 },
    { text: 'バキィッ!!', color: '#ff3a52', size: 1.45 }],
  parry: [{ text: 'キィン!!', color: '#2fd8ff', size: 1.9 }, { text: 'カキィン!!', color: '#38c8ff', size: 1.9 }],
  deflect: [{ text: 'カキン!', color: '#7fe9ff', size: 0.8 }],
  kill: [{ text: '撃破!!', color: '#ff2050', size: 1.8 }],
  open: [{ text: 'スカッ…', color: '#b8b8c8', size: 0.9 }],
  spike: [{ text: 'ドォン!!', color: '#ff7a2a', size: 1.4 }],
  knockdown: [{ text: 'バタンッ', color: '#d8a070', size: 1 }],
} satisfies Record<string, readonly Word[]>

const arcVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`
/** A crescent that sweeps on along its length, burns white at the outer edge and fades from the tips. */
const arcFragment = /* glsl */ `
  uniform float uProgress;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    float u = vUv.x;
    float v = vUv.y;
    float reveal = smoothstep(u - 0.18, u, uProgress * 2.4);
    float taper = sin(u * 3.14159);
    float inner = 1.0 - mix(0.18, 1.0, taper);
    float body = smoothstep(inner, inner + 0.1, v) * (1.0 - smoothstep(0.93, 1.0, v));
    float core = smoothstep(0.62, 0.95, v);
    float fade = 1.0 - smoothstep(0.4, 1.0, uProgress);
    float alpha = body * reveal * fade * pow(taper, 0.6);
    vec3 color = mix(uColor, vec3(1.0), core * 0.85);
    gl_FragColor = vec4(color * alpha * 1.7, alpha);
  }
`

/** A ring arc around +X with polar UVs: u along the arc, v from the inner to the outer edge. */
function arcGeometry(segments = 48, span = 2.9) {
  const positions: number[] = [], uvs: number[] = [], index: number[] = []
  for (let i = 0; i <= segments; i++) {
    const u = i / segments
    const angle = (u - 0.5) * span
    for (const [radius, v] of [[0.55, 0], [1, 1]] as const) {
      positions.push(Math.cos(angle) * radius, Math.sin(angle) * radius, 0)
      uvs.push(u, v)
    }
    if (i < segments) {
      const a = i * 2
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  return geometry
}

class Arc {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  private age = 0
  private life = 0
  private size = 1
  private roll = 0

  constructor(scene: Scene, geometry: BufferGeometry) {
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      vertexShader: arcVertex, fragmentShader: arcFragment, transparent: true, depthWrite: false, depthTest: false,
      blending: AdditiveBlending, side: DoubleSide, fog: false,
      uniforms: { uProgress: { value: 0 }, uColor: { value: new Color() } },
    }))
    this.mesh.renderOrder = 20
    this.mesh.visible = false
    this.mesh.frustumCulled = false
    scene.add(this.mesh)
  }

  show(point: Vec3, size: number, life: number, color: number, roll: number) {
    this.mesh.position.copy(point)
    this.mesh.material.uniforms.uColor.value.setHex(color)
    this.size = size
    this.life = life
    this.age = 0
    this.roll = roll
    this.mesh.visible = true
  }

  update(elapsed: number, camera: PerspectiveCamera) {
    if (!this.mesh.visible) return
    this.age += elapsed
    const progress = this.age / this.life
    if (progress >= 1) { this.mesh.visible = false; return }
    this.mesh.material.uniforms.uProgress.value = progress
    // Faces the camera, rolled to the slash's angle, and grows as it burns out.
    this.mesh.quaternion.copy(camera.quaternion)
    this.mesh.rotateZ(this.roll)
    this.mesh.scale.setScalar(this.size * (0.85 + 0.35 * Math.min(1, progress * 2)))
  }

  hide() { this.mesh.visible = false }
}

class Ring {
  readonly mesh = new Mesh(new RingGeometry(0.88, 1, 64), new MeshBasicMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false,
  }))
  private age = 0
  private life = 0
  private size = 1

  constructor(scene: Scene) {
    this.mesh.visible = false
    this.mesh.renderOrder = 19
    scene.add(this.mesh)
  }

  show(point: Vec3, size: number, life: number, color: number) {
    this.mesh.position.copy(point)
    this.mesh.material.color.setHex(color)
    this.size = size
    this.life = life
    this.age = 0
    this.mesh.visible = true
  }

  update(elapsed: number, camera: PerspectiveCamera) {
    if (!this.mesh.visible) return
    this.age += elapsed
    const progress = this.age / this.life
    if (progress >= 1) { this.mesh.visible = false; return }
    this.mesh.quaternion.copy(camera.quaternion)
    this.mesh.scale.setScalar(this.size * (0.15 + 0.85 * (1 - (1 - progress) ** 3)))
    this.mesh.material.opacity = (1 - progress) ** 1.5
  }

  hide() { this.mesh.visible = false }
}

const textures = new Map<string, CanvasTexture>()
const cjk = '"Yu Gothic UI", "Yu Gothic", Meiryo, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Noto Sans JP", sans-serif'

/** Manga sound lettering: heavy italic katakana, a hot gradient, a thick ink stroke and a colored outline. */
function wordTexture({ text, color }: Word) {
  const key = text + color
  const cached = textures.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 256
  const context = canvas.getContext('2d')!
  context.font = `900 168px ${cjk}`
  const width = Math.min(940, context.measureText(text).width)
  context.translate(512, 140)
  context.transform(1, 0, -0.22, 1, 0, 0)
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.lineJoin = 'round'
  context.lineWidth = 40
  context.strokeStyle = color
  context.strokeText(text, 0, 0, width)
  context.lineWidth = 22
  context.strokeStyle = '#120a14'
  context.strokeText(text, 0, 0, width)
  const fill = context.createLinearGradient(0, -80, 0, 80)
  fill.addColorStop(0, '#ffffff')
  fill.addColorStop(0.45, '#fff6a8')
  fill.addColorStop(1, color)
  context.fillStyle = fill
  context.fillText(text, 0, 0, width)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  textures.set(key, texture)
  return texture
}

class Onomatopoeia {
  readonly sprite = new Sprite(new SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false }))
  private age = 0
  private size = 1
  private readonly from = new Vector3()

  constructor(scene: Scene) {
    this.sprite.visible = false
    this.sprite.renderOrder = 30
    scene.add(this.sprite)
  }

  show(point: Vec3, word: Word, scaleBy: number) {
    this.sprite.material.map = wordTexture(word)
    this.sprite.material.rotation = (Math.random() - 0.5) * 0.45
    this.sprite.material.needsUpdate = true
    this.from.set(point.x, point.y, point.z)
    this.size = word.size * scaleBy
    this.age = 0
    this.sprite.visible = true
  }

  update(elapsed: number) {
    if (!this.sprite.visible) return
    this.age += elapsed
    const { life, rise } = animeImpact.word
    const t = this.age / life
    if (t >= 1) { this.sprite.visible = false; return }
    // Slams in past full size, settles, holds, then drifts up and fades.
    const pop = this.age < 0.07 ? 0.3 + this.age / 0.07 * 1.3 : this.age < 0.16 ? 1.6 - (this.age - 0.07) / 0.09 * 0.6 : 1
    this.sprite.scale.set(this.size * 4 * pop, this.size * pop, 1)
    this.sprite.position.copy(this.from).y += rise * Math.max(0, t - 0.5)
    this.sprite.material.opacity = 1 - Math.max(0, (t - 0.65) / 0.35)
  }

  hide() { this.sprite.visible = false }
}

/** Stars circling a stunned pilot's head. */
class Dizzy {
  readonly stars: Sprite[]
  constructor(scene: Scene, texture: CanvasTexture) {
    this.stars = Array.from({ length: 4 }, () => {
      const star = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false }))
      star.visible = false
      star.renderOrder = 18
      scene.add(star)
      return star
    })
  }

  place(head: Vec3, time: number) {
    this.stars.forEach((star, i) => {
      const angle = time * 5.5 + i * Math.PI / 2
      star.position.set(head.x + Math.cos(angle) * 0.45, head.y + 0.12 * Math.sin(angle * 2), head.z + Math.sin(angle) * 0.45)
      star.scale.setScalar(0.26 + 0.05 * Math.sin(time * 9 + i))
      star.visible = true
    })
  }

  hide() { for (const star of this.stars) star.visible = false }
}

function starTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const context = canvas.getContext('2d')!
  context.translate(64, 64)
  context.beginPath()
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? 24 : 56
    const angle = i * Math.PI / 5 - Math.PI / 2
    context.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
  }
  context.closePath()
  context.lineWidth = 10
  context.lineJoin = 'round'
  context.strokeStyle = '#2a1608'
  context.stroke()
  context.fillStyle = '#ffe14a'
  context.fill()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** Full-screen anime treatment: impact frames and radial focus lines, drawn over the canvas. */
class ScreenImpact {
  private readonly frame = document.createElement('div')
  private readonly lines = document.createElement('canvas')
  private frameAge = Infinity
  private linesAge = Infinity
  private center = { x: 0.5, y: 0.5 }
  private seed = 0
  private ink = 'rgba(0,0,0,0)'

  constructor(after: Element) {
    for (const element of [this.frame, this.lines]) {
      element.setAttribute('aria-hidden', 'true')
      Object.assign(element.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' })
    }
    this.frame.style.display = 'none'
    this.lines.style.display = 'none'
    after.after(this.frame, this.lines)
  }

  /** One inverted frame, then one ink monochrome frame tinted with the moment's color. */
  impact(ink: string) {
    this.frameAge = 0
    this.ink = ink
  }

  focus(x: number, y: number) {
    this.linesAge = 0
    this.center = { x, y }
    this.seed = Math.random() * 1000
  }

  update(elapsed: number) {
    const { invert, ink } = animeImpact.frame
    if (this.frameAge < invert + ink) {
      const inverted = this.frameAge < invert
      this.frame.style.display = 'block'
      this.frame.style.backdropFilter = inverted ? 'grayscale(1) contrast(7) invert(1)' : 'grayscale(1) contrast(9) brightness(0.85)'
      this.frame.style.background = inverted ? 'transparent' : this.ink
      this.frame.style.mixBlendMode = inverted ? 'normal' : 'multiply'
      this.frameAge += elapsed
    } else if (this.frame.style.display !== 'none') this.frame.style.display = 'none'

    const { duration, count } = animeImpact.focusLines
    if (this.linesAge < duration) {
      this.drawLines(this.linesAge / duration, count)
      this.linesAge += elapsed
    } else if (this.lines.style.display !== 'none') this.lines.style.display = 'none'
  }

  private drawLines(progress: number, count: number) {
    const canvas = this.lines
    const width = canvas.clientWidth || innerWidth, height = canvas.clientHeight || innerHeight
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    canvas.style.display = 'block'
    const context = canvas.getContext('2d')!
    context.clearRect(0, 0, width, height)
    const cx = this.center.x * width, cy = this.center.y * height
    const reach = Math.hypot(width, height)
    // The clear eye in the middle opens as the lines fade.
    const eye = reach * (0.16 + 0.12 * progress)
    context.globalAlpha = (1 - progress) ** 0.7 * 0.85
    let random = this.seed
    const next = () => (random = (random * 9301 + 49297) % 233280) / 233280
    for (let i = 0; i < count; i++) {
      const angle = (i + next() * 0.8) / count * Math.PI * 2
      const start = eye * (1 + next() * 0.9)
      const spread = 0.004 + next() * 0.014
      context.fillStyle = i % 3 ? '#0c0810' : '#ffffff'
      context.beginPath()
      context.moveTo(cx + Math.cos(angle) * start, cy + Math.sin(angle) * start)
      context.lineTo(cx + Math.cos(angle - spread) * reach, cy + Math.sin(angle - spread) * reach)
      context.lineTo(cx + Math.cos(angle + spread) * reach, cy + Math.sin(angle + spread) * reach)
      context.fill()
    }
    context.globalAlpha = 1
  }

  clear() {
    this.frameAge = this.linesAge = Infinity
    this.frame.style.display = this.lines.style.display = 'none'
  }
}

export interface ImpactContext {
  /** The local pilot is the source, target or parried attacker. */
  involved: boolean
  reduced: boolean
}

export interface StunnedActor { id: string; position: Vec3; staggered?: boolean; health: number; height?: number }

export class AnimeImpact {
  private readonly arcs: Arc[]
  private readonly rings: Ring[]
  private readonly words: Onomatopoeia[]
  private readonly glitter: Glitter
  private readonly screen: ScreenImpact
  private readonly dizzy = new Map<string, Dizzy>()
  private readonly starMap = starTexture()
  private nextArc = 0
  private nextRing = 0
  private nextWord = 0
  private time = 0
  private readonly projected = new Vector3()
  private readonly viewPosition = new Vector3()
  private pendingFocus?: Vec3

  constructor(private readonly scene: Scene, canvas: HTMLCanvasElement) {
    const geometry = arcGeometry()
    this.arcs = Array.from({ length: 16 }, () => new Arc(scene, geometry))
    this.rings = Array.from({ length: 8 }, () => new Ring(scene))
    this.words = Array.from({ length: 10 }, () => new Onomatopoeia(scene))
    this.glitter = new Glitter(scene, 3000)
    this.screen = new ScreenImpact(canvas)
  }

  event(event: CombatEvent, context: ImpactContext) {
    switch (event.type) {
      case 'hit': {
        if (!event.melee) {
          if (event.killed && context.involved) this.word(event.point, 'kill', 1)
          break
        }
        const heavy = Boolean(event.heavy)
        const kind = heavy ? 'heavy' : 'light'
        const { size, life, color } = animeImpact.arc[kind]
        const roll = (heavy ? 0.6 : 0.3) * (Math.random() < 0.5 ? -1 : 1) + (Math.random() - 0.5) * 0.6
        this.arc(event.point, size, life, color, roll)
        const aftermath = event.direction ? plus(event.point, scale(event.direction, -0.45)) : event.point
        this.sparks(aftermath, event.direction && scale(event.direction, -1), heavy ? 15 : 6,
          heavy ? 0.06 : 0.1, heavy ? 8 : 5)
        if (heavy) {
          this.arc(event.point, size * 0.7, life * 0.8, 0xffffff, roll + 0.25)
          this.ring(event.point, animeImpact.ring.heavy, 0xffb070)
        }
        if (event.killed) this.word(event.point, 'kill', 1)
        if (event.killed) this.screenMoment(event.point, context, 'rgba(255,40,70,0.55)')
        break
      }
      case 'parry': {
        const { size, life, color } = animeImpact.arc.parry
        // An X of light: two crossing cuts, one cyan, one gold.
        this.arc(event.point, size, life, color, 0.8)
        this.arc(event.point, size, life, 0xffd36a, -0.8)
        this.ring(event.point, animeImpact.ring.parry, 0xbff6ff)
        this.ring(event.point, { size: animeImpact.ring.parry.size * 0.55, life: animeImpact.ring.parry.life * 0.8 }, 0xffe7a0)
        this.sparks(event.point, event.direction && scale(event.direction, -1), 15, 0.48, 8)
        for (let i = 0; i < 8; i++) {
          this.glitter.emit(event.point, scale(randomDirection(), 5 + Math.random() * 7),
            { kind: 'confetti', hue: glitzHues[i % glitzHues.length], size: [0.18, 0.34], life: [0.4, 0.7], gravity: 4, drag: 3, spin: 1.2 })
        }
        this.word(event.point, 'parry', 1)
        break
      }
      case 'impact':
        if (event.deflection) {
          const { size, life, color } = animeImpact.arc.deflect
          this.arc(event.point, size, life, color, (Math.random() - 0.5) * 2)
          this.sparks(event.point, event.deflection.direction, 10, 0.52, 7)
          if (event.deflection.returned) {
            this.ring(event.point, animeImpact.ring.parry, 0xbff6ff)
            this.word(event.point, 'parry', 0.76)
          }
        }
        break
      case 'telegraph': {
        const chest = plus(event.from, vec(0, 1.6))
        if (event.attack === 'open') this.word(chest, 'open', 1)
        else if (event.attack === 'spike') {
          this.word(chest, 'spike', 1)
          this.ring(plus(event.from, vec(0, 0.4)), animeImpact.ring.spike, 0xffa060)
        } else if (event.attack === 'knockdown') this.word(plus(event.from, vec(0, 0.6)), 'knockdown', 1)
        break
      }
    }
  }

  resonance(point: Vec3, falling: boolean) {
    this.screenMoment(point, { involved: true, reduced: false }, falling ? '#92eeff' : '#ffcf61')
    this.ring(point, { size: 44, life: 0.75 }, falling ? 0x8ffaff : 0xffda63)
  }

  private screenMoment(point: Vec3, context: ImpactContext, ink: string) {
    if (context.reduced || !context.involved) return
    this.screen.impact(ink)
    this.pendingFocus = point
  }

  private arc(point: Vec3, size: number, life: number, color: number, roll: number) {
    const arc = this.arcs[this.nextArc]
    this.nextArc = (this.nextArc + 1) % this.arcs.length
    arc.show(point, size, life, color, roll)
  }

  private ring(point: Vec3, { size, life }: { size: number; life: number }, color: number) {
    const ring = this.rings[this.nextRing]
    this.nextRing = (this.nextRing + 1) % this.rings.length
    ring.show(point, size, life, color)
  }

  private word(point: Vec3, kind: keyof typeof words, scaleBy: number) {
    const choices: readonly Word[] = words[kind]
    const word = choices[Math.floor(Math.random() * choices.length)]
    const slot = this.words[this.nextWord]
    this.nextWord = (this.nextWord + 1) % this.words.length
    // Lettering sits above and beside the contact so it never covers the fighters' faces.
    slot.show(plus(point, vec((Math.random() - 0.5) * 0.8, 0.9 + Math.random() * 0.3, (Math.random() - 0.5) * 0.8)), word, scaleBy)
  }

  /** Hot flare sparks sprayed along the blow, with a wide scatter. */
  private sparks(point: Vec3, direction: Vec3 | undefined, count: number, hue: number, speed: number) {
    const along = direction && length(direction) > 1e-3 ? unit(direction) : undefined
    for (let i = 0; i < count; i++) {
      const scatter = randomDirection()
      const velocity = along ? plus(scale(along, speed * (0.6 + Math.random())), scale(scatter, speed * 0.6)) : scale(scatter, speed)
      this.glitter.emit(point, velocity, {
        kind: i % 4 ? 'flare' : 'bolt', hue: hue + (Math.random() - 0.5) * 0.05,
        size: [0.12, 0.36], life: [0.22, 0.48], gravity: 9, drag: 4.5,
      })
    }
  }

  update(elapsed: number, camera: PerspectiveCamera, actors: readonly StunnedActor[]) {
    this.time += elapsed
    for (const arc of this.arcs) arc.update(elapsed, camera)
    for (const ring of this.rings) ring.update(elapsed, camera)
    for (const word of this.words) word.update(elapsed)
    const silhouettes = actors.flatMap(actor => {
      if (actor.health <= 0) return []
      const height = actor.height ?? 1.72
      const center = this.viewPosition.copy(actor.position)
      center.y += height * 0.56
      center.applyMatrix4(camera.matrixWorldInverse)
      if (center.z > -0.1) return []
      const size = height / -center.z
      const projected = this.projected.copy(center).applyMatrix4(camera.projectionMatrix)
      if (Math.abs(projected.x) > 1.2 || Math.abs(projected.y) > 1.2) return []
      return [{ x: projected.x, y: projected.y, size, score: projected.x ** 2 + projected.y ** 2 }]
    }).sort((a, b) => a.score - b.score)
    for (const [index, mask] of this.glitter.silhouettes.entries()) {
      const shape = silhouettes[index]
      if (shape) mask.set(shape.x, shape.y, shape.size * camera.projectionMatrix.elements[0] * 0.31,
        shape.size * camera.projectionMatrix.elements[5] * 0.55)
      else mask.set(9, 9, 1, 1)
    }
    this.glitter.update(elapsed)
    if (this.pendingFocus) {
      const screen = this.projected.copy(this.pendingFocus).project(camera)
      // Off-screen contact (behind the camera) centers the lines.
      const visible = screen.z < 1 && Math.abs(screen.x) < 1.2 && Math.abs(screen.y) < 1.2
      this.screen.focus(visible ? (screen.x + 1) / 2 : 0.5, visible ? (1 - screen.y) / 2 : 0.5)
      this.pendingFocus = undefined
    }
    this.screen.update(elapsed)
    const shown = new Set<string>()
    for (const actor of actors) {
      if (!actor.staggered || actor.health <= 0) continue
      shown.add(actor.id)
      let dizzy = this.dizzy.get(actor.id)
      if (!dizzy) this.dizzy.set(actor.id, dizzy = new Dizzy(this.scene, this.starMap))
      dizzy.place(plus(actor.position, vec(0, 1.95)), this.time)
    }
    for (const [id, dizzy] of this.dizzy) if (!shown.has(id)) dizzy.hide()
  }

  clear() {
    for (const arc of this.arcs) arc.hide()
    for (const ring of this.rings) ring.hide()
    for (const word of this.words) word.hide()
    for (const dizzy of this.dizzy.values()) dizzy.hide()
    this.glitter.clear()
    this.screen.clear()
  }
}

function randomDirection() {
  const z = Math.random() * 2 - 1
  const angle = Math.random() * Math.PI * 2
  const r = Math.sqrt(1 - z * z)
  return vec(Math.cos(angle) * r, z, Math.sin(angle) * r)
}

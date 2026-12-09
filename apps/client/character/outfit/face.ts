import {
  BufferGeometry, CanvasTexture, Float32BufferAttribute, Mesh, MeshBasicMaterial, SRGBColorSpace, Vector3,
} from 'three'
import type { BrowShape, EyeShape, FaceMark } from '../../../../packages/content/cosmetics/catalog'
import type { Anatomy } from './anatomy'

/**
 * The anime face: a thin card conforming to the front of the head, drawn
 * with eyes, brows, mouth and marks. Expressions swap whole drawings, so each
 * (face, expression) pair is painted once and shared by every pilot wearing it.
 */

export const expressions = ['neutral', 'blink', 'happy', 'squint', 'shock', 'smug', 'fierce', 'ko'] as const
export type Expression = typeof expressions[number]

export interface FaceStyle {
  eyes: EyeShape
  eyeColor: number
  brows: BrowShape
  marks: FaceMark
  hairColor: number
}

/** Where features sit on the card, in canvas pixels. */
interface FaceLayout { size: number; eyes: { x: number; y: number }[]; eyeWidth: number; eyeHeight: number; mouth: { x: number; y: number }; cheek: number }

interface FaceCard { geometry: BufferGeometry; layout: FaceLayout }

const cards = new WeakMap<BufferGeometry, FaceCard>()
const drawings = new Map<string, CanvasTexture>()
const canvasSize = 512

/** Builds (once per body) a card that hugs the face from the brow to the chin. */
export function faceCard(anatomy: Anatomy): FaceCard {
  const cached = cards.get(anatomy.body.geometry)
  if (cached) return cached
  const { head } = anatomy
  const triangles = headTriangles(anatomy)
  const eyes = head.eyes.length === 2 ? head.eyes : [
    { center: new Vector3(head.center.x - head.radius.x * 0.4, head.center.y - head.radius.y * 0.45, head.front), size: new Vector3(0.015, 0.01, 0.01) },
    { center: new Vector3(head.center.x + head.radius.x * 0.4, head.center.y - head.radius.y * 0.45, head.front), size: new Vector3(0.015, 0.01, 0.01) },
  ]
  const eyeY = (eyes[0].center.y + eyes[1].center.y) / 2
  const halfWidth = head.radius.x * 0.98
  const bottom = head.chin + 0.004
  const top = eyeY + (head.center.y + head.radius.y - eyeY) * 0.62
  const height = top - bottom
  const width = halfWidth * 2
  // Square texels: the card spans the larger of width and height on both axes.
  const span = Math.max(width, height)
  const left = head.center.x - span / 2
  const low = bottom - (span - height) / 2
  const columns = 28
  const rows = 28
  const hits: (Vector3 | undefined)[] = []
  const ray = new Vector3(0, 0, -1)
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const x = left + span * column / columns
      const y = low + span * row / rows
      if (y < bottom || y > top || Math.abs(x - head.center.x) > halfWidth) { hits.push(undefined); continue }
      hits.push(cast(triangles, new Vector3(x, y, head.front + 0.2), ray))
    }
  }
  // A hair off the skin so the drawing never z-fights it.
  for (const hit of hits) hit?.setZ(hit.z + 0.0015)
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const slot = new Map<number, number>()
  const vertex = (index: number) => {
    let at = slot.get(index)
    if (at !== undefined) return at
    const point = hits[index]!
    at = positions.length / 3
    positions.push(point.x - head.center.x, point.y - head.center.y, point.z - head.center.z)
    uvs.push((point.x - left) / span, (point.y - low) / span)
    slot.set(index, at)
    return at
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column
      const b = a + 1
      const c = a + columns + 1
      const d = c + 1
      if (!hits[a] || !hits[b] || !hits[c] || !hits[d]) continue
      // Skip quads that straddle a depth jump, such as under the nose tip.
      const depths = [a, b, c, d].map(index => hits[index]!.z)
      if (Math.max(...depths) - Math.min(...depths) > 0.035) continue
      indices.push(vertex(a), vertex(b), vertex(d), vertex(a), vertex(d), vertex(c))
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()
  const toCanvas = (point: Vector3) => ({ x: (point.x - left) / span * canvasSize, y: (1 - (point.y - low) / span) * canvasSize })
  const eyeWidth = Math.max(eyes[0].size.x, eyes[1].size.x) / span * canvasSize
  const mouthY = eyeY - (eyeY - head.chin) * 0.6
  const layout: FaceLayout = {
    size: canvasSize,
    eyes: eyes.map(eye => toCanvas(eye.center)).sort((p, q) => p.x - q.x)
      .map((eye, index) => ({ x: eye.x + (index ? 1 : -1) * eyeWidth * 0.22, y: eye.y })),
    eyeWidth: eyeWidth * 1.8,
    eyeHeight: eyeWidth * 2.45,
    mouth: toCanvas(new Vector3(head.center.x, mouthY, 0)),
    cheek: toCanvas(new Vector3(0, eyeY - (eyeY - head.chin) * 0.33, 0)).y,
  }
  const card = { geometry, layout }
  cards.set(anatomy.body.geometry, card)
  return card
}

export function faceMesh(anatomy: Anatomy) {
  const card = faceCard(anatomy)
  const material = new MeshBasicMaterial({
    transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  })
  const mesh = new Mesh(card.geometry, material)
  mesh.name = 'outfit:face'
  mesh.renderOrder = 1
  return { mesh, layout: card.layout }
}

export function faceTexture(layout: FaceLayout, style: FaceStyle, expression: Expression) {
  const key = `${layout.size}:${layout.eyes.map(eye => `${eye.x | 0},${eye.y | 0}`).join(':')}:${JSON.stringify(style)}:${expression}`
  const cached = drawings.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = layout.size
  drawFace(canvas.getContext('2d')!, layout, style, expression)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  drawings.set(key, texture)
  return texture
}

/** Controls blinking and expression changes for one face. */
export class FaceDriver {
  private expression: Expression = 'neutral'
  private held?: Expression
  private heldFor = 0
  private blinkIn = 2 + Math.random() * 3
  private blinkFor = 0
  private shown?: string

  constructor(private readonly material: MeshBasicMaterial, private readonly layout: FaceLayout, private style: FaceStyle) {
    this.apply()
  }

  restyle(style: FaceStyle) {
    this.style = style
    this.shown = undefined
    this.apply()
  }

  /** Shows an expression for a while; longer or stronger ones override weaker ones in progress. */
  express(expression: Expression, seconds: number) {
    if (this.held === 'ko' && expression !== 'neutral') return
    if (this.heldFor > 0 && rank(expression) < rank(this.held!)) return
    this.held = expression
    this.heldFor = seconds
    this.apply()
  }

  /** Holds the knockout face until `reset`. */
  knockout() {
    this.held = 'ko'
    this.heldFor = Infinity
    this.apply()
  }

  reset() {
    this.held = undefined
    this.heldFor = 0
    this.apply()
  }

  update(elapsed: number) {
    if (this.heldFor > 0) {
      this.heldFor -= elapsed
      if (this.heldFor <= 0) this.held = undefined
    }
    this.blinkIn -= elapsed
    if (this.blinkIn <= 0) {
      this.blinkFor = 0.12
      this.blinkIn = 2.2 + Math.random() * 3.6
    }
    this.blinkFor = Math.max(0, this.blinkFor - elapsed)
    this.apply()
  }

  private apply() {
    const base = this.held ?? 'neutral'
    const blinking = this.blinkFor > 0 && (base === 'neutral' || base === 'fierce' || base === 'smug')
    this.expression = blinking ? 'blink' : base
    const key = this.expression + JSON.stringify(this.style)
    if (key === this.shown) return
    this.shown = key
    this.material.map = faceTexture(this.layout, this.style, this.expression)
    this.material.needsUpdate = true
  }
}

const rank = (expression: Expression) => ({ neutral: 0, blink: 0, happy: 1, smug: 1, fierce: 2, squint: 3, shock: 4, ko: 5 })[expression]

function headTriangles(anatomy: Anatomy) {
  const geometry = anatomy.body.geometry
  const index = geometry.getIndex()!
  const result: number[] = []
  const p = anatomy.positions
  for (let face = 0; face < index.count; face += 3) {
    const a = index.getX(face)
    const b = index.getX(face + 1)
    const c = index.getX(face + 2)
    if (anatomy.dominant(a) !== 'head' && anatomy.dominant(b) !== 'head' && anatomy.dominant(c) !== 'head') continue
    result.push(p[a * 3], p[a * 3 + 1], p[a * 3 + 2], p[b * 3], p[b * 3 + 1], p[b * 3 + 2], p[c * 3], p[c * 3 + 1], p[c * 3 + 2])
  }
  return new Float32Array(result)
}

/** Nearest ray hit against a triangle soup (Möller–Trumbore). */
function cast(triangles: Float32Array, origin: Vector3, direction: Vector3) {
  let best = Infinity
  const e1 = new Vector3()
  const e2 = new Vector3()
  const h = new Vector3()
  const s = new Vector3()
  const q = new Vector3()
  const a = new Vector3()
  for (let at = 0; at < triangles.length; at += 9) {
    a.fromArray(triangles, at)
    e1.fromArray(triangles, at + 3).sub(a)
    e2.fromArray(triangles, at + 6).sub(a)
    h.crossVectors(direction, e2)
    const det = e1.dot(h)
    if (Math.abs(det) < 1e-9) continue
    const inverse = 1 / det
    s.subVectors(origin, a)
    const u = s.dot(h) * inverse
    if (u < 0 || u > 1) continue
    q.crossVectors(s, e1)
    const v = direction.dot(q) * inverse
    if (v < 0 || u + v > 1) continue
    const t = e2.dot(q) * inverse
    if (t > 0 && t < best) best = t
  }
  return best === Infinity ? undefined : origin.clone().addScaledVector(direction, best)
}

// Drawing. Each eye is drawn in a unit box: x from inner (-1) to outer (+1)
// corner, y down from -1 at the top of the lash line to +1 at the lower lid.

const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')
function shade(color: number, amount: number) {
  const channel = (shift: number) => {
    const value = (color >> shift) & 255
    return Math.round(amount < 0 ? value * (1 + amount) : value + (255 - value) * amount)
  }
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`
}

const ink = '#2a1830'

interface EyeShapeSpec { height: number; tilt: number; lid: number; flick: number; pupil: 'round' | 'slit' | 'star'; sparkle: boolean; lash: number }
const eyeSpecs: Record<EyeShape, EyeShapeSpec> = {
  sparkle: { height: 1, tilt: 0.05, lid: 0, flick: 0.35, pupil: 'round', sparkle: true, lash: 0.2 },
  round: { height: 1.05, tilt: 0, lid: 0, flick: 0.1, pupil: 'round', sparkle: false, lash: 0.16 },
  sharp: { height: 0.72, tilt: 0.28, lid: 0.08, flick: 0.55, pupil: 'round', sparkle: false, lash: 0.24 },
  sleepy: { height: 0.85, tilt: -0.08, lid: 0.42, flick: 0.15, pupil: 'round', sparkle: false, lash: 0.2 },
  star: { height: 1, tilt: 0.04, lid: 0, flick: 0.3, pupil: 'star', sparkle: true, lash: 0.18 },
  cat: { height: 0.86, tilt: 0.2, lid: 0.05, flick: 0.5, pupil: 'slit', sparkle: false, lash: 0.22 },
}

function drawFace(context: CanvasRenderingContext2D, layout: FaceLayout, style: FaceStyle, expression: Expression) {
  context.clearRect(0, 0, layout.size, layout.size)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  drawMarks(context, layout, style)
  const spec = eyeSpecs[style.eyes]
  layout.eyes.forEach((eye, index) => {
    const side = index === 0 ? -1 : 1
    context.save()
    context.translate(eye.x, eye.y + layout.eyeHeight * 0.1)
    // Unit box, mirrored so +x always points to the outer corner.
    context.scale(side * layout.eyeWidth, layout.eyeHeight * spec.height)
    drawEye(context, spec, style.eyeColor, expression, side)
    context.restore()
    drawBrow(context, layout, style, expression, eye, side, spec)
  })
  drawMouth(context, layout, expression, spec.sparkle || style.eyes === 'round')
}

function drawEye(context: CanvasRenderingContext2D, spec: EyeShapeSpec, color: number, expression: Expression, side: number) {
  const line = (width: number) => { context.lineWidth = width; context.strokeStyle = ink }
  if (expression === 'blink' || expression === 'happy') {
    context.beginPath()
    if (expression === 'happy') {
      context.moveTo(-0.9, 0.35)
      context.quadraticCurveTo(0, -0.75, 0.95, 0.3)
    } else {
      context.moveTo(-0.95, 0.05)
      context.quadraticCurveTo(0, 0.55, 1, -0.05)
    }
    line(0.2)
    context.stroke()
    return
  }
  if (expression === 'squint') {
    context.beginPath()
    context.moveTo(0.95, -0.55)
    context.lineTo(-0.6, 0.05)
    context.lineTo(0.95, 0.6)
    line(0.24)
    context.stroke()
    return
  }
  if (expression === 'ko') {
    context.beginPath()
    for (let step = 0; step <= 60; step++) {
      const angle = step / 60 * Math.PI * 5 * side
      const radius = 0.06 + step / 60 * 0.82
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius * 0.95
      if (step) context.lineTo(x, y)
      else context.moveTo(x, y)
    }
    line(0.13)
    context.stroke()
    return
  }
  const lid = expression === 'smug' ? Math.max(spec.lid, 0.5) : expression === 'fierce' ? Math.max(spec.lid, 0.28) : spec.lid
  const top = -0.85 + spec.tilt * 0.6
  // The open eye: white, iris, pupil, highlights, then the lash line over it.
  context.save()
  context.beginPath()
  context.moveTo(-1, 0.1)
  context.bezierCurveTo(-0.95, -0.9, 0.85, top - 0.25, 1.05, -0.15 + spec.tilt * -0.4)
  context.bezierCurveTo(0.95, 0.75, -0.55, 1.05, -1, 0.1)
  context.closePath()
  context.fillStyle = '#ffffff'
  context.fill()
  context.clip()
  if (lid > 0) {
    // Upper lid lowered: clip the eye from the top.
    context.beginPath()
    context.rect(-1.2, -1.2 + lid * 1.6 + (expression === 'fierce' ? 0 : 0), 2.4, 3)
    context.clip()
  }
  const shocked = expression === 'shock'
  if (!shocked) {
    const iris = context.createLinearGradient(0, -0.9, 0, 0.95)
    iris.addColorStop(0, shade(color, -0.65))
    iris.addColorStop(0.45, hex(color))
    iris.addColorStop(1, shade(color, 0.55))
    context.fillStyle = iris
    context.beginPath()
    context.ellipse(0.05, 0.08, 0.64, 0.98, 0, 0, Math.PI * 2)
    context.fill()
    context.lineWidth = 0.07
    context.strokeStyle = shade(color, -0.7)
    context.stroke()
    context.fillStyle = shade(color, -0.78)
    context.beginPath()
    if (spec.pupil === 'slit') context.ellipse(0.05, 0.08, 0.11, 0.7, 0, 0, Math.PI * 2)
    else if (spec.pupil === 'star') star(context, 0.05, 0.12, 0.42, 0.18, 5)
    else context.ellipse(0.05, 0.12, 0.3, 0.46, 0, 0, Math.PI * 2)
    context.fill()
    if (spec.pupil === 'star') {
      context.fillStyle = shade(color, 0.75)
      context.beginPath()
      star(context, 0.05, 0.12, 0.3, 0.12, 5)
      context.fill()
    }
  } else {
    context.fillStyle = ink
    context.beginPath()
    context.ellipse(0.05, 0.12, 0.13, 0.17, 0, 0, Math.PI * 2)
    context.fill()
  }
  // Highlights.
  context.fillStyle = '#ffffff'
  context.beginPath()
  context.ellipse(-0.24 * 1, -0.3, 0.24, 0.26, 0, 0, Math.PI * 2)
  context.fill()
  context.beginPath()
  context.ellipse(0.34, 0.48, 0.11, 0.11, 0, 0, Math.PI * 2)
  context.fill()
  if (spec.sparkle && !shocked) {
    context.beginPath()
    star(context, 0.38, -0.12, 0.2, 0.05, 4)
    context.fill()
  }
  context.restore()
  // Upper lash line, heavier toward the outer corner, with a flick.
  const lashTop = -1.2 + lid * 1.6
  context.beginPath()
  if (lid > 0) {
    context.moveTo(-1.02, lashTop + 0.05)
    context.lineTo(1.05, lashTop - spec.tilt * 0.5 + (expression === 'fierce' ? 0.25 : 0))
  } else {
    context.moveTo(-1.02, 0.1)
    context.bezierCurveTo(-0.95, -0.9, 0.85, top - 0.25, 1.05, -0.15 + spec.tilt * -0.4)
  }
  context.lineTo(1.05 + spec.flick * 0.5, -0.35 - spec.tilt * 0.4 - spec.flick * 0.25)
  context.lineWidth = spec.lash
  context.strokeStyle = ink
  context.stroke()
  // Lower lid: a short stroke along the outer half of the eye's lower edge.
  context.beginPath()
  context.moveTo(0.98, 0.08)
  context.quadraticCurveTo(0.72, 0.66, 0.02, 0.7)
  context.lineWidth = 0.07
  context.stroke()
  if (shocked) {
    context.beginPath()
    for (const x of [-0.55, 0, 0.55]) { context.moveTo(x, -1.45); context.lineTo(x * 1.2, -1.95) }
    context.lineWidth = 0.08
    context.stroke()
  }
}

function drawBrow(context: CanvasRenderingContext2D, layout: FaceLayout, style: FaceStyle, expression: Expression,
  eye: { x: number; y: number }, side: number, spec: EyeShapeSpec) {
  const w = layout.eyeWidth
  const lift = expression === 'shock' ? 0.35 : expression === 'smug' && side > 0 ? 0.25 : 0
  const angry = style.brows === 'angry' || expression === 'fierce' || expression === 'squint'
  const y = eye.y - layout.eyeHeight * spec.height * (1.05 + lift)
  context.save()
  context.translate(eye.x, y)
  context.scale(side * w, w)
  context.beginPath()
  if (angry) {
    context.moveTo(-0.85, 0.32)
    context.quadraticCurveTo(0.1, -0.12, 0.95, -0.35)
  } else {
    context.moveTo(-0.8, 0.05)
    context.quadraticCurveTo(0.05, -0.38, 0.9, -0.05)
  }
  context.strokeStyle = shade(style.hairColor, -0.45)
  context.lineWidth = { soft: 0.16, bold: 0.3, angry: 0.24, thin: 0.09 }[style.brows]
  context.stroke()
  context.restore()
}

/** `cute` faces rest on a small cat mouth; the rest on a short, relaxed line. */
function drawMouth(context: CanvasRenderingContext2D, layout: FaceLayout, expression: Expression, cute: boolean) {
  const { x, y } = layout.mouth
  const s = layout.eyeWidth * 0.42
  context.save()
  context.translate(x, y)
  context.scale(s, s)
  context.strokeStyle = ink
  context.fillStyle = '#7a2638'
  context.lineWidth = 0.22
  context.beginPath()
  switch (expression) {
    case 'happy':
      context.moveTo(-0.9, -0.2)
      context.quadraticCurveTo(0, 1.4, 0.9, -0.2)
      context.closePath()
      context.fill()
      context.stroke()
      break
    case 'shock':
      context.ellipse(0, 0.2, 0.42, 0.62, 0, 0, Math.PI * 2)
      context.fill()
      context.stroke()
      break
    case 'squint':
    case 'ko':
      context.moveTo(-0.9, 0.1)
      for (let step = 1; step <= 6; step++) context.lineTo(-0.9 + step * 0.3, step % 2 ? -0.18 : 0.12)
      context.stroke()
      break
    case 'fierce':
      context.rect(-0.75, -0.18, 1.5, 0.5)
      context.fillStyle = '#ffffff'
      context.fill()
      context.stroke()
      context.beginPath()
      context.moveTo(-0.25, -0.18); context.lineTo(-0.25, 0.32)
      context.moveTo(0.25, -0.18); context.lineTo(0.25, 0.32)
      context.lineWidth = 0.1
      context.stroke()
      break
    case 'smug':
      context.moveTo(-0.6, 0.1)
      context.quadraticCurveTo(0.2, 0.35, 0.75, -0.25)
      context.stroke()
      break
    default:
      if (!cute) {
        // A short, faintly smiling line, offset to one side for a little attitude.
        context.lineWidth = 0.17
        context.moveTo(-0.5, 0.02)
        context.quadraticCurveTo(0.05, 0.2, 0.6, -0.06)
        context.stroke()
        break
      }
      // A small cat mouth.
      context.moveTo(-0.7, -0.05)
      context.quadraticCurveTo(-0.35, 0.4, 0, 0)
      context.quadraticCurveTo(0.35, 0.4, 0.7, -0.05)
      context.stroke()
  }
  context.restore()
}

function drawMarks(context: CanvasRenderingContext2D, layout: FaceLayout, style: FaceStyle) {
  const [left, right] = layout.eyes
  const w = layout.eyeWidth
  const cheekY = layout.cheek
  context.save()
  switch (style.marks) {
    case 'blush':
      for (const eye of [left, right]) {
        const gradient = context.createRadialGradient(eye.x, cheekY, 0, eye.x, cheekY, w * 0.95)
        gradient.addColorStop(0, 'rgba(255,110,140,0.6)')
        gradient.addColorStop(1, 'rgba(255,110,140,0)')
        context.fillStyle = gradient
        context.beginPath()
        context.ellipse(eye.x, cheekY, w * 0.95, w * 0.55, 0, 0, Math.PI * 2)
        context.fill()
        context.strokeStyle = 'rgba(230,70,110,0.75)'
        context.lineWidth = w * 0.06
        for (let line = -1; line <= 1; line++) {
          context.beginPath()
          context.moveTo(eye.x + line * w * 0.28 - w * 0.08, cheekY + w * 0.16)
          context.lineTo(eye.x + line * w * 0.28 + w * 0.1, cheekY - w * 0.16)
          context.stroke()
        }
      }
      break
    case 'freckles':
      context.fillStyle = 'rgba(150,80,50,0.75)'
      for (const eye of [left, right]) {
        for (const [dx, dy] of [[-0.4, 0], [0, -0.15], [0.35, 0.05], [-0.15, 0.25], [0.2, 0.3]]) {
          context.beginPath()
          context.arc(eye.x + dx * w, cheekY + dy * w, w * 0.06, 0, Math.PI * 2)
          context.fill()
        }
      }
      break
    case 'bandage': {
      context.translate(right.x - w * 0.1, cheekY)
      context.rotate(-0.5)
      context.fillStyle = '#f3dcc0'
      context.strokeStyle = '#b48d6a'
      context.lineWidth = w * 0.05
      context.beginPath()
      context.roundRect(-w * 0.75, -w * 0.24, w * 1.5, w * 0.48, w * 0.2)
      context.fill()
      context.stroke()
      context.fillStyle = '#e0c3a2'
      context.fillRect(-w * 0.22, -w * 0.2, w * 0.44, w * 0.4)
      break
    }
    case 'whiskers':
      context.strokeStyle = ink
      context.lineWidth = w * 0.08
      for (const [eye, side] of [[left, -1], [right, 1]] as const) {
        for (const tilt of [-0.18, 0, 0.18]) {
          context.beginPath()
          context.moveTo(eye.x - side * w * 0.1, cheekY + tilt * w * 1.4)
          context.lineTo(eye.x + side * w * 0.75, cheekY + tilt * w * 2.2)
          context.stroke()
        }
      }
      break
    case 'stripe':
      context.fillStyle = '#e0304e'
      for (const eye of [left, right]) {
        for (const dy of [0, w * 0.3]) context.fillRect(eye.x - w * 0.45, cheekY - w * 0.2 + dy, w * 0.9, w * 0.13)
      }
      break
    case 'heart':
      context.fillStyle = '#ff4f8a'
      context.translate(right.x + w * 0.35, cheekY)
      context.scale(w * 0.32, w * 0.32)
      context.beginPath()
      context.moveTo(0, 0.6)
      context.bezierCurveTo(-1.2, -0.2, -0.5, -1.1, 0, -0.45)
      context.bezierCurveTo(0.5, -1.1, 1.2, -0.2, 0, 0.6)
      context.fill()
      break
  }
  context.restore()
}

function star(context: CanvasRenderingContext2D, x: number, y: number, outer: number, inner: number, points: number) {
  for (let point = 0; point < points * 2; point++) {
    const radius = point % 2 ? inner : outer
    const angle = point / (points * 2) * Math.PI * 2 - Math.PI / 2
    const px = x + Math.cos(angle) * radius
    const py = y + Math.sin(angle) * radius
    if (point) context.lineTo(px, py)
    else context.moveTo(px, py)
  }
  context.closePath()
}

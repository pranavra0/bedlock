import { CanvasTexture, SpriteMaterial, SRGBColorSpace } from 'three'
import { pilotRigs, type Rig } from '../../packages/content/rigs/pilot'

// Simple silhouettes on a 256px canvas, independent of platform symbol fonts.
const glyphs: Record<Rig, string> = {
  kite: 'M128 28 L228 108 L150 166 L128 218 L106 166 L28 108 Z M128 28 L128 158 M28 108 L228 108',
  anchor: 'M112 30 H144 V112 H184 V140 H144 V190 Q182 184 196 152 L182 156 L204 110 L230 154 L216 150 Q204 216 128 232 Q52 216 40 150 L26 154 L52 110 L74 156 L60 152 Q74 184 112 190 V140 H72 V112 H112 Z',
  tether: 'M54 30 H144 V58 H82 V172 Q82 206 120 206 Q158 206 158 172 V100 L130 130 L110 110 L186 34 V172 Q186 234 120 234 Q54 234 54 172 Z',
  comet: 'M34 30 L134 70 L116 32 L222 138 Q250 178 216 214 Q180 250 140 222 L32 116 L72 134 Z',
  seraph: 'M128 8 L156 98 L246 60 L182 146 L210 218 L128 178 L46 218 L74 146 L10 60 L100 98 Z',
  keel: 'M132 28 Q192 82 202 172 H64 Q118 130 132 28 Z M38 194 H218 V216 H38 Z',
}

const materials = new Map<Rig, SpriteMaterial>()

/** Bold, outlined silhouettes match patch icons while depicting each rig's equipment. */
export function rigBadgeMaterial(rig: Rig) {
  let material = materials.get(rig)
  if (material) return material
  const { color } = pilotRigs[rig]
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const g = canvas.getContext('2d')!
  const glyph = new Path2D(glyphs[rig])
  const dark = (Math.round(((color >> 16) & 255) * 0.35) << 16) |
    (Math.round(((color >> 8) & 255) * 0.35) << 8) | Math.round((color & 255) * 0.35)
  g.strokeStyle = '#' + dark.toString(16).padStart(6, '0')
  g.fillStyle = '#' + color.toString(16).padStart(6, '0')
  // Match the patch stroke in canvas pixels, with room for its rounded outer edge.
  const glyphScale = 0.8
  g.translate(128, 128)
  g.scale(glyphScale, glyphScale)
  g.translate(-128, -128)
  g.lineWidth = (120 * (256 - 28) / 512) / glyphScale
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.stroke(glyph)
  g.fill(glyph)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  material = new SpriteMaterial({ map: texture, alphaTest: 0.5 })
  materials.set(rig, material)
  return material
}

import { CanvasTexture, SRGBColorSpace } from 'three'
import { pilotPatches, type Patch } from '../../packages/content/patches/pilot'
import { patchGlyphs } from './patch-glyphs'

const size = 256
const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')
const darker = (color: number) => hex(
  (Math.round(((color >> 16) & 0xff) * 0.35) << 16) |
  (Math.round(((color >> 8) & 0xff) * 0.35) << 8) |
  Math.round((color & 0xff) * 0.35),
)
const downRed = '#ff3b3b'

/** An oversized, color-filled glyph with a darker outline. Down-patches add a red minus marker. */
function draw(patch: Patch, down: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const middle = size / 2
  const glyph = new Path2D(patchGlyphs[patch])
  const box = size - 28
  g.save()
  g.translate(middle - box / 2, middle - box / 2)
  g.scale(box / 512, box / 512)
  g.lineJoin = 'round'
  g.lineWidth = 120
  g.strokeStyle = darker(pilotPatches[patch].color)
  g.stroke(glyph)
  g.fillStyle = down ? '#8d8796' : hex(pilotPatches[patch].color)
  g.fill(glyph)
  g.restore()
  if (down) {
    const x = size - 58, y = size - 58
    g.beginPath()
    g.arc(x, y, 46, 0, Math.PI * 2)
    g.fillStyle = downRed
    g.fill()
    g.lineWidth = 14
    g.strokeStyle = '#050507'
    g.stroke()
    g.fillStyle = '#ffffff'
    g.fillRect(x - 27, y - 8, 54, 16)
  }
  return canvas
}

const canvases = new Map<string, HTMLCanvasElement>()
const textures = new Map<string, CanvasTexture>()
const urls = new Map<string, string>()

export function patchBadgeCanvas(patch: Patch, down = false) {
  const key = patch + (down ? '-' : '+')
  let canvas = canvases.get(key)
  if (!canvas) canvases.set(key, canvas = draw(patch, down))
  return canvas
}

export function patchBadgeTexture(patch: Patch, down = false) {
  const key = patch + (down ? '-' : '+')
  let texture = textures.get(key)
  if (!texture) {
    texture = new CanvasTexture(patchBadgeCanvas(patch, down))
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = 4
    textures.set(key, texture)
  }
  return texture
}

/** The badge as an image URL, for the HUD and notices. */
export function patchBadgeUrl(patch: Patch, down = false) {
  const key = patch + (down ? '-' : '+')
  let url = urls.get(key)
  if (!url) urls.set(key, url = patchBadgeCanvas(patch, down).toDataURL())
  return url
}

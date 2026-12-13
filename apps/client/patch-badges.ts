import { CanvasTexture, SRGBColorSpace } from 'three'
import { pilotAbilities, type Ability } from '../../packages/content/abilities/pilot'
import { patchIds, pilotPatches, type Patch } from '../../packages/content/patches/pilot'
import { abilityGlyphs } from './ability-glyphs'
import { patchGlyphs } from './patch-glyphs'

const size = 256
const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')
const darker = (color: number) => hex(
  (Math.round(((color >> 16) & 0xff) * 0.35) << 16) |
  (Math.round(((color >> 8) & 0xff) * 0.35) << 8) |
  Math.round((color & 0xff) * 0.35),
)
const downRed = '#ff3b3b'
const glyphOutline = 120

function drawGlyph(g: CanvasRenderingContext2D, glyph: Path2D, color: number, fill = hex(color)) {
  g.lineJoin = 'round'
  g.lineWidth = glyphOutline
  g.strokeStyle = darker(color)
  g.stroke(glyph)
  g.fillStyle = fill
  g.fill(glyph)
}

const abilityTextures = new Map<Ability, CanvasTexture>()

/** The same colored ink as patches, framed so an ability reads as equipment. */
export function abilityBadgeTexture(ability: Ability) {
  let texture = abilityTextures.get(ability)
  if (texture) return texture
  const { color } = pilotAbilities[ability]
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  g.beginPath()
  g.roundRect(24, 24, 208, 208, 41)
  g.strokeStyle = darker(color)
  g.lineWidth = 39
  g.stroke()
  g.strokeStyle = hex(color)
  g.lineWidth = 19
  g.stroke()

  const glyph = new Path2D(abilityGlyphs[ability])
  g.translate(128, 128)
  g.scale(0.265, 0.265)
  g.translate(-256, -256)
  drawGlyph(g, glyph, color)
  texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  abilityTextures.set(ability, texture)
  return texture
}

export function glyphBadgeCanvas(path: string, color: number, fill = hex(color)) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const middle = size / 2
  const glyph = new Path2D(path)
  const box = size - 28
  g.save()
  g.translate(middle - box / 2, middle - box / 2)
  g.scale(box / 512, box / 512)
  drawGlyph(g, glyph, color, fill)
  g.restore()
  return canvas
}

/** An oversized, color-filled glyph with a darker outline. Down-patches add a red minus marker. */
function draw(patch: Patch, down: boolean) {
  const canvas = glyphBadgeCanvas(patchGlyphs[patch], pilotPatches[patch].color, down ? '#8d8796' : undefined)
  if (down) {
    const g = canvas.getContext('2d')!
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

/** The All patch: a wheel of every kind's color with a white star, larger than a normal badge reads. */
function drawAll() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const middle = size / 2, radius = middle - 14
  const step = Math.PI * 2 / patchIds.length
  patchIds.forEach((id, index) => {
    g.beginPath()
    g.moveTo(middle, middle)
    g.arc(middle, middle, radius, index * step - Math.PI / 2, (index + 1) * step - Math.PI / 2)
    g.closePath()
    g.fillStyle = hex(pilotPatches[id].color)
    g.fill()
  })
  g.beginPath()
  g.arc(middle, middle, radius, 0, Math.PI * 2)
  g.lineWidth = 16
  g.strokeStyle = '#050507'
  g.stroke()
  g.beginPath()
  for (let point = 0; point < 10; point++) {
    const angle = point * Math.PI / 5 - Math.PI / 2
    const reach = point % 2 ? radius * 0.26 : radius * 0.62
    g.lineTo(middle + Math.cos(angle) * reach, middle + Math.sin(angle) * reach)
  }
  g.closePath()
  g.fillStyle = '#ffffff'
  g.fill()
  g.lineWidth = 10
  g.stroke()
  return canvas
}

let allTexture: CanvasTexture | undefined
export function allPatchBadgeTexture() {
  if (!allTexture) {
    allTexture = new CanvasTexture(drawAll())
    allTexture.colorSpace = SRGBColorSpace
    allTexture.anisotropy = 4
  }
  return allTexture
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

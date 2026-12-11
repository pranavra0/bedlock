import { CanvasTexture, DoubleSide, MeshBasicMaterial, SRGBColorSpace } from 'three'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'

/** One drawing per item, reused by HUD cards, the store and ground pickups. Points sit on a 100 x 40 grid. */
type Points = readonly (readonly [number, number])[]

export const weaponShapes: Record<PilotWeapon, Points> = {
  pistol: [[10, 2], [94, 2], [94, 15], [58, 15], [52, 22], [46, 40], [28, 40], [34, 15], [10, 15]],
  smg: [[0, 12], [20, 12], [20, 6], [86, 6], [86, 12], [100, 12], [100, 21], [70, 21], [66, 40], [52, 40], [57, 21],
    [42, 21], [38, 32], [28, 32], [28, 21], [0, 21]],
  shotgun: [[0, 10], [30, 10], [30, 5], [100, 5], [100, 13], [74, 13], [74, 21], [56, 21], [56, 13], [44, 17], [38, 34],
    [26, 34], [24, 18], [0, 24]],
  sniper: [[0, 17], [8, 11], [28, 11], [28, 8], [36, 3], [64, 3], [68, 8], [68, 11], [100, 11], [100, 16], [62, 16],
    [56, 24], [52, 37], [40, 37], [40, 24], [26, 24], [18, 34], [8, 34], [10, 17]],
  launcher: [[0, 6], [88, 6], [100, 13], [100, 20], [88, 27], [62, 27], [58, 40], [42, 40], [46, 27], [0, 27]],
}

export function clipPath(points: Points) {
  const maxX = Math.max(...points.map(point => point[0]))
  const maxY = Math.max(...points.map(point => point[1]))
  return `polygon(${points.map(([x, y]) => `${(x / maxX * 100).toFixed(1)}% ${(y / maxY * 100).toFixed(1)}%`).join(', ')})`
}

/** Flat cutouts for pickups that aren't guns. */
export const symbolShapes = {
  health: [[34, 0], [66, 0], [66, 34], [100, 34], [100, 66], [66, 66], [66, 100], [34, 100], [34, 66], [0, 66], [0, 34],
    [34, 34]] as Points,
  armor: [[0, 8], [50, 0], [100, 8], [94, 62], [50, 100], [6, 62]] as Points,
  ability: [[25, 2], [75, 2], [100, 50], [75, 98], [25, 98], [0, 50]] as Points,
}

const paper = '#fff4dc'
const ink = '#08080c'

/** A paper-filled cutout with a heavy ink outline, ready for a double-sided plane. */
export function cutoutMaterial(points: Points, aspect: number, fill = paper) {
  const height = 160
  const width = Math.round(height * aspect)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const pad = 16
  const maxY = Math.max(...points.map(point => point[1]))
  const maxX = Math.max(...points.map(point => point[0]))
  ctx.beginPath()
  points.forEach(([x, y], index) => {
    const px = pad + x / maxX * (width - pad * 2)
    const py = pad + y / maxY * (height - pad * 2)
    if (index) ctx.lineTo(px, py)
    else ctx.moveTo(px, py)
  })
  ctx.closePath()
  ctx.lineJoin = 'round'
  ctx.lineWidth = 22
  ctx.strokeStyle = ink
  ctx.stroke()
  ctx.fillStyle = fill
  ctx.fill()
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return new MeshBasicMaterial({ map, transparent: true, alphaTest: 0.4, side: DoubleSide, toneMapped: false })
}

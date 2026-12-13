import { paradisoDocument } from '../../packages/content/maps/edited-paradiso'
import { decodeSolid, transformPoint, transformedSolid } from '../../packages/content/maps/world-document'
import type { StageHeightfield } from '../../packages/shared/physics/stage'
import type { ArenaMap } from '../../packages/content/maps/arena'
import { colosseum, garden, lake, paradiso, skyIslands } from '../../packages/content/maps/paradiso/island'
import { regions, type PlanPoint, type RegionId } from '../../packages/content/maps/paradiso/plan'
import { sampleHeightfield } from '../../packages/shared/physics/heightfield'

export const span = 510
const colors: Record<RegionId, string> = {
  peak: '#b2bbd4', sunburst: '#ffc888', bloom: '#acd964', ruins: '#ed9664',
  highlands: '#63bb8c', cloudport: '#8fcddd', garden: '#a0f5cb', underground: '#715583',
}
const centers: Record<RegionId, number[]> = {
  peak: [12,-130], sunburst: [6,-14], bloom: [-118,68], ruins: [48,151],
  highlands: [-103,-98], cloudport: [128,-30], garden: [garden.x, garden.z], underground: [-46,-64],
}
export const districts = regions.map(({ id, name }) => ({ name, id, x: centers[id][0], z: centers[id][1] }))

// Paint once in world coordinates. Roads and hill shading use the same samples as the stage.
export function islandChart(map: ArenaMap) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = span * 3
  const c = canvas.getContext('2d')!
  const { landscape, objects } = paradisoDocument
  const surface = decodeSolid(landscape.surface) as StageHeightfield
  const lines = objects.flatMap(({ visual, region, transform, pivot }) => {
    if (!visual || !('solid' in visual) || !('path' in visual.solid)) return []
    const { path, width } = visual.solid
    return [{ region, width: width * transform.scale.x, points: path.map(p => transformPoint(p, transform, pivot)) }]
  })
  c.scale(3,3)
  c.translate(span/2,span/2)
  c.lineJoin = c.lineCap = 'round'
  function path(points: readonly PlanPoint[], closed = false) {
    c.beginPath()
    for (const p of points) c.lineTo(p.x,p.z)
    if (closed) c.closePath()
  }
  function stroke(color: string, width: number) {
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  function fill(color: string) {
    c.fillStyle = color
    c.fill()
  }
  function disc(x: number, z: number, radius: number, color: string) {
    c.beginPath()
    c.arc(x,z,radius,0,Math.PI*2)
    fill(color)
  }
  path(landscape.outline,true)
  stroke('#83edff33',26)
  stroke('#65d9e9',13)
  stroke('#fff6d4',6)
  fill('#b4d480')
  c.save()
  c.clip()
  for (const region of regions) {
    if (region.id === 'garden' || region.id === 'underground') continue
    path(region.outline,true)
    fill(colors[region.id])
  }
  // Rasterize the hill shading once and composite it under the roads and landmarks.
  const shade = document.createElement('canvas')
  shade.width = 370
  shade.height = 384
  const shadeContext = shade.getContext('2d')!
  const pixels = shadeContext.createImageData(shade.width, shade.height)
  const snow = [255, 253, 242]
  const lit = [255, 252, 211]
  const shadow = [70, 49, 93]
  const height = (x: number, z: number) => sampleHeightfield(surface, x, z) ?? 0
  for (let row = 0; row < shade.height; row++) {
    for (let col = 0; col < shade.width; col++) {
      const x = col - 190, z = row - 192
      const y = height(x, z)
      const slope = height(x + 1, z + 1) - y
      const color = y > 100 ? snow : slope < 0 ? lit : shadow
      const opacity = y > 100 ? .85 : Math.min(.42, Math.abs(slope) * .19) + (y % 8 < .32 && y > 0 ? .1 : 0)
      const index = (row * shade.width + col) * 4
      pixels.data.set(color, index)
      pixels.data[index + 3] = opacity * 255
    }
  }
  shadeContext.putImageData(pixels, 0, 0)
  c.imageSmoothingEnabled = false
  c.drawImage(shade, -190, -192)
  c.imageSmoothingEnabled = true
  path(paradiso().water.flume)
  stroke('#6adcec',6)
  disc(lake.x,lake.z,lake.radius,'#49c4e3')
  stroke('#fcf1be',2)
  c.restore()
  for (const line of lines) {
    if (line.region !== 'roads') continue
    path(line.points)
    stroke('#63466280',line.width+1.2)
    stroke('#fff4ce',line.width)
    stroke('#d5a986',.65)
  }
  for (const { visual, region, transform, pivot } of objects) {
    if (!visual || !('solid' in visual) || !('size' in visual.solid) || 'heights' in visual.solid) continue
    const part = transformedSolid(visual.solid,transform,pivot)
    if (!('size' in part) || 'heights' in part || part.size.y<4 || part.size.x<2 || part.size.z<2 ||
        part.center.y<0 || region==='underground' || part.size.x>44 || part.size.z>44) continue
    c.save()
    c.translate(part.center.x,part.center.z)
    if (part.rotation) c.rotate(-2*Math.atan2(part.rotation.y,part.rotation.w))
    const {x,z}=part.size
    c.fillStyle='#45385e80'
    c.fillRect(-x/2+1,-z/2+2,x,z)
    c.fillStyle='#fff5de'
    c.fillRect(-x/2,-z/2,x,z)
    c.fillStyle=colors[region as RegionId] ?? '#f6b97b'
    c.fillRect(-x/2+1,-z/2+1,x-2,z-2)
    c.restore()
  }
  disc(colosseum.x,colosseum.z,colosseum.wall,'#b66353')
  stroke('#ffdb93',5)
  disc(colosseum.x,colosseum.z,colosseum.inner,'#f9c577')
  stroke('#fff1bb',2)
  for (const line of lines) {
    if (line.region !== 'underground') continue
    path(line.points)
    stroke('#37285999',4)
    c.setLineDash([3,3])
    stroke('#e9bbff',1.8)
    c.setLineDash([])
  }
  for (const rail of map.traversal?.rails ?? []) {
    path(rail.path)
    stroke('#245074', 3.1)
    stroke('#5ffff3', 1.6)
  }
  for (const island of skyIslands) {
    path([island.launch,island])
    c.setLineDash([1,5])
    stroke('#fff',1.5)
    c.setLineDash([])
    disc(island.x,island.z,island.width/2,colors.garden)
    stroke('#fff9d6',3)
  }
  return { canvas, surface }
}

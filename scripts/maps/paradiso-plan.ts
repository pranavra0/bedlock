// Draws Paradiso's world plan (packages/content/maps/paradiso/plan.ts) as a plan view and a
// west-to-east section. Run: npx tsx scripts/maps/paradiso-plan.ts <out.svg>
import { writeFileSync } from 'node:fs'
import { centralSectionZ, exchange, paradiso, ravine, rooms, sunsetSpires, tunnels } from '../../packages/content/maps/paradiso/island'
import { sampleHeightfield } from '../../packages/shared/physics/heightfield'
import {
  islandOutline, landmarks, layerOf, links, oneWayKinds, regions, sites,
  type Layer, type LinkKind, type PlanPoint,
} from '../../packages/content/maps/paradiso/plan'

const out = process.argv[2]
if (!out) throw new Error('Usage: npx tsx scripts/maps/paradiso-plan.ts <out.svg>')
const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')

const kindStyle: Record<LinkKind, { color: number; width: number; dash?: string; label: string }> = {
  'subway-rail': { color: 0x6a4fb0, width: 3, label: 'Subway rail' },
  'stunt-rail': { color: 0xe0a800, width: 3, label: 'Stunt rail' },
  road: { color: 0x4a4f5c, width: 3.5, label: 'Road' },
  ground: { color: 0x8c8478, width: 1.6, dash: '5 4', label: 'Ground route' },
  tunnel: { color: 0x2e3152, width: 2, dash: '2 3', label: 'Tunnel / opening' },
  air: { color: 0x3683aa, width: 2, dash: '3 3', label: 'Roof or ledge flight' },
  cannon: { color: 0x15804a, width: 3, label: 'Launch cannon' },
  updraft: { color: 0x22b5c4, width: 2.4, dash: '8 3', label: 'Updraft' },
  turbine: { color: 0xd264b8, width: 2.4, dash: '1 5', label: 'Turbine' },
  slide: { color: 0x1d9e94, width: 2.4, label: 'Downhill slide' },
  dive: { color: 0x7f9fe0, width: 2, dash: '10 4', label: 'Dive' },
}
const layerColor: Record<Layer, number> = { deep: 0x3b3f6b, surface: 0x4f8a45, elevated: 0xe0702a, sky: 0x2f86d6 }

const siteById = new Map(sites.map(site => [site.id, site]))
const svg: string[] = []
const W = 1560, H = 1210
svg.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`)
svg.push(`<rect width="${W}" height="${H}" fill="#f7f4ec"/>`)

// Plan view, north up, including the offshore islands.
const P = { left: 30, top: 60, scale: 1.6 }
const px = (x: number) => P.left + (x + 250) * P.scale
const pz = (z: number) => P.top + (z + 210) * P.scale
const poly = (outline: readonly PlanPoint[]) => outline.map(({ x, z }) => `${px(x).toFixed(1)},${pz(z).toFixed(1)}`).join(' ')
svg.push(`<text x="${P.left}" y="36" font-size="22" font-weight="700" fill="#27313f">Paradiso — plan view</text>`)
svg.push(`<text x="${P.left + 300}" y="36" font-size="13" fill="#5a5f6e">500 × 460 units shown · north up · grid every 50</text>`)
svg.push(`<rect x="${px(-250)}" y="${pz(-210)}" width="${500 * P.scale}" height="${460 * P.scale}" fill="#9fc8ec"/>`)
for (let g = -200; g <= 200; g += 50) {
  svg.push(`<line x1="${px(g)}" y1="${pz(-210)}" x2="${px(g)}" y2="${pz(250)}" stroke="#ffffff" stroke-opacity="0.35"/>`)
  svg.push(`<line x1="${px(-250)}" y1="${pz(g)}" x2="${px(250)}" y2="${pz(g)}" stroke="#ffffff" stroke-opacity="0.35"/>`)
}
svg.push(`<polygon points="${poly(islandOutline)}" fill="#e9dcc0"/>`)
// Surface regions, the city last so its circle reads; then the layers above and below.
const order = [...regions.filter(({ id }) => !['sunburst', 'underground', 'garden'].includes(id)), ...regions.filter(({ id }) => id === 'sunburst')]
for (const region of order) {
  svg.push(`<polygon points="${poly(region.outline)}" fill="${hex(region.palette.planes[0])}" fill-opacity="0.75" stroke="#ffffff" stroke-width="2"/>`)
}
svg.push(`<polygon points="${poly(islandOutline)}" fill="none" stroke="#9a7556" stroke-width="3"/>`)
for (const region of regions) {
  if (region.id === 'underground')
    svg.push(`<polygon points="${poly(region.outline)}" fill="none" stroke="${hex(region.palette.planes[0])}" stroke-width="2.5" stroke-dasharray="10 6"/>`)
  else if (region.id === 'garden') {
    svg.push(`<polygon points="${poly(region.outline)}" fill="none" stroke="#2f86d6" stroke-width="2.5" stroke-dasharray="3 5"/>`)
    for (const islet of region.islets ?? []) svg.push(`<polygon points="${poly(islet)}" fill="#9fe0b8" stroke="#2f86d6" stroke-width="2"/>`)
  }
}
const regionLabels: Record<string, PlanPoint> = {
  sunburst: { x: 60, z: 30 }, peak: { x: 40, z: -185 }, highlands: { x: -195, z: -150 }, bloom: { x: -195, z: 150 },
  ruins: { x: 60, z: 185 }, cloudport: { x: 150, z: -100 }, underground: { x: -60, z: 85 }, garden: { x: -75, z: -20 },
}
for (const region of regions) {
  const at = regionLabels[region.id]
  const color = region.id === 'garden' ? '#2f86d6' : region.id === 'underground' ? '#2e3152' : '#27313f'
  svg.push(`<text x="${px(at.x)}" y="${pz(at.z)}" font-size="15" font-weight="700" fill="${color}" ${region.id === 'underground' || region.id === 'garden' ? 'font-style="italic"' : ''}>${region.name}</text>`)
}

const ravineTrace = ravine.map(({ x, z }) => `${px(x)},${pz(z)}`).join(' ')
svg.push(`<polyline points="${ravineTrace}" fill="none" stroke="#416f82" stroke-width="10" opacity="0.3"/>`)
for (const spire of sunsetSpires) {
  svg.push(`<ellipse cx="${px(spire.x)}" cy="${pz(spire.z)}" rx="${spire.width * P.scale / 2}" ry="${spire.depth * P.scale / 2}" fill="#ae6d4c" stroke="#593d35"/>`)
}
svg.push(`<line x1="${px(-84)}" x2="${px(85)}" y1="${pz(centralSectionZ)}" y2="${pz(centralSectionZ)}" stroke="#27313f" stroke-width="1.5" stroke-dasharray="6 5"/>`)

function arrowHead(x1: number, y1: number, x2: number, y2: number, color: string) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, span = Math.hypot(dx, dy) || 1
  const ux = dx / span, uy = dy / span, s = 7
  return `<polygon points="${mx + ux * s},${my + uy * s} ${mx - ux * s - uy * s * 0.7},${my - uy * s + ux * s * 0.7} ${mx - ux * s + uy * s * 0.7},${my - uy * s - ux * s * 0.7}" fill="${color}"/>`
}
function drawLinks(project: (id: string) => [number, number]) {
  const order: LinkKind[] = ['ground', 'road', 'air', 'tunnel', 'subway-rail', 'stunt-rail', 'slide', 'dive', 'turbine', 'updraft', 'cannon']
  for (const kind of order) for (const link of links.filter(link => link.kind === kind)) {
    const style = kindStyle[kind], color = hex(style.color)
    const points = link.path.map(project)
    svg.push(`<polyline points="${points.map(p => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${style.width}" stroke-linejoin="round" stroke-linecap="round"${style.dash ? ` stroke-dasharray="${style.dash}"` : ''}/>`)
    if (oneWayKinds.has(kind)) for (let i = 0; i < points.length - 1; i++) svg.push(arrowHead(...points[i], ...points[i + 1], color))
  }
}
const planOf = (id: string): [number, number] => { const { x, z } = siteById.get(id)!.position; return [px(x), pz(z)] }
drawLinks(planOf)
for (const site of sites) {
  const [x, y] = planOf(site.id), layer = layerOf(site.position.y)
  svg.push(`<circle cx="${x}" cy="${y}" r="5" fill="${hex(layerColor[layer])}" stroke="#ffffff" stroke-width="1.5"/>`)
  svg.push(`<text x="${x + 7}" y="${y - 6}" font-size="10" fill="#27313f" stroke="#f7f4ec" stroke-width="2.5" paint-order="stroke">${site.id}</text>`)
}
const star = (x: number, y: number, r: number) => Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r
  return `${(x + Math.cos(a) * rr).toFixed(1)},${(y + Math.sin(a) * rr).toFixed(1)}`
}).join(' ')
for (const landmark of landmarks) {
  const x = px(landmark.position.x), y = pz(landmark.position.z)
  svg.push(`<polygon points="${star(x, y, 11)}" fill="#ffc93c" stroke="#27313f" stroke-width="1.5"/>`)
  svg.push(`<text x="${x + 13}" y="${y + 16}" font-size="12" font-weight="700" fill="#27313f" stroke="#ffffff" stroke-width="3" paint-order="stroke">${landmark.name} (${landmark.top})</text>`)
}

// Cross-section through the Exchange. Sample the actual terrain and mark the slabs through this cut.
const S = { left: 860, top: 70, width: 680, yScale: 8.5, top_y: 36 }
const sx = (x: number) => S.left + (x + 84) / 169 * S.width
const sy = (y: number) => S.top + (S.top_y - y) * S.yScale
svg.push(`<text x="${S.left}" y="36" font-size="22" font-weight="700" fill="#27313f">Exchange cross-section</text>`)
svg.push(`<text x="${S.left}" y="54" font-size="13" fill="#5a5f6e">Facing north at z = ${centralSectionZ} · Concourse opens off this floor farther south</text>`)
for (let y = -20; y <= 30; y += 5) {
  svg.push(`<line x1="${S.left}" x2="${S.left + S.width}" y1="${sy(y)}" y2="${sy(y)}" stroke="#c8c6bb" stroke-width="1"/>`)
  svg.push(`<text x="${S.left - 6}" y="${sy(y) + 4}" font-size="11" text-anchor="end" fill="#5a5f6e">${y}</text>`)
}
const { surface } = paradiso()
const ground = Array.from({ length: 170 }, (_, i) => {
  const x = i - 84, y = sampleHeightfield(surface, x, centralSectionZ) ?? 0
  return `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`
}).join(' ')
svg.push(`<polygon points="${sx(-84)},${sy(-20)} ${ground} ${sx(85)},${sy(-20)}" fill="#caaf8e"/>`)
const left = exchange.x - exchange.width / 2, right = exchange.x + exchange.width / 2
for (const y of [exchange.lower, exchange.middle, exchange.crossing, exchange.roof]) {
  svg.push(`<rect x="${sx(left)}" y="${sy(y)}" width="${sx(right) - sx(left)}" height="${1.25 * S.yScale}" fill="#4a4f5c"/>`)
}
svg.push(`<path d="M ${sx(right - 1)} ${sy(exchange.crossing)} L ${sx(39)} ${sy(12)}" stroke="#4a4f5c" stroke-width="6"/>`)
for (const [x, y, name] of [
  [-79, 9, 'Bloom bank'], [-35, 26, 'Exchange roof'], [-28, 10.8, 'Lower opening'],
  [6, 17, 'Upper bridge'], [5, -8, 'Ravine floor'], [39, 14, 'East-bank street'],
] as const) svg.push(`<text x="${sx(x)}" y="${sy(y)}" font-size="12" fill="#27313f">${name}</text>`)

// Legend.
const L = { left: 860, top: sy(-20) + 40 }
svg.push(`<text x="${L.left}" y="${L.top}" font-size="15" font-weight="700" fill="#27313f">Connections (arrows: one-way)</text>`)
Object.entries(kindStyle).forEach(([kind, style], index) => {
  const x = L.left + (index % 3) * 230, y = L.top + 22 + Math.floor(index / 3) * 22
  svg.push(`<line x1="${x}" y1="${y - 4}" x2="${x + 36}" y2="${y - 4}" stroke="${hex(style.color)}" stroke-width="${style.width}"${style.dash ? ` stroke-dasharray="${style.dash}"` : ''}/>`)
  if (oneWayKinds.has(kind as LinkKind)) svg.push(arrowHead(x, y - 4, x + 36, y - 4, hex(style.color)))
  svg.push(`<text x="${x + 44}" y="${y}" font-size="12" fill="#27313f">${style.label}</text>`)
})
const layerTop = L.top + 22 + Math.ceil(Object.keys(kindStyle).length / 3) * 22 + 8
Object.entries(layerColor).forEach(([layer, color], index) => {
  const x = L.left + index * 150
  svg.push(`<circle cx="${x + 6}" cy="${layerTop}" r="5" fill="${hex(color)}"/>`)
  svg.push(`<text x="${x + 16}" y="${layerTop + 4}" font-size="12" fill="#27313f">${layer} site</text>`)
})
svg.push(`<polygon points="${star(L.left + 6, layerTop + 24, 8)}" fill="#ffc93c" stroke="#27313f"/>`)
svg.push(`<text x="${L.left + 18}" y="${layerTop + 28}" font-size="12" fill="#27313f">Landmark (top height)</text>`)

const U = { left: 38, top: 887, scale: 2.04 }
const ux = (x: number) => U.left + (x + 145) * U.scale
const uz = (z: number) => U.top + (z + 110) * 1.42
svg.push(`<text x="${U.left}" y="${U.top - 32}" font-size="22" font-weight="700" fill="#27313f">Underground</text>`)
svg.push(`<text x="${U.left + 190}" y="${U.top - 32}" font-size="13" fill="#5a5f6e">Room floors and doors · north up</text>`)
for (const room of rooms) {
  svg.push(`<rect x="${ux(room.x0)}" y="${uz(room.z0)}" width="${ux(room.x1) - ux(room.x0)}" height="${uz(room.z1) - uz(room.z0)}" fill="#dedcee" stroke="#4a4f6a" stroke-width="1.4"/>`)
}
for (const tunnel of tunnels.filter(({ region }) => region === 'underground')) {
  const tone = ['grotto-cistern', 'south-loop', 'vault-ramp', 'gorge-door'].includes(tunnel.id) ? '#b86d32'
    : tunnel.id.startsWith('deep-') ? '#7156a2' : '#407d9e'
  svg.push(`<polyline points="${tunnel.path.map(({ x, z }) => `${ux(x)},${uz(z)}`).join(' ')}" fill="none" stroke="${tone}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`)
}
for (const room of rooms) {
  const label = room.id.replaceAll('-', ' ').replace(/\b[a-z]/g, value => value.toUpperCase())
  svg.push(`<text x="${ux((room.x0 + room.x1) / 2)}" y="${uz((room.z0 + room.z1) / 2)}" font-size="12" fill="#27313f" text-anchor="middle" stroke="#eeeaf4" stroke-width="3" paint-order="stroke">${label}</text>`)
}
svg.push(`<text x="${ux(5)}" y="${uz(-22)}" font-size="12" fill="#27313f">North ravine exit</text>`)
svg.push(`<text x="${ux(101)}" y="${uz(92)}" font-size="12" fill="#27313f">Gorge exit</text>`)

svg.push('</svg>')
writeFileSync(out, svg.join('\n') + '\n')
console.log(`wrote ${out}`)

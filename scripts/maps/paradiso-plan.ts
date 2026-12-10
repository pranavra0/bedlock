// Draws Paradiso's world plan (packages/content/maps/paradiso/plan.ts) as a plan view and a
// west-to-east section. Run: npx tsx scripts/maps/paradiso-plan.ts [out.svg]
import { writeFileSync } from 'node:fs'
import {
  islandOutline, landmarks, layerFloors, layerOf, links, oneWayKinds, regions, sites, undersideLevel,
  type Layer, type LinkKind, type PlanPoint,
} from '../../packages/content/maps/paradiso/plan'

const out = process.argv[2] ?? 'docs/paradiso/plan.svg'
const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')

const kindStyle: Record<LinkKind, { color: number; width: number; dash?: string; label: string }> = {
  'express-rail': { color: 0xd9483b, width: 4.5, label: 'Express rail' },
  'urban-rail': { color: 0xff8a3d, width: 3, label: 'Urban rail' },
  'subway-rail': { color: 0x6a4fb0, width: 3, label: 'Subway rail' },
  'sky-rail': { color: 0x2f86d6, width: 3, label: 'Sky rail' },
  'stunt-rail': { color: 0xe0a800, width: 3, label: 'Stunt rail' },
  ground: { color: 0x8c8478, width: 1.6, dash: '5 4', label: 'Ground route' },
  tunnel: { color: 0x2e3152, width: 2, dash: '2 3', label: 'Tunnel / opening' },
  launch: { color: 0x2fbf71, width: 2.4, label: 'Launch pad / tower' },
  cannon: { color: 0x15804a, width: 3, label: 'Launch cannon' },
  updraft: { color: 0x22b5c4, width: 2.4, dash: '8 3', label: 'Updraft' },
  'ring-chain': { color: 0xd264b8, width: 2.4, dash: '1 5', label: 'Boost-ring chain' },
  slide: { color: 0x1d9e94, width: 2.4, label: 'Slide / river' },
  dive: { color: 0x7f9fe0, width: 2, dash: '10 4', label: 'Dive' },
}
const layerColor: Record<Layer, number> = { deep: 0x3b3f6b, surface: 0x4f8a45, elevated: 0xe0702a, sky: 0x2f86d6 }

const siteById = new Map(sites.map(site => [site.id, site]))
const svg: string[] = []
const W = 1560, H = 900
svg.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`)
svg.push(`<rect width="${W}" height="${H}" fill="#f7f4ec"/>`)

// Plan view: 1 unit = 1.2 px, north up.
const P = { left: 30, top: 60, scale: 1.2 }
const px = (x: number) => P.left + (x + 330) * P.scale
const pz = (z: number) => P.top + (z + 330) * P.scale
const poly = (outline: readonly PlanPoint[]) => outline.map(({ x, z }) => `${px(x).toFixed(1)},${pz(z).toFixed(1)}`).join(' ')
svg.push(`<text x="${P.left}" y="36" font-size="22" font-weight="700" fill="#27313f">Paradiso — plan view</text>`)
svg.push(`<text x="${P.left + 300}" y="36" font-size="13" fill="#5a5f6e">660 × 660 units shown · north up · grid every 100</text>`)
svg.push(`<rect x="${px(-330)}" y="${pz(-330)}" width="${660 * P.scale}" height="${660 * P.scale}" fill="#9fc8ec"/>`)
for (let g = -300; g <= 300; g += 100) {
  svg.push(`<line x1="${px(g)}" y1="${pz(-330)}" x2="${px(g)}" y2="${pz(330)}" stroke="#ffffff" stroke-opacity="0.35"/>`)
  svg.push(`<line x1="${px(-330)}" y1="${pz(g)}" x2="${px(330)}" y2="${pz(g)}" stroke="#ffffff" stroke-opacity="0.35"/>`)
}
svg.push(`<polygon points="${poly(islandOutline)}" fill="#e9dcc0" stroke="#9a7556" stroke-width="3"/>`)
for (const region of regions) {
  const fill = hex(region.palette.planes[0])
  if (region.id === 'underworld')
    svg.push(`<polygon points="${poly(region.outline)}" fill="${hex(region.palette.planes[0])}" fill-opacity="0.12" stroke="${fill}" stroke-width="2.5" stroke-dasharray="10 6"/>`)
  else if (region.id === 'gardens')
    svg.push(`<polygon points="${poly(region.outline)}" fill="none" stroke="#2f86d6" stroke-width="2.5" stroke-dasharray="3 5"/>`)
  else svg.push(`<polygon points="${poly(region.outline)}" fill="${fill}" fill-opacity="0.75" stroke="#ffffff" stroke-width="2"/>`)
}
const regionLabels: Record<string, PlanPoint> = {
  sunburst: { x: -40, z: -275 }, velocity: { x: 230, z: -225 }, bloom: { x: -260, z: 215 }, cloudport: { x: -290, z: -230 },
  underworld: { x: -125, z: -195 }, gardens: { x: -150, z: 18 }, canyon: { x: 160, z: 295 },
}
for (const region of regions) {
  const at = regionLabels[region.id]
  const color = region.id === 'gardens' ? '#2f86d6' : region.id === 'underworld' ? '#2e3152' : '#27313f'
  svg.push(`<text x="${px(at.x)}" y="${pz(at.z)}" font-size="15" font-weight="700" fill="${color}" ${region.id === 'underworld' || region.id === 'gardens' ? 'font-style="italic"' : ''}>${region.name}</text>`)
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, color: string) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, span = Math.hypot(dx, dy) || 1
  const ux = dx / span, uy = dy / span, s = 7
  return `<polygon points="${mx + ux * s},${my + uy * s} ${mx - ux * s - uy * s * 0.7},${my - uy * s + ux * s * 0.7} ${mx - ux * s + uy * s * 0.7},${my - uy * s - ux * s * 0.7}" fill="${color}"/>`
}
function drawLinks(project: (id: string) => [number, number]) {
  const order: LinkKind[] = ['ground', 'tunnel', 'subway-rail', 'urban-rail', 'stunt-rail', 'sky-rail', 'express-rail',
    'slide', 'dive', 'ring-chain', 'updraft', 'launch', 'cannon']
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

// Section: west to east, all sites projected onto x/y.
const S = { left: 860, top: 70, width: 680, yScale: 1.45, top_y: 205, bottom_y: -80 }
const sx = (x: number) => S.left + (x + 330) / 660 * S.width
const sy = (y: number) => S.top + (S.top_y - y) * S.yScale
svg.push(`<text x="${S.left}" y="36" font-size="22" font-weight="700" fill="#27313f">Section — west to east</text>`)
svg.push(`<text x="${S.left}" y="54" font-size="13" fill="#5a5f6e">Every site projected onto x / height · bands are the four layers</text>`)
const bands: [Layer, number, number][] = [['sky', 205, layerFloors.sky], ['elevated', layerFloors.sky, layerFloors.elevated],
  ['surface', layerFloors.elevated, layerFloors.surface], ['deep', layerFloors.surface, -80]]
for (const [layer, high, low] of bands) {
  svg.push(`<rect x="${S.left}" y="${sy(high)}" width="${S.width}" height="${(high - low) * S.yScale}" fill="${hex(layerColor[layer])}" fill-opacity="0.09"/>`)
  svg.push(`<text x="${S.left + S.width - 6}" y="${sy(high) + 15}" font-size="12" text-anchor="end" fill="${hex(layerColor[layer])}" font-weight="700">${layer}</text>`)
}
svg.push(`<line x1="${S.left}" y1="${sy(0)}" x2="${S.left + S.width}" y2="${sy(0)}" stroke="#9a7556" stroke-width="2"/>`)
svg.push(`<line x1="${S.left}" y1="${sy(undersideLevel)}" x2="${S.left + S.width}" y2="${sy(undersideLevel)}" stroke="#9a7556" stroke-width="2" stroke-dasharray="6 4"/>`)
svg.push(`<text x="${S.left + 4}" y="${sy(undersideLevel) - 4}" font-size="11" fill="#9a7556">island underside (${undersideLevel})</text>`)
for (let y = -50; y <= 200; y += 50) svg.push(`<text x="${S.left - 6}" y="${sy(y) + 4}" font-size="11" text-anchor="end" fill="#5a5f6e">${y}</text>`)
const sectionOf = (id: string): [number, number] => { const { x, y } = siteById.get(id)!.position; return [sx(x), sy(y)] }
for (const landmark of landmarks) {
  const x = sx(landmark.position.x)
  svg.push(`<line x1="${x}" y1="${sy(landmark.position.y)}" x2="${x}" y2="${sy(landmark.top)}" stroke="#c9b48a" stroke-width="7" stroke-opacity="0.55"/>`)
  svg.push(`<text x="${x}" y="${sy(landmark.top) - 5}" font-size="10" text-anchor="middle" fill="#9a7556">${landmark.name}</text>`)
}
drawLinks(sectionOf)
for (const site of sites) {
  const [x, y] = sectionOf(site.id)
  svg.push(`<circle cx="${x}" cy="${y}" r="4" fill="${hex(layerColor[layerOf(site.position.y)])}" stroke="#ffffff" stroke-width="1.2"/>`)
}

// Legend.
const L = { left: 860, top: sy(-80) + 40 }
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

svg.push('</svg>')
writeFileSync(out, svg.join('\n') + '\n')
console.log(`wrote ${out}`)

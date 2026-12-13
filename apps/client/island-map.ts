import { milestoneCount, milestones, pilotPatches, type PatchCounts } from '../../packages/content/patches/pilot'
import { Vector3, type PerspectiveCamera } from 'three'
import type { ArenaMap } from '../../packages/content/maps/arena'
import type { FfaState } from '../../packages/shared/match/ffa'
import type { Vec3 } from '../../packages/shared/movement/math'
import { sampleHeightfield } from '../../packages/shared/physics/heightfield'
import { districts, islandChart, span } from './island-chart'

const ink = '#192341'
const symbols = { event: '!', objective: '⚑', crate: '■', prism: '◆', pin: '✦', danger: '×' }
const colors = { event: '#ffb845', objective: '#ffed68', crate: '#abffcf', prism: '#e2aaff', pin: '#44eeff', danger: '#ff736d' }
type Mark = { position: Vec3; kind: keyof typeof symbols; name: string }
type Actor = { id: string; position: Vec3 }

function markers(state: FfaState | undefined, map: ArenaMap, me: Actor, others: readonly Actor[]) {
  const result: Mark[] = []
  if (!state) return result
  for (const o of state.objectives ?? []) {
    const site = map.objectives?.[o.site]
    if (!site || o.readyAt) continue
    const carrier = o.owner === me.id ? me : others.find(a => a.id === o.owner)
    if (site.action.kind === 'carry' && o.owner)
      result.push({ kind: 'objective', name: site.action.destination, position: site.action.goal })
    if (carrier !== me) result.push({ kind: 'objective', name: site.name, position: carrier?.position ?? o.dropped ?? site.position })
  }
  for (const e of state.events ?? []) result.push({ kind: 'event', name: (e.warning ? 'Soon · ' : '') + e.name, position: e.position })
  if (state.prism) result.push({ kind: 'prism', name: 'Prism', position: state.prism.position })
  for (const s of state.strikes) result.push({ kind: 'danger', name: 'Strike', position: s.position })
  for (const s of state.meteor?.strikes ?? []) if (!s.impact && (s.launched || s.giant))
    result.push({ kind: 'danger', name: 'Meteor', position: s.position })
  for (const d of state.deliveries) if (!d.released) result.push({ kind: 'event', name: 'Incoming drop', position: d.release })
  for (const s of state.supplies) if (s.crate !== 'small')
    result.push({ kind: 'crate', name: s.crate ? 'Big crate' : 'Capsule', position: s.position })
  for (const p of state.pickups) if (p.kind === 'relic' || p.kind === 'allPatch')
    result.push({ kind: 'prism', name: p.kind === 'relic' ? 'Relic' : 'All patches', position: p.position })
  return result
}

export class IslandMap {
  private canvas = document.createElement('canvas')
  private c = this.canvas.getContext('2d')!
  private chart?: ReturnType<typeof islandChart>
  private open = false
  private x = 0
  private z = 0
  private scale = 1
  private pin?: Vec3
  private hover?: Mark

  constructor(private map: ArenaMap) {
    this.canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:6'
    this.canvas.hidden = true
    document.body.append(this.canvas)
    // Keep pointer lock so opening the chart never pauses a solo round.
    document.addEventListener('mousemove', e => {
      if (!this.open) return
      e.stopImmediatePropagation()
      const clamp = (n: number) => Math.min(span/2,Math.max(-span/2,n))
      this.x = clamp(this.x + e.movementX/this.scale)
      this.z = clamp(this.z + e.movementY/this.scale)
    }, true)
    document.addEventListener('mousedown', e => {
      if (!this.open) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.button === 2) this.pin = undefined
      if (e.button === 0 && this.chart) this.pin = this.hover ? { ...this.hover.position } :
        { x:this.x, z:this.z, y:sampleHeightfield(this.chart.surface,this.x,this.z) ?? 0 }
    }, true)
  }

  reset() {
    this.open = false
    this.pin = undefined
  }

  toggle() {
    if (this.canvas.hidden) return
    this.open = !this.open
    this.x = this.z = 0
    this.hover = undefined
  }

  draw(visible: boolean, camera: PerspectiveCamera, me: Actor, others: readonly Actor[], state?: FfaState, patches?: PatchCounts) {
    this.canvas.hidden = !visible
    if (!visible) {
      this.open = false
      return
    }
    this.chart ??= islandChart(this.map)
    const { c, canvas, open } = this
    const w = innerWidth, h = innerHeight, ratio = Math.min(1.5,devicePixelRatio)
    if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(h*ratio)) {
      canvas.width = Math.round(w*ratio)
      canvas.height = Math.round(h*ratio)
    }
    c.setTransform(ratio,0,0,ratio,0,0)
    c.clearRect(0,0,w,h)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    const label = (s:string,x:number,y:number,size=13,color='#fff') => {
      c.font = '900 '+size+'px system-ui'
      c.lineWidth = 4
      c.strokeStyle = ink
      c.strokeText(s,x,y)
      c.fillStyle = color
      c.fillText(s,x,y)
    }
    const size = open ? Math.min(w*.96,h*.86) : Math.min(w*.21,h*.22,214)
    const cx = open ? w/2 : size/2+16, cy = open ? h/2 : size/2+62
    const scale = this.scale = size/span
    const marks = markers(state,this.map,me,others)
    if (this.pin) marks.unshift({ kind:'pin',name:'Waypoint',position:this.pin })
    const badge = (m:Mark,x:number,y:number,r:number) => {
      c.beginPath()
      c.arc(x,y,r,0,Math.PI*2)
      c.fillStyle = colors[m.kind]
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = ink
      c.stroke()
      if (r>=7) {
        c.fillStyle = ink
        c.font = '900 '+(r*1.55)+'px system-ui'
        c.fillText(symbols[m.kind],x,y)
      }
    }
    if (open) {
      const sea = c.createRadialGradient(cx,cy,0,cx,cy,Math.max(w,h)*.62)
      sea.addColorStop(0,'#187d99')
      sea.addColorStop(1,'#111932')
      c.fillStyle = sea
      c.fillRect(0,0,w,h)
      c.fillStyle = '#affaff1c'
      for (let x=cx%32;x<w;x+=32) for (let y=cy%32;y<h;y+=32) c.fillRect(x,y,2,2)
      label('PARADISO',cx,h*.046,Math.min(30,w*.06),'#fff6c0')
      label('M   Close     •     Click   Pin     •     Right click   Clear',cx,h-22,Math.min(14,w/32))
    }
    c.drawImage(this.chart.canvas,cx-size/2,cy-size/2,size,size)
    if (open) {
      const side = (w-size)/2
      if (side >= 190 && h >= 400) {
        const left = side/2, right = w-left
        label('MAP KEY',left,cy-152,15,'#fff6c0')
        label('PATCH MILESTONES',right,cy-152,15,'#fff6c0')
        const key = { objective:'Objective',event:'Event',danger:'Danger',crate:'Supply',prism:'Rare loot',pin:'Waypoint' } as const
        let y = cy-110
        for (const kind of Object.keys(key) as (keyof typeof key)[]) {
          badge({ kind, name:key[kind], position:me.position },left-58,y,10)
          label(key[kind],left+12,y)
          y += 34
        }
        label('━━  Rail',left,y+10,12,'#5ffff3')
        label('┄┄  Tunnel',left,y+37,12,'#e9bbff')
        y = cy-110
        for (const id of Object.keys(milestones) as (keyof typeof milestones)[]) {
          const count = patches?.[id] ?? 0
          const color = '#'+pilotPatches[id].color.toString(16).padStart(6,'0')
          label(pilotPatches[id].name+'   '+(count>=milestoneCount ? '★' : count+' / '+milestoneCount),right,y,14,color)
          label(milestones[id].name,right,y+17,12,count>=milestoneCount ? '#fff' : '#bacad9')
          y += 44
        }
      }
      for (const d of districts) label(d.name,cx+d.x*scale,cy+d.z*scale,Math.min(16,size/41),
        d.id==='underground' ? '#dab5ff' : d.id==='garden' ? '#9effce' : '#fff')
    } else label('M   PARADISO',cx,cy+size*.49,11)
    this.hover = undefined
    let closest = 18
    for (let i=marks.length-1;i>=0;i--) {
      const m = marks[i], { x,z } = m.position
      badge(m,cx+x*scale,cy+z*scale,m.kind==='crate' ? open ? 6 : 2.6 : open ? 11 : 7)
      const dist = Math.hypot(x-this.x,z-this.z)*scale
      if (open && dist<closest && m.kind!=='pin') {
        closest = dist
        this.hover = m
      }
    }
    const p = me.position
    const dir = camera.getWorldDirection(new Vector3())
    c.save()
    c.translate(cx+p.x*scale,cy+p.z*scale)
    c.rotate(Math.atan2(dir.x,-dir.z))
    c.beginPath()
    c.moveTo(0,-14)
    c.lineTo(9,10)
    c.lineTo(0,6)
    c.lineTo(-9,10)
    c.closePath()
    c.strokeStyle = ink
    c.lineWidth = 5
    c.stroke()
    c.fillStyle = '#ff494b'
    c.fill()
    c.restore()
    const distance = (m: Mark) => Math.hypot(p.x-m.position.x,p.z-m.position.z)
    if (open) {
      const x = cx+this.x*scale, y = cy+this.z*scale
      label('＋',x,y,23)
      if (this.hover) label(this.hover.name+'   '+Math.round(distance(this.hover))+' m',Math.max(90,Math.min(w-90,x)),y-25)
      return
    }
    const taken: number[][] = []
    for (const m of marks.sort((a,b) => Number(b.kind==='pin')-Number(a.kind==='pin') || distance(a)-distance(b))) {
      const d = distance(m)
      if (taken.length>=3) break
      if (m.kind!=='pin' && (d>95 || d<7)) continue
      const v = new Vector3().copy(m.position).applyMatrix4(camera.matrixWorldInverse)
      const screen = v.clone().applyMatrix4(camera.projectionMatrix)
      const inside = v.z<0 && Math.abs(screen.x)<.9 && Math.abs(screen.y)<.8
      if (inside && m.kind!=='pin') continue
      let x = screen.x*w/2, y = -screen.y*h/2
      if (!inside) {
        x = v.x
        y = v.z>=0 ? Math.max(1,v.z*.5) : -v.y
        const k = Math.max(Math.abs(x)/(w*.44),Math.abs(y)/(h*.39),.001)
        x /= k
        y /= k
      }
      x += w/2
      y += h/2
      if (taken.some(([a,b]) => Math.hypot(x-a,y-b)<100)) continue
      taken.push([x,y])
      if (!inside) {
        c.save()
        c.translate(x,y)
        c.rotate(Math.atan2(y-h/2,x-w/2))
        c.beginPath()
        c.moveTo(21,0)
        c.lineTo(10,-7)
        c.lineTo(10,7)
        c.closePath()
        c.fillStyle = colors[m.kind]
        c.strokeStyle = ink
        c.lineWidth = 3
        c.stroke()
        c.fill()
        c.restore()
      }
      badge(m,x,y,11)
      label(m.name+' '+Math.round(d)+' m',Math.min(w-76,Math.max(76,x)),y+22,11)
    }
  }
}

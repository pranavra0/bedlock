import type { InfiltrationMap } from '../../packages/content/match/spies'
import type { SpyFrame } from '../../packages/shared/match/spies'
import type { Vec3 } from '../../packages/shared/movement/math'

// North stays up. Draw static architecture and only the team's own live positions.
export function floorPlan(canvas: HTMLCanvasElement, map: InfiltrationMap) {
  canvas.width = 1024
  canvas.height = 832
  const g = canvas.getContext('2d')!
  const floor = map.solids.find(s => s.tone === 'floor')!
  const scale = Math.min(960 / floor.size.x, 640 / floor.size.z)
  const x = (p: Vec3) => 512 + (p.x - floor.center.x) * scale
  const y = (p: Vec3) => 358 + (p.z - floor.center.z) * scale
  return (frame: SpyFrame, id: string, yaw: number) => {
    const me = frame.players.find(p => p.id === id)!
    g.fillStyle = '#091715'
    g.fillRect(0, 0, canvas.width, canvas.height)
    for (const [i, solid] of map.solids.entries()) {
      const { center, size, tone } = solid
      if (center.y > 5 || frame.opened[i - map.museum.length]) continue
      g.fillStyle = tone === 'floor' ? '#213533' : tone === 'ramp' || tone === 'deck' ? '#78b9d04a'
        : center.y - size.y / 2 > 1 ? '#76b3ad55' : size.y > 3 ? '#879b96' : '#526762'
      g.fillRect(x(center) - size.x * scale / 2, y(center) - size.z * scale / 2, size.x * scale, size.z * scale)
    }
    g.font = 'bold 21px system-ui'
    g.textAlign = 'center'
    const marker = (p: Vec3, label: string, color: string) => {
      g.fillStyle = color
      g.beginPath()
      g.arc(x(p), y(p), 17, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#081615'
      g.fillText(label, x(p), y(p) + 7)
    }
    marker(map.breaker, '⚡', '#ffbd76')
    marker(map.drop, 'D', '#9ffbd3')
    map.sites.forEach((site, i) => {
      const disk = frame.disks[i]
      const color = frame.breaches.includes(i) ? '#ff856f' : disk.banked || disk.carried ? '#82918d' : '#f3dfb9'
      if (!disk.banked && !disk.carried) marker(disk.dropped ?? site.point, String(i + 1), color)
      g.fillStyle = color
      g.fillText((i + 1) + '   ' + site.name + (site.point.y > 2 ? ' ↑' : ''), 180 + i % 3 * 332, 722 + Math.floor(i / 3) * 35)
    })
    g.fillStyle = '#a8e8cf'
    g.fillText('D   ' + map.bankLabel + '      /      ⚡  Relay      /      ◆  Partner      /      ↑  Upper level', 512, 803)
    for (const p of frame.players) {
      if (p.spy !== me.spy || !p.health) continue
      g.save()
      g.translate(x(p.position), y(p.position))
      g.rotate(p === me ? -yaw : Math.PI / 4)
      g.fillStyle = p === me ? '#fff' : '#58f3b2'
      g.strokeStyle = '#092220'
      g.lineWidth = 3
      g.beginPath()
      if (p === me) {
        g.moveTo(0, -19)
        g.lineTo(13, 13)
        g.lineTo(0, 8)
        g.lineTo(-13, 13)
        g.closePath()
      } else g.rect(-10, -10, 20, 20)
      g.fill()
      g.stroke()
      g.restore()
    }
  }
}

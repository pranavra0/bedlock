import { BoxGeometry, BufferGeometry, ConeGeometry, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial,
  TorusGeometry, Vector3, type Scene } from 'three'
import type { SecondaryWeapon } from '../../packages/content/weapons/pilot'
import type { PilotProjectile } from '../../packages/shared/combat/pilot'
import type { WeaponPickup } from '../../packages/shared/match/ffa'
import type { OperatorState } from '../../packages/shared/scrim/protocol'
import type { BotReport } from '../../packages/shared/match/protocol'

const ring = new TorusGeometry(0.48, 0.065, 6, 16)
const weapon = new BoxGeometry(1, 1, 1)
const nose = new ConeGeometry(0.125, 0.44, 7)
const trail = new ConeGeometry(0.14, 0.8, 7)
const rocketShell = new MeshBasicMaterial({ color: 0xffdfb0 })
const rocketTrail = new MeshBasicMaterial({ color: 0xff8149, transparent: true, opacity: 0.64, depthWrite: false })
const materials: Record<SecondaryWeapon, MeshBasicMaterial> = {
  smg: new MeshBasicMaterial({ color: 0x93cfb7 }), shotgun: new MeshBasicMaterial({ color: 0xd9a571 }),
  precision: new MeshBasicMaterial({ color: 0x9bbfea }), launcher: new MeshBasicMaterial({ color: 0xe57f6b }),
}
const shape: Record<SecondaryWeapon, [number, number, number]> = {
  smg: [0.16, 0.28, 0.52], shotgun: [0.20, 0.20, 0.72], precision: [0.16, 0.17, 0.92], launcher: [0.31, 0.31, 0.72],
}

export class FlightView {
  private readonly weapons = new Map<number, Group>()
  private readonly rockets: Group[] = []
  private readonly up = new Vector3(0, 1, 0)
  private readonly direction = new Vector3()
  private readonly route = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xe5c58b }))
  private lastRoutes?: readonly BotReport[]

  constructor(private readonly scene: Scene) { scene.add(this.route) }

  routes(bots?: readonly BotReport[]) {
    this.route.visible = Boolean(bots?.length)
    if (!bots?.length || bots === this.lastRoutes) return
    this.lastRoutes = bots
    const points: Vector3[] = []
    for (const bot of bots) {
      let from = bot.position
      for (const { position } of bot.route) {
        points.push(new Vector3(from.x, from.y + 0.25, from.z), new Vector3(position.x, position.y + 0.25, position.z))
        from = position
      }
    }
    const previous = this.route.geometry
    this.route.geometry = new BufferGeometry().setFromPoints(points)
    previous.dispose()
  }

  update(pickups: readonly WeaponPickup[], actors: readonly OperatorState[], own: readonly PilotProjectile[], now: number) {
    for (const [id, marker] of this.weapons) {
      if (pickups.some(pickup => pickup.id === id)) continue
      marker.removeFromParent()
      this.weapons.delete(id)
    }
    for (const pickup of pickups) {
      let marker = this.weapons.get(pickup.id)
      if (!marker) {
        marker = new Group()
        const material = materials[pickup.weapon]
        const base = new Mesh(ring, material)
        base.rotation.x = -Math.PI / 2
        const model = new Mesh(weapon, material)
        model.scale.set(...shape[pickup.weapon])
        marker.add(base, model)
        this.weapons.set(pickup.id, marker)
        this.scene.add(marker)
      }
      marker.position.copy(pickup.position)
      marker.children[1].position.y = 0.63 + Math.sin(now * 0.003 + pickup.id) * 0.07
      marker.children[1].rotation.y = now * 0.0015
    }
    let count = 0
    const draw = (rocket: PilotProjectile) => {
      let mesh = this.rockets[count]
      if (!mesh) {
        mesh = new Group()
        const flame = new Mesh(trail, rocketTrail)
        flame.rotation.x = Math.PI
        flame.position.y = -0.45
        mesh.add(new Mesh(nose, rocketShell), flame)
        this.scene.add(mesh)
        this.rockets.push(mesh)
      }
      mesh.visible = true
      mesh.position.copy(rocket.position)
      mesh.quaternion.setFromUnitVectors(this.up, this.direction.copy(rocket.direction))
      count++
    }
    for (const rocket of own) draw(rocket)
    for (const actor of actors) actor.rockets?.forEach(draw)
    for (let index = count; index < this.rockets.length; index++) this.rockets[index].visible = false
  }
}

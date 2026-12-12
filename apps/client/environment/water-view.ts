import {
  Box3, BufferGeometry, Color, DynamicDrawUsage, Float32BufferAttribute, Points, ShaderMaterial, Vector3,
  type Camera, type Object3D, type Vector4,
} from 'three'
import type { PilotViewState } from '../../../packages/shared/combat/presentation'
import type { Vec3 } from '../../../packages/shared/movement/math'
import type { EnvironmentMaterials } from './materials'
import { palette } from './palette'
import { waterRippleCount, type WaterMesh } from './water'

type Actor = Pick<PilotViewState, 'id' | 'position' | 'velocity' | 'health' | 'revision' | 'warps'>

class WaterVolume {
  readonly bounds = new Box3()
  readonly ripple: Vector4[]
  private nextRipple = 0
  private readonly triangles

  constructor(mesh: WaterMesh) {
    mesh.updateWorldMatrix(true, false)
    this.ripple = mesh.material.uniforms.uWaterRipples.value as Vector4[]
    const position = mesh.geometry.getAttribute('position')
    const depths = mesh.geometry.getAttribute('waterDepth')
    const vertices = Array.from({ length: position.count }, (_, i) => {
      const point = new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld)
      this.bounds.expandByPoint(point)
      this.bounds.expandByPoint(new Vector3(point.x, point.y - depths.getX(i), point.z))
      return { point, depth: depths.getX(i) }
    })
    const faces = mesh.geometry.getIndex()!
    this.triangles = []
    for (let i = 0; i < faces.count; i += 3) {
      const a = vertices[faces.getX(i)], b = vertices[faces.getX(i + 1)], c = vertices[faces.getX(i + 2)]
      const abx = b.point.x - a.point.x, abz = b.point.z - a.point.z
      const acx = c.point.x - a.point.x, acz = c.point.z - a.point.z
      const determinant = abx * acz - abz * acx
      if (Math.abs(determinant) < 1e-8) continue
      this.triangles.push({
        a, b, c, abx, abz, acx, acz, inverse: 1 / determinant,
        left: Math.min(a.point.x, b.point.x, c.point.x), right: Math.max(a.point.x, b.point.x, c.point.x),
        near: Math.min(a.point.z, b.point.z, c.point.z), far: Math.max(a.point.z, b.point.z, c.point.z),
      })
    }
  }

  /** Find the actual sloped surface and its bed at a point, using the rendered triangles. */
  heightAt({ x, y, z }: Vec3) {
    if (x < this.bounds.min.x || x > this.bounds.max.x || z < this.bounds.min.z || z > this.bounds.max.z
      || y > this.bounds.max.y + .15 || y < this.bounds.min.y - .15) return undefined
    for (const triangle of this.triangles) {
      if (x < triangle.left || x > triangle.right || z < triangle.near || z > triangle.far) continue
      const { a, b, c, abx, abz, acx, acz, inverse } = triangle
      const px = x - a.point.x, pz = z - a.point.z
      const u = (px * acz - pz * acx) * inverse
      const v = (abx * pz - abz * px) * inverse
      const w = 1 - u - v
      if (u < 0 || v < 0 || w < 0) continue
      const surface = a.point.y * w + b.point.y * u + c.point.y * v
      const depth = a.depth * w + b.depth * u + c.depth * v
      if (y >= surface - depth - .15 && y <= surface + .045) return surface
    }
    return undefined
  }

  disturb(x: number, z: number, time: number, strength: number) {
    this.ripple[this.nextRipple].set(x, z, time, strength)
    this.nextRipple = (this.nextRipple + 1) % waterRippleCount
  }
}

interface Contact {
  y: number
  volume?: WaterVolume
  stirredAt: number
  time: number
  revision: number
  warps?: number
}

const dropCount = 144
const dropLife = .55

/** Owns water contact presentation. The fixed particle pool emits in one draw only while drops are alive. */
export class WaterView {
  private readonly volumes: WaterVolume[]
  private readonly contacts = new Map<string, Contact>()
  private readonly eye = new Vector3()
  private readonly origins = new Float32BufferAttribute(new Float32Array(dropCount * 3), 3).setUsage(DynamicDrawUsage)
  private readonly launch = new Float32BufferAttribute(new Float32Array(dropCount * 4).fill(-100), 4).setUsage(DynamicDrawUsage)
  private readonly drops
  private nextDrop = 0
  private dropsUntil = 0

  constructor(root: Object3D, meshes: readonly WaterMesh[], private readonly materials: EnvironmentMaterials) {
    this.volumes = meshes.map(mesh => new WaterVolume(mesh))
    const geometry = new BufferGeometry().setAttribute('position', this.origins).setAttribute('launch', this.launch)
    this.drops = new Points(geometry, new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uTime: materials.atmosphere.uTime,
        uPixels: { value: 1 },
        uWater: { value: new Color(palette.waterCyan) },
        uFoam: { value: new Color(palette.waterFoam) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 launch;
        uniform float uTime, uPixels;
        varying float vFade;
        void main() {
          float age = uTime - launch.w;
          float life = age / ${dropLife.toFixed(2)};
          if (life < 0.0 || life >= 1.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 1.0;
            return;
          }
          vec3 travel = launch.xyz * age - vec3(0.0, 9.0 * age * age, 0.0);
          vFade = (1.0 - life) * smoothstep(-.05, .10, travel.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(position + travel, 1.0);
          gl_PointSize = clamp(uPixels * mix(.10, .04, life) * projectionMatrix[1][1] / max(.1, gl_Position.w), 1.0, 20.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uWater, uFoam;
        varying float vFade;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float cover = 1.0 - smoothstep(.40, .93, dot(p, p));
          float shine = 1.0 - smoothstep(.04, .80, length(p + vec2(.28, .30)));
          gl_FragColor = vec4(mix(uWater, uFoam, .40 + .58 * shine), cover * vFade);
          #include <colorspace_fragment>
        }
      `,
    }))
    this.drops.visible = false
    this.drops.frustumCulled = false
    this.drops.renderOrder = 4
    root.add(this.drops)
  }

  resize(pixelHeight: number) {
    this.drops.material.uniforms.uPixels.value = pixelHeight * .5
  }

  camera(camera: Camera) {
    camera.getWorldPosition(this.eye)
    const hit = this.find(this.eye)
    const depth = hit ? Math.max(0, hit.surface - this.eye.y) : 0
    this.materials.atmosphere.uWaterCamera.value.set(depth, Math.min(1, depth / .15))
  }

  private find(point: Vec3) {
    for (const volume of this.volumes) {
      const surface = volume.heightAt(point)
      if (surface !== undefined) return { volume, surface }
    }
    return undefined
  }

  update(local: Actor, remote: readonly Actor[], time: number) {
    this.contact(local, time)
    for (const actor of remote) this.contact(actor, time)
    for (const [id, contact] of this.contacts) if (contact.time < time - .5) this.contacts.delete(id)
    this.drops.visible = time < this.dropsUntil
  }

  private contact(actor: Actor, time: number) {
    const { id, position, velocity, revision, warps } = actor
    if (actor.health <= 0) {
      this.contacts.delete(id)
      return
    }
    const hit = this.find(position)
    let prior = this.contacts.get(id)
    if (!prior || prior.revision !== revision || prior.warps !== warps || time - prior.time > .25) {
      prior = { y: position.y, volume: hit?.volume, stirredAt: time, time, revision, warps }
      this.contacts.set(id, prior)
    }
    if (hit && position.y < hit.surface) {
      const speed = Math.hypot(velocity.x, velocity.z)
      const entering = prior.volume !== hit.volume || prior.y > hit.surface + .025
      const moving = speed > 1.8 && time - prior.stirredAt > Math.max(.13, .45 / speed)
      if (entering || moving) {
        const strength = entering ? Math.min(1, .26 + Math.max(-velocity.y, speed) * .068) : Math.min(.34, speed * .025)
        hit.volume.disturb(position.x, position.z, time, strength)
        this.splash(position, hit.surface, velocity, strength, time, entering)
        prior.stirredAt = time
      }
    }
    prior.y = position.y
    prior.volume = hit && position.y < hit.surface ? hit.volume : undefined
    prior.time = time
  }

  private splash(point: Vec3, surface: number, velocity: Vec3, strength: number, time: number, entering: boolean) {
    const count = entering ? Math.ceil(5 + 11 * strength) : 3
    for (let i = 0; i < count; i++) {
      const angle = i * 2.40 + time * 5.0
      const speed = (.75 + (i % 4) * .48) * (.65 + strength)
      const index = this.nextDrop
      this.origins.setXYZ(index, point.x, surface + .035, point.z)
      this.launch.setXYZW(index, Math.cos(angle) * speed + velocity.x * .16, 1.15 + strength * 3.7 + (i % 3) * .39,
        Math.sin(angle) * speed + velocity.z * .16, time)
      this.nextDrop = (index + 1) % dropCount
    }
    this.origins.needsUpdate = this.launch.needsUpdate = true
    this.dropsUntil = time + dropLife
  }
}

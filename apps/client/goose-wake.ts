import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, Vector3 } from 'three'
import { palette } from './environment/palette'

const samples = 20
const interval = 0.03
const lifetime = (samples - 1) * interval
const positionsPerRow = 4
const wakeMaterial = new ShaderMaterial({
  side: DoubleSide, forceSinglePass: true, depthWrite: false, transparent: true, toneMapped: false,
  uniforms: { pink: { value: new Color(palette.goosePink) }, gold: { value: new Color(palette.gooseGold) },
    cream: { value: new Color(palette.gooseCream) } },
  vertexShader: /* glsl */ `
    attribute vec3 wake;
    varying vec3 ribbon;
    void main() {
      ribbon = wake;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 pink, gold, cream;
    varying vec3 ribbon;
    void main() {
      float across = abs(ribbon.x);
      float edge = 1. - smoothstep(.66, 1., across);
      float core = 1. - smoothstep(.08, .3, abs(across - .26));
      float paper = .74 + .26 * sin(ribbon.y * 89. + ribbon.x * 6.);
      float opacity = edge * pow(1. - ribbon.y, 1.6) * mix(.65, 1., ribbon.z);
      vec3 tint = mix(pink, gold, smoothstep(.41, .77, across) * (.5 + ribbon.z * .5));
      gl_FragColor = vec4(mix(tint, cream, core * paper), opacity);
      #include <colorspace_fragment>
    }
  `,
})

/** Two wingtip streamers trace the actual turn and fade behind it. */
export class GooseWake {
  private readonly positions = new BufferAttribute(new Float32Array(samples * positionsPerRow * 3), 3).setUsage(DynamicDrawUsage)
  private readonly shading = new BufferAttribute(new Float32Array(samples * positionsPerRow * 3), 3).setUsage(DynamicDrawUsage)
  private readonly history = Array.from({ length: samples - 1 }, () => ({ left: new Vector3(), right: new Vector3(),
    across: new Vector3(), at: -Infinity, boost: 0 }))
  private cursor = 0
  private last = -Infinity
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>

  constructor() {
    const indices: number[] = []
    for (let row = 1; row < samples; row++) for (let side = 0; side < positionsPerRow; side += 2) {
      const a = (row - 1) * positionsPerRow + side, b = a + positionsPerRow
      indices.push(a, a + 1, b, a + 1, b + 1, b)
    }
    const geometry = new BufferGeometry().setIndex(indices).setAttribute('position', this.positions).setAttribute('wake', this.shading)
    this.mesh = new Mesh(geometry, wakeMaterial)
    this.mesh.frustumCulled = this.mesh.visible = false
  }

  clear() {
    this.last = -Infinity
    for (const sample of this.history) sample.at = -Infinity
    this.mesh.visible = false
  }

  update(left: Vector3, right: Vector3, across: Vector3, boost: number, clock: number) {
    this.write(0, left, right, across, boost, 0)
    this.drawHistory(clock, 1)
    if (clock - this.last >= interval) {
      const sample = this.history[this.cursor]
      sample.left.copy(left)
      sample.right.copy(right)
      sample.across.copy(across)
      sample.boost = boost
      sample.at = this.last = clock
      this.cursor = (this.cursor + 1) % this.history.length
    }
  }

  fade(clock: number) {
    if (!this.mesh.visible) return
    this.drawHistory(clock, 0)
  }

  private drawHistory(clock: number, row: number) {
    for (let n = 1; n <= this.history.length; n++) {
      const sample = this.history[(this.cursor + this.history.length - n) % this.history.length]
      const age = (clock - sample.at) / lifetime
      if (age >= 1) break
      this.write(row++, sample.left, sample.right, sample.across, sample.boost, age)
    }
    this.mesh.visible = row > 1
    if (!this.mesh.visible) return
    this.mesh.geometry.setDrawRange(0, (row - 1) * 12)
    this.positions.needsUpdate = this.shading.needsUpdate = true
  }

  private write(row: number, left: Vector3, right: Vector3, across: Vector3, boost: number, age: number) {
    const width = (0.16 + boost * 0.24) * (0.65 + Math.sin(Math.PI * age) * 0.65)
    let index = row * positionsPerRow
    for (const point of [left, right]) for (const edge of [-1, 1]) {
      this.positions.setXYZ(index, point.x + across.x * width * edge, point.y + across.y * width * edge, point.z + across.z * width * edge)
      this.shading.setXYZ(index++, edge, age, boost)
    }
  }
}

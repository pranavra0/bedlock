import { BufferGeometry, Color, Float32BufferAttribute, Mesh, Vector3 } from 'three'
import type { EnvironmentKit } from './kit'

const bronze = new Color(0x6b654c)
const olive = new Color(0x819657)
const sage = new Color(0x527553)
const fern = new Color(0xa2ae60)
const shadow = new Color(0x405e4b)
const veins = new Color(0xaeb274)
const up = new Vector3(0, 1, 0)

class PlantGeometry {
  readonly positions: number[] = []
  readonly pigment: number[] = []
  constructor(private state = 10377, private readonly lowDetail = false) {}

  random() {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0
    return this.state / 4294967296
  }

  triangle(a: Vector3, b: Vector3, c: Vector3, first: Color, second = first, third = first) {
    this.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
    this.pigment.push(first.r, first.g, first.b, second.r, second.g, second.b, third.r, third.g, third.b)
  }

  twig(start: Vector3, end: Vector3, base: number, tip: number, sides = 5) {
    const axis = new Vector3().subVectors(end, start).normalize()
    const side = new Vector3().crossVectors(axis, Math.abs(axis.y) > .88 ? new Vector3(1, 0, 0) : up).normalize()
    const other = new Vector3().crossVectors(side, axis)
    const rings = [[start, base], [end, tip]] as const
    const [bottom, top] = rings.map(([center, radius]) => Array.from({ length: sides }, (_, i) => {
      const angle = i * Math.PI * 2 / sides
      return center.clone().addScaledVector(side, radius * Math.cos(angle)).addScaledVector(other, radius * Math.sin(angle))
    }))
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      this.triangle(bottom[i], top[i], top[j], bronze)
      this.triangle(bottom[i], top[j], bottom[j], bronze)
    }
  }

  leaf(root: Vector3, angle: number, length: number, width: number, rise: number, fall: number, color: Color) {
    const forward = new Vector3(Math.cos(angle), 0, Math.sin(angle))
    const across = new Vector3(-forward.z, 0, forward.x)
    const point = (advance: number, offset: number, lift: number) => root.clone()
      .addScaledVector(forward, length * advance).addScaledVector(across, width * offset).addScaledVector(up, length * lift)
    const ridge = point(.46, 0, rise)
    const tip = point(1, -.10, fall)
    const light = color.clone().lerp(veins, .16)
    for (const side of [-1, 1]) {
      const shoulder = point(.24, .76 * side, rise * .49)
      const belly = point(.50, side, rise - .22)
      const end = point(.78, .63 * side, (rise + fall) * .5 - .15)
      const outer = side === 1 ? color : color.clone().lerp(shadow, .31)
      this.triangle(root, shoulder, ridge, outer, outer, light)
      this.triangle(ridge, shoulder, belly, light, outer, outer)
      this.triangle(ridge, belly, end, light, outer, outer)
      this.triangle(ridge, end, tip, light, outer, outer)
      if (length > .72 && rise > 0.0) {
        const midVein = ridge.clone().lerp(belly, .60).addScaledVector(up, length * .006)
        const start = ridge.clone().lerp(root, .24).addScaledVector(up, length * .006)
        const endVein = midVein.clone().lerp(ridge, .15)
        const tint = light.clone().lerp(veins, .27)
        this.triangle(start, midVein, endVein, tint, outer, tint)
      }
    }
  }

  tree(x: number, y: number, z: number, size: number, heading: number) {
    // Open forked crowns along the waterline. Layer small blades over the large crown leaves.
    const base = new Vector3(x, y, z)
    const middle = new Vector3(x + Math.cos(heading) * size * .13, y + size * .42, z + Math.sin(heading) * size * .13)
    const sprays = this.lowDetail ? 5 : 6
    const blades = this.lowDetail ? 5 : 8
    const bladeSize = this.lowDetail ? 1.25 : 1
    const fork = middle.clone().add(new Vector3(-size * .11, size * .29, size * .03))
    this.twig(base, middle, size * .069, size * .045, 7)
    this.twig(middle, fork, size * .045, size * .019, 6)
    for (let i = 0; i < 8; i++) {
      const t = i / 7
      const angle = heading + i * 2.39996
      const reach = size * (.48 - t * .24)
      const anchor = middle.clone().lerp(fork, t)
      const crown = anchor.clone().add(new Vector3(Math.cos(angle) * reach, size * (.19 + this.random() * .17), Math.sin(angle) * reach))
      this.twig(anchor, crown, size * (.024 - t * .012), size * .009)
      for (let j = 0; j < sprays; j++) {
        const turn = angle + j * 2.39996
        const spray = size * (.13 + this.random() * .14)
        const end = crown.clone().add(new Vector3(Math.cos(turn) * spray, size * (.08 + this.random() * .12), Math.sin(turn) * spray))
        this.twig(crown, end, size * .007, size * .0028, 3)
        for (let k = 0; k < blades; k++) {
          const orientation = k * 2.39996 + turn
          const scale = (.089 + this.random() * .121) * bladeSize
          const stem = crown.clone().lerp(end, (k + 2) / (blades + 2))
          this.blade(stem, orientation, size * scale, size * scale * .41,
            .18 + .39 * this.random(), -.48 + this.random() * .66, [sage, olive, fern][(k + i) % 3])
        }
      }
    }
  }

  broadleaves(x: number, y: number, z: number, scale: number, direction: number, count: number) {
    const base = new Vector3(x, y, z)
    for (let i = 0; i < count; i++) {
      const angle = direction + i * 2.39996
      const length = scale * (.69 + this.random() * .51)
      const reach = length * (.22 + this.random() * .20)
      const hook = base.clone().add(new Vector3(Math.cos(angle) * reach, length * (.51 + this.random() * .26), Math.sin(angle) * reach))
      this.twig(base, hook, scale * .022, scale * .007, 4)
      this.leaf(hook, angle, length, length * .30, .36, -.27, [sage, olive, fern][i % 3])
    }
  }

  blade(root: Vector3, angle: number, length: number, width: number, rise: number, fall: number, color: Color) {
    const dx = Math.cos(angle), dz = Math.sin(angle)
    const center = root.clone().add(new Vector3(dx * length * .49, length * rise, dz * length * .49))
    const tip = root.clone().add(new Vector3(dx * length, length * fall, dz * length))
    const side = new Vector3(-dz * width, -length * .17, dx * width)
    const left = center.clone().add(side)
    const right = center.clone().sub(side).addScaledVector(up, -length * .34)
    const lit = color.clone().lerp(veins, .19)
    this.triangle(root, left, center, color, color, lit)
    this.triangle(center, left, tip, lit, color, color)
    this.triangle(root, center, right, color, lit, color)
    this.triangle(center, tip, right, lit, color, color)
  }

  vine(x: number, y: number, z: number, length: number, bend: number) {
    const top = new Vector3(x, y, z)
    const steps = Math.ceil(length * 2)
    let last = top
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const sway = Math.sin(t * 8 + bend) * (.15 + t * .45) + t * bend
      const branch = new Vector3(x + sway, y - t * length, z + Math.sin(t * 13) * .21 + t * .12)
      this.twig(last, branch, .055 * (1 - .8 * t), .05 * (1 - .8 * t))
      const size = (.46 + .51 * this.random()) * (1 - .55 * t)
      this.leaf(branch, .28 + this.random() * .53, size, size * .4, -.36, -.69, olive)
      this.leaf(branch, Math.PI - this.random() * .54, size * .83, size * .31, -.24, -.75, sage)
      last = branch
    }
  }

  reeds(x: number, y: number, z: number, spread: number, height: number, count: number) {
    for (let i = 0; i < count; i++) {
      const offset = Math.sqrt(this.random()) * spread
      const theta = this.random() * Math.PI * 2
      const origin = new Vector3(x + Math.cos(theta) * offset, y, z + Math.sin(theta) * offset)
      const length = height * (.40 + this.random() * .60)
      const arm = new Vector3(Math.cos(theta + .35), 0, Math.sin(theta + .35))
      const knee = origin.clone().addScaledVector(up, length * .61).addScaledVector(arm, length * .21)
      const tip = origin.clone().addScaledVector(up, length).addScaledVector(arm, length * .67)
      const across = new Vector3(-arm.z, 0, arm.x)
      const left = knee.clone().addScaledVector(across, length * .10)
      const right = knee.clone().addScaledVector(across, -length * .10)
      const paint = [sage, olive, fern][i % 3]
      this.triangle(origin, left, right, paint)
      this.triangle(left, tip, right, paint, paint === fern ? veins : paint, paint)
    }
  }

  mesh() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.pigment, 3))
    geometry.computeVertexNormals()
    return new Mesh(geometry)
  }
}

export function plantSluice(kit: EnvironmentKit, lowDetail: boolean) {
  const districts = new Map<number, PlantGeometry>()
  const shore = (x: number, z: number) => {
    const sector = Math.floor((Math.atan2(z, x) + Math.PI) / (.25 * Math.PI)) % 8
    let cluster = districts.get(sector)
    if (!cluster) {
      cluster = new PlantGeometry(10377 + sector * 951, lowDetail)
      districts.set(sector, cluster)
    }
    return cluster
  }
  for (const [x, y, z, size, angle] of [
    [-67, -.58, 24, 8.8, .3], [-67.2, -.72, 31, 5.4, 4.2], [-64.6, -.68, -10, 9.2, 3.2],
    [-66, -.76, -35.8, 6.8, 1.9], [-66, -.8, -40, 4.9, -1.2], [-49, -.39, -62.7, 7.9, -.5],
    [-35, -.62, -63.7, 5.5, .5], [-20, -.48, -62.4, 7.6, 3.9], [-14, -.64, -63.1, 5.9, 5],
    [52, -.48, -62.8, 7.6, 1.1], [59, -.38, -62.2, 5.8, 2.4], [66.1, -.55, 29.6, 8.2, 2.1],
    [66.3, -.64, 24.7, 5.5, 2.2], [-29, -.66, 65.9, 8.8, 2.8], [3, -.72, 62.6, 6.9, 3.9],
    [-37, -4.6, -87, 8.4, 1.9], [29, -4.6, -86, 9.4, 1.6], [48, -4.0, -86, 7.2, 1],
  ]) shore(x, z).tree(x, y, z, size, angle)
  for (const [x, y, z, size, angle] of [
    [-65, -.62, 30, 1.54, 2.2], [-65.6, -.7, 30.6, 1.1, 1], [-65.1, -.67, 26, 1.25, -.6],
    [-63.6, -.58, 36.8, .92, 1.3], [-63.4, -.54, -31.7, 1.28, -1], [-65, -.69, -32.2, 1.35, 2],
    [64.6, -.42, 26, 1.06, .65], [65.4, -.58, 27.1, 1.63, 4], [65.0, -.57, 31, 1.06, 2],
    [-24, -.61, 63.6, 1.46, 2.7], [-24.9, -.64, 64, 1.13, 1.4],
    [18.4, -.23, -61.6, 1.25, 2.7], [19.3, -.33, -62.2, .92, 1.4],
    [-24.6, -.27, -61.6, 1.21, -.2], [-26, -.41, -62.1, .71, 3.1],
    [63.72, -.47, 8.02, 1.61, 3.6], [64.32, -.57, 9.41, 1.31, .6],
    [-10.72, -.35, 62.3, 1.65, 1.8], [-8.75, -.42, 62.6, 1.24, 5.3],
  ]) {
    shore(x, z).broadleaves(x, y, z, size, angle, 8)
    shore(x, z).reeds(x, y, z, size * 1.1, size * .73, 53)
  }
  for (const [x, y, z, length, sway] of [
    [-24.2, 31.8, -87.50, 5.4, -.5], [-24.88, 31.6, -87.40, 7.0, -.56],
    [-23.61, 31.9, -87.38, 4.2, .33], [-26.21, 31.6, -87.41, 6.32, -.13],
    [-27.51, 31.8, -87.49, 3.42, -.42], [-19.17, 31.8, -87.46, 2.41, -.81],
    [47.4, 25.6, -89.01, 6.7, .43], [49.02, 26.2, -88.96, 7.65, 1.02],
    [51.41, 23.14, -88.94, 3.42, -.41], [68.97, 18.14, -88.90, 6.3, .47],
    [8.35, 28.12, -88.95, 3.18, -.45], [7.51, 28.4, -88.95, 2.24, .46],
  ]) shore(x, z).vine(x, y, z, length, sway)
  for (const cluster of districts.values()) kit.mesh('leaf', cluster.mesh(), true)

  const inlays = new PlantGeometry()
  // Short shoots live in seams and on existing cover. Keep soft detail within the baffle profiles.
  for (const [x, y, z, spread, height, count] of [
    [-13.6, -2.1, -.76, .55, .24, 26], [-6.6, -2.1, -1.25, .38, .19, 22],
    [11.96, -2.6, -24.8, .48, .20, 30], [11.7, -2.6, -22.1, .47, .17, 16],
    [-38, 3.4, 33.1, .88, .35, 52], [-35.6, 3.4, 33.4, .62, .29, 44],
    [33.0, 2.6, 43.1, .69, .36, 50], [32.92, 2.6, 40.9, .68, .29, 48],
    [56.7, 2.7, 7.4, .70, .34, 42], [-57.1, 3.2, -2.5, .57, .28, 50],
    [-26, 4, -54.7, .78, .34, 49], [14.1, 2.8, -54, .68, .26, 38],
    [16.0, 2.8, -54, .62, .23, 33], [-30.7, -.020, -8.9, .65, .13, 37],
    [34.2, -1.55, -9.0, .45, .20, 33], [23, -4.93, 4.9, .38, .15, 33],
    [-23.5, -4.83, -.7, .45, .21, 42], [-22.3, -4.98, 3.1, .47, .15, 37],
    [20.8, -.010, 23.6, .88, .22, 64], [17.15, -.010, 22.8, .66, .22, 39],
    [-34.9, -.02, 34.66, .67, .15, 42], [33.6, -.010, 46.4, .72, .21, 46],
    [58.1, -.010, 8.1, .66, .24, 51], [-57.6, -.010, 2.1, .68, .21, 50],
    [-53.0, -.010, 28.84, .65, .16, 51], [-53.5, -.010, 26.9, .72, .19, 42],
    [53.85, -.010, 25.6, .61, .17, 46], [54.5, -.010, 25.1, .68, .20, 50],
  ]) inlays.reeds(x, y, z, spread, height, count)
  for (const [x, y, z, spread, height, count] of [
    [-15.5, -.012, 33.6, 1.28, .36, 68], [-17.2, -.012, 32.9, .66, .28, 47],
    [-13.7, -.012, 33.0, .57, .25, 34], [-14.51, 0, 35.1, .64, .28, 38],
    [11.38, -.012, 39.2, .93, .38, 67], [11.17, -.012, 37.7, .86, .28, 56],
    [12.52, -.012, 38.73, .61, .27, 33], [14.0, -.015, 45.6, .75, .21, 39],
    [26.14, -.012, 41.2, 1.01, .37, 66], [26.6, -.009, 42.39, .64, .28, 42],
    [28.03, -.009, 42.56, .93, .32, 51], [-38.8, -.014, 32.29, 1.03, .39, 69],
    [-23.7, -4.81, -4.0, .80, .31, 55], [-22.85, -5.01, -5.5, .86, .28, 52],
    [11.91, -5.01, -18.1, .93, .32, 66], [12.96, -5.01, -19, .74, .24, 45],
    [21.98, -5.01, -9.36, .91, .34, 73], [22.1, -5.01, -7.8, .66, .29, 35],
    [6.39, -5.005, -5.3, .61, .19, 32], [4.31, -5.005, -13.96, .73, .21, 39],
  ]) inlays.reeds(x, y, z, spread, height, count)
  for (const [x, y, z, scale, angle] of [
    [-38.4, 3.35, 33.0, .62, .5], [-36.91, 3.35, 32.27, .37, 1.4],
    [32.99, 2.55, 42.44, .51, 1.80], [33.21, 2.55, 43.18, .45, .2],
    [-26.1, 3.95, -54.32, .59, 2.9], [-26.48, 3.95, -53.49, .39, -.4],
    [56.87, 2.65, 7.57, .50, .5], [-57.19, 3.15, -2.89, .54, 1.25],
    [-13.46, -2.14, -.95, .43, 2.6], [-7.12, -2.14, -1.21, .40, 4.61],
    [11.46, -.02, 39.13, .40, 1.10], [26.29, -.02, 41.39, .39, 2.90],
    [22.02, -5.02, -9.42, .42, 1.7], [-38.52, -.025, 32.37, .43, 2.0],
  ]) inlays.broadleaves(x, y, z, scale, angle, 6)
  kit.mesh('leaf', inlays.mesh())
}

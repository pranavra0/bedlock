import { Box3, BufferGeometry, Float32BufferAttribute, MathUtils, Sphere, Vector3 } from 'three'
import { style } from './palette'

// Centers, radii, and joins for four silhouettes drawn across the sky dome.
const shapes = {
  tower: [
    [-.66, -.27, .46, .26, .12], [-.33, -.02, .43, .44, .14],
    [-.18, .33, .39, .47, .12], [.10, .59, .34, .40, .11],
    [.39, .20, .48, .46, .14], [.65, -.23, .54, .29, .11],
  ],
  bank: [
    [-.88, -.24, .44, .22, .09], [-.54, .04, .48, .32, .10],
    [-.15, .15, .48, .52, .12], [.26, -.07, .50, .40, .13],
    [.63, .01, .43, .30, .10], [.91, -.23, .39, .20, .08],
  ],
  cluster: [
    [-.68, -.21, .50, .22, .09], [-.37, .06, .38, .38, .13],
    [.02, -.14, .43, .37, .08], [.36, .24, .41, .56, .12],
    [.64, -.19, .48, .26, .14], [.99, -.26, .28, .16, .06],
  ],
  wisp: [
    [-.89, -.36, .43, .17, .13], [-.51, -.18, .69, .19, .18],
    [-.05, -.02, .72, .19, .18], [.41, .18, .60, .15, .15],
    [.90, .36, .42, .12, .13],
  ],
} as const

type Cloud = readonly [shape: keyof typeof shapes, heading: number, elevation: number, width: number,
  height: number, seed: number, haze: number, light: number]

// Paint the wisps and horizon first, then the nearer cloud masses.
const banks: readonly Cloud[] = [
  ['wisp', -.92, .62, .35, .135, -19.4, .77, .40],
  ['wisp', -.31, .54, .30, .103, -4.8, .79, .30],
  ['wisp', .46, .69, .35, .096, 11.6, .81, .33],
  ['wisp', 1.14, .58, .31, .125, -28.9, .79, .36],
  ['wisp', 2.87, .44, .38, .088, 8.8, .84, .31],
  ['wisp', -2.08, .56, .28, .077, 13.6, .86, .27],
  ['bank', -.32, .106, .22, .073, -12.5, .66, .79],
  ['cluster', .29, .145, .13, .081, 2.3, .58, .86],
  ['bank', .94, .127, .20, .063, 3.8, .62, .86],
  ['bank', -2.77, .15, .29, .12, 31.5, .47, .77],
  ['cluster', -1.37, .17, .19, .12, -14.8, .56, .76],
  ['bank', -.98, .196, .15, .084, 14.3, .54, .81],
  ['cluster', .66, .36, .13, .126, 10.3, .51, .86],
  // The sun catches the upper left shoulder of this bank.
  ['tower', MathUtils.degToRad(style.sun.azimuth) + .038, .338, .16, .19, 17.8, .24, .96],
  ['cluster', -.13, .30, .11, .14, -21.6, .40, .93],
  ['cluster', .17, .40, .153, .124, -16.1, .32, .96],
  ['bank', .50, .22, .17, .103, 12.9, .43, .87],
  ['tower', .82, .31, .184, .22, -24.2, .19, .98],
  ['cluster', 1.40, .31, .14, .14, 45.6, .39, .81],
  ['bank', 1.82, .56, .21, .13, -11.2, .42, .82],
  ['tower', 2.12, .37, .26, .24, 9.4, .18, .84],
  ['cluster', 2.75, .25, .23, .17, -7.8, .22, .79],
  ['tower', -2.54, .39, .26, .22, 38.1, .24, .83],
  ['bank', -1.84, .31, .23, .16, 25.6, .35, .82],
  ['cluster', -1.19, .72, .21, .19, -20.8, .26, .90],
  ['bank', .22, .81, .24, .14, 28.3, .37, .87],
]

function hash(x: number, y: number) {
  const value = Math.imul(x ^ 0x3dcc, 1597334677) ^ Math.imul(y ^ 0x6afa, 3812015801)
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, y: number) {
  const i = Math.floor(x), j = Math.floor(y)
  const u = x - i, v = y - j
  const s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v)
  return MathUtils.lerp(MathUtils.lerp(hash(i, j), hash(i + 1, j), s),
    MathUtils.lerp(hash(i, j + 1), hash(i + 1, j + 1), s), t)
}

function lobe(x: number, y: number, cx: number, cy: number, sx: number, sy: number) {
  return (1 - Math.hypot((x - cx) / sx, (y - cy) / sy)) * sy
}

function contour(x: number, y: number, shape: keyof typeof shapes) {
  let edge = -4
  for (const [cx, cy, sx, sy, blend] of shapes[shape]) {
    const lobeEdge = lobe(x, y, cx, cy, sx, sy)
    const join = Math.max(blend - Math.abs(edge - lobeEdge), 0) / blend
    edge = Math.max(edge, lobeEdge) + join * join * blend * .25
  }
  return edge
}

function frayContour(edge: number, x: number, y: number, seed: number, shape: keyof typeof shapes) {
  const fray = (noise(x * 6.0 + seed, y * 6.0) - .5) * .134
    + (noise(x * 17 + seed, y * 17 + 9.4) - .5) * .037
  return edge + fray * (shape === 'wisp' ? .29 : 1)
}

export interface CloudBankRange {
  start: number
  count: number
  bounds: Sphere
}

export function makeCloudBanks(ranges?: CloudBankRange[]) {
  const positions: number[] = [], brush: number[] = [], pigment: number[] = [], indices: number[] = []
  const columns = 58, rows = 46, rowSize = columns + 1
  const gridX = Array.from({ length: rowSize }, (_, column) => MathUtils.lerp(-1.53, 1.53, column / columns))
  const gridY = Array.from({ length: rows + 1 }, (_, row) => MathUtils.lerp(-.72, 1.15, row / rows))
  const contours = new Map<keyof typeof shapes, Float64Array>()
  const box = new Box3()
  const point = new Vector3()
  for (const [shape, heading, elevation, width, height, seed, haze, light] of banks) {
    const firstIndex = indices.length
    const firstCoordinate = positions.length
    const direction = Math.sign(seed)
    const sunAcross = style.sun.direction[0] * Math.cos(heading) + style.sun.direction[2] * Math.sin(heading)
    const rimX = sunAcross * direction * .065
    // Banks of the same shape share the base silhouette. Each retains its
    // own seeded fray and sun-facing rim.
    let base = contours.get(shape)
    if (!base) {
      base = Float64Array.from({ length: rowSize * gridY.length }, (_, index) =>
        contour(gridX[index % rowSize], gridY[Math.floor(index / rowSize)], shape))
      contours.set(shape, base)
    }
    const samples = Array.from(base, (edge, index) => {
      const x = gridX[index % rowSize]
      const y = gridY[Math.floor(index / rowSize)]
      return { x, y, edge: frayContour(edge, x, y, seed, shape), vertex: -1 }
    })
    const vertex = (i: number) => {
      const sample = samples[i]
      if (sample.vertex >= 0) return sample.vertex
      const { x, y, edge } = sample
      const yaw = heading + direction * x * width
      const pitch = elevation + y * height
      const insideX = x + rimX
      const insideY = y + .054
      const inside = frayContour(contour(insideX, insideY, shape), insideX, insideY, seed, shape)
      const breakInRim = noise(x * 5.7 + seed * 1.7, y * 6.4) * .65 + noise(x * 12.1, y * 10.8 + seed) * .35
      const fold = lobe(x, y, shape === 'cluster' ? .27 : -.14, -.15, .84, .54)
        + .16 * (noise(x * 3.6 + seed, y * 3.3 + seed) - .5)
      const sunFace = y - .13 * x * direction - .32 * noise(x * 2.7 + seed, y * 2.8)
      sample.vertex = positions.length / 3
      positions.push(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
      brush.push(edge, inside, sunFace, fold)
      pigment.push(haze, light, breakInRim, shape === 'wisp' ? 0 : 1)
      return sample.vertex
    }
    const triangle = (a: number, b: number, c: number) => {
      if (Math.max(samples[a].edge, samples[b].edge, samples[c].edge) < -.044) return
      indices.push(vertex(a), vertex(b), vertex(c))
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const i = row * rowSize + col
        const next = i + rowSize
        if (direction > 0) {
          triangle(i, i + 1, next)
          triangle(i + 1, next + 1, next)
        } else {
          triangle(i, next, i + 1)
          triangle(i + 1, next, next + 1)
        }
      }
    }
    if (ranges && indices.length > firstIndex) {
      box.makeEmpty()
      for (let coordinate = firstCoordinate; coordinate < positions.length; coordinate += 3) {
        box.expandByPoint(point.fromArray(positions, coordinate))
      }
      const bounds = box.getBoundingSphere(new Sphere())
      // The vertex shader can move a unit vertex by up to .013 along XZ.
      bounds.radius += .014
      ranges.push({ start: firstIndex, count: indices.length - firstIndex, bounds })
    }
  }
  const geometry = new BufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('brush', new Float32BufferAttribute(brush, 4))
  geometry.setAttribute('pigment', new Float32BufferAttribute(pigment, 4))
  return geometry
}

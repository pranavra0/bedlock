import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Group, type Scene } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { EnvironmentKit } from './kit'

type Point = readonly [number, number, number]

export async function loadSpillgate() {
  const asset = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'environment/sluice-lock.glb')
  return asset.scene
}

function breakwater(kit: EnvironmentKit) {
  // Leave the playable deck's exposed vertical edge above the scenery lip.
  const lip: readonly Point[] = [[-62, -1.65, 60], [-62, -1.65, -60], [62, -1.65, -60], [62, -1.65, 60]]
  const shoulders: readonly Point[][] = [
    [[-65, -.8, 64], [-69, -.6, 27], [-65.1, -.9, -3], [-69, -.8, -36], [-65, -.8, -64]],
    [[-65, -.8, -64], [-27, -1.0, -65], [6, -.65, -64], [26, -1.25, -68], [65, -.8, -64]],
    [[65, -.8, -64], [67, -.7, -29], [65, -.9, -7], [70, -.6, 26], [65, -.8, 64]],
    [[65, -.8, 64], [27, -.65, 65], [4, -1.2, 64], [-28, -.85, 69], [-65, -.8, 64]],
  ]
  for (const [i, side] of shoulders.entries()) {
    const [ax, ay, az] = lip[i], [bx, by, bz] = lip[(i + 1) % 4]
    const inner = side.map((_, j) => {
      const t = j / (side.length - 1)
      return [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t] as const
    })
    for (let j = 1; j < side.length; j++) {
      const a = side[j - 1], b = side[j]
      const foot = ([x, , z]: Point): Point => [x + Math.sign(x) * 2.2, -9.45, z + Math.sign(z) * 2.2]
      kit.triangles('bank', [inner[j - 1], a, b, inner[j]], [0, 2, 1, 0, 3, 2])
      kit.triangles('facade', [a, foot(a), foot(b), b], [0, 2, 1, 0, 3, 2])
    }
  }
}

function bedrock(kit: EnvironmentKit, yaw: number, x: number, z: number,
  profile: readonly (readonly [number, number])[], depth: number) {
  const cosine = Math.cos(yaw), sine = Math.sin(yaw)
  const crestLine = profile.flatMap((sample, i) => {
    const next = profile[i + 1]
    if (!next) return [sample]
    return [sample, [(sample[0] + next[0]) * .5, (sample[1] + next[1]) * .5 + Math.sin(i * 2.51) * 1.6] as const]
  })
  const rows = [
    { setback: 1, height: .03, width: 1.17 },
    { setback: .68, height: .36, width: 1.04 },
    { setback: .31, height: .77, width: .97 },
    { setback: -.10, height: 1, width: .91 },
    { setback: -.43, height: .79, width: .94 },
    { setback: -.83, height: .35, width: 1.04 },
    { setback: -1.15, height: .03, width: 1.11 },
  ]
  const points = rows.flatMap(({ setback, height, width }, row) =>
    crestLine.map(([across, crest], col) => {
      const fold = Math.sin(col * 1.21 + row * 1.7) * .105 + Math.sin(col * .67 - row * 2.0) * .064
      const offset = across * width + fold * depth * .39
      const away = depth * (setback + fold)
      return [x + offset * cosine + away * sine, -9.6 + crest * height * (1 + fold * .62),
        z - offset * sine + away * cosine] as const
    }))
  const triangles = []
  for (let row = 0; row < rows.length - 1; row++) {
    for (let col = 0; col < crestLine.length - 1; col++) {
      const i = row * crestLine.length + col
      const next = i + crestLine.length
      if ((row + col) % 2) triangles.push(i, i + 1, next, i + 1, next + 1, next)
      else triangles.push(i, i + 1, next + 1, i, next + 1, next)
    }
  }
  kit.triangles('ridge', points, triangles)
}

export function buildSluiceSetting(kit: EnvironmentKit, gate: Group) {
  const setting = kit.frame(0, 0, 0)
  setting.part('water', [0, -9.58, 0], [596, .10, 596])
  breakwater(kit)

  // The bank, cutwater and control works recede behind the playable intake.
  gate.position.set(13, -8.9, -90)
  kit.model(gate, { concrete: 'concrete', trim: 'trim', facade: 'facade', recess: 'recess',
    hazard: 'hazard', steel: 'steel' })
  const spillgate = kit.frame(gate.position.x, gate.position.y, gate.position.z)
  // Follow the inner edge of the cast arch ring in the spillgate asset.
  spillgate.stroke(Array.from({ length: 9 }, (_, i) =>
    [-32 + i * 4, 22.33 + 9 * Math.sin(Math.PI * i / 8), 1.702] as const), .96)
  spillgate.stroke([[-42.8, 39.20, 2.352], [9.8, 39.20, 2.352]], .67)
  setting.profile('facade', [[-51, -12], [86, -12], [83, -4], [51, -3], [43, -5],
    [11, -5], [3, -6.5], [-16, -6.5], [-26, -4.5], [-46, -4]], -82, -113)
  setting.part('recess', [65.8, 13.2, -88.94], [5.8, 1.26, .11])
  setting.part('trim', [65.8, 12.52, -88.48], [6.5, .27, 1.43])
  kit.triangles('cascade', [
    [63.18, 12.66, -88.34], [68.36, 12.66, -88.34],
    [62.59, 5.3, -87.21], [68.69, 5.3, -87.13],
    [61.85, -5.3, -84.95], [69.35, -5.3, -84.79],
  ], [0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5])
  setting.profile('concrete', [[48, -12], [93, -12], [92, 4], [83, 14], [83, 21], [72, 21],
    [70, 14], [58, 14], [54, 3], [48, 2]], -119, -138)

  // A missing viaduct span lines up with the western lock chamber.
  const returnLine = kit.frame(-88, -8.6, -80)
  for (const [left, right, height] of [[-25, -18, 25], [0, 7, 25], [23, 29, 24]]) {
    returnLine.profile('concrete', [[left - 1.6, 0], [right + 1.6, 0], [right, height - 2],
      [right + 1.1, height], [left - 1.1, height], [left, height - 2]], 4.5, -4.5)
    returnLine.part('recess', [(left + right) / 2, height / 2, 4.51], [.34, height * .73, .027])
  }
  returnLine.profile('steel', [[-39, 24.4], [8, 24.4], [10.7, 24.82], [15.3, 24.9],
    [14.7, 26.0], [18.8, 27.2], [14.1, 28.2], [-39, 28.2]], 5, -5)
  returnLine.profile('concrete', [[16, 22.8], [26, 23.7], [34.7, 21.4], [36.4, 22.6],
    [28, 26.3], [23, 26.7]], 5, -5)
  for (const z of [-3.2, .88, 3.3]) {
    returnLine.part('recess', [17.7, 27.1, z], [8, .095, .11])
  }

  // The off-map foothills back the machinery with softer, geological silhouettes.
  bedrock(kit, .16, -161, -75, [[-77, -4], [-64, 13], [-48, 21], [-40, 32], [-26, 32],
    [-17, 44], [1, 49], [21, 38], [29, 40], [41, 26], [61, 23], [79, -4]], 29)
  bedrock(kit, -.13, -105, -171, [[-73, -3], [-55, 24], [-43, 36], [-27, 40], [-13, 52],
    [4, 61], [19, 49], [34, 37], [47, 24], [62, 10], [83, -3]], 30)
  bedrock(kit, .21, 36, -215, [[-57, -2], [-40, 11], [-21, 16], [-9, 27], [7, 31],
    [16, 26], [32, 36], [46, 29], [52, 18], [61, -3]], 26)
  bedrock(kit, -.40, 147, -112, [[-51, -2], [-40, 13], [-20, 27], [-12, 23], [-2, 37], [11, 43],
    [23, 39], [34, 26], [41, 29], [61, 25], [69, 13], [83, -2]], 42)
  bedrock(kit, .57, 94, 33, [[-27, -2], [-20, 7], [-11, 12], [-6, 16], [3, 12],
    [17, 10], [25, -3]], 16)
  bedrock(kit, -.43, -93, 54, [[-27, -3], [-13, 9], [-5, 12], [2, 15], [11, 10], [27, -3]], 16)
  bedrock(kit, .43, 110, 110, [[-35, -3], [-26, 11], [-19, 11], [-7, 19], [13, 22],
    [31, 15], [48, 13], [66, -3]], 40)
  bedrock(kit, -.36, -118, 113, [[-64, -4], [-53, 13], [-43, 24], [-21, 24], [-8, 41],
    [10, 39], [18, 28], [26, 31], [53, 15], [77, -4]], 48)

  // Intake stacks and intervening sheds mark the scale of the far bank.
  const pumping = kit.frame(107, -7, -116)
  pumping.profile('facade', [[-17, -1], [24, -1], [24, 9], [15, 9], [15, 15], [-8, 15], [-17, 8]], 8, -11)
  for (const x of [-8, -1, 6, 13]) {
    pumping.part('recess', [x, 8.4, 8.035], [2.5, 7.2, .055])
    pumping.part('concrete', [x + 2.9, 6.7, 8.25], [1, 13.8, .8])
  }
  for (const [x, h, w] of [[-5, 46, 5], [6, 36, 5.7], [16, 29, 4.4]]) {
    pumping.profile('steel', [[x - w * .55, 9], [x + w * .55, 9], [x + w * .39, h - 1],
      [x + w * .50, h - 1], [x + w * .50, h], [x - w * .50, h], [x - w * .50, h - 1],
      [x - w * .39, h - 1]], w * .47 - 6, -w * .47 - 6)
  }
}


// The outfall once had a backup for the backup. Both share a horizon silhouette.
export function buildPressureWorks(kit: EnvironmentKit) {
  const frame = kit.frame(-53, -10, -139)
  const pillars = [-23, 22]
  for (const x of pillars) {
    frame.profile('plainFacade', [[x - 8, 0], [x + 8, 0], [x + 5.4, 51], [x + 3.7, 63],
      [x - 4.4, 63], [x - 6.6, 47]], 7, -7)
    frame.part('steel', [x, 48, 7.2], [4.7, 2.6, 1.3])
    frame.part('plainOxide', [x, 64, 0], [9.7, 2.9, 15.8])
    frame.part('pavement', [x, 61, 0], [5.4, 1.9, 15.5])
    frame.part('recess', [x, 34, 7.07], [1.25, 29, 0.2])
    for (const y of [13.5, 26.3, 39.1, 51.9]) frame.part('steel', [x, y, 7.55], [13.6, 0.48, 1.2])
  }
  frame.part('plainSteel', [-0.5, 53, 0], [44, 2.4, 7])
  for (let i = -4; i <= 4; i++) {
    const x = i * 4.3
    frame.profile('plainSteel', [[x - 2, 51.8], [x + 2, 51.8], [x + .5, 47], [x - .5, 47]], 3.1, -3.1)
  }
  const conduit = kit.frame(87, -10, -142)
  for (const [x, y, z] of [[0, 40, 0], [14, 51, -7], [31, 39, -15], [43, 59, -23]]) {
    conduit.part('plainSteel', [x, y / 2, z], [6.8, y, 8.7])
    conduit.part('plainOxide', [x, y, z], [8.3, 1.8, 10.1])
  }
  conduit.part('plainFacade', [17, 5.5, -8], [58, 13, 27])
}
import type { EnvironmentKit } from './kit'

type Point = readonly [number, number, number]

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

export function buildSluiceSetting(kit: EnvironmentKit) {
  const setting = kit.frame(0, 0, 0)
  setting.part('water', [0, -9.58, 0], [596, .10, 596])
  breakwater(kit)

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

  // Intake stacks mark the scale of the far bank, rising straight from the water.
  const pumping = kit.frame(107, -7, -116)
  for (const [x, h, w] of [[-5, 46, 5], [6, 36, 5.7], [16, 29, 4.4]]) {
    pumping.profile('steel', [[x - w * .55, -3], [x + w * .55, -3], [x + w * .39, h - 1],
      [x + w * .50, h - 1], [x + w * .50, h], [x - w * .50, h], [x - w * .50, h - 1],
      [x - w * .39, h - 1]], w * .47 - 6, -w * .47 - 6)
  }
}


// Two plain chimneys stand on the far horizon and carry the outfall smoke.
export function buildPressureWorks(kit: EnvironmentKit) {
  const frame = kit.frame(-53, -10, -139)
  for (const x of [-23, 22]) {
    frame.profile('plainFacade', [[x - 5, 0], [x + 5, 0], [x + 3.4, 51], [x + 2.6, 63],
      [x - 2.6, 63], [x - 3.4, 51]], 4.5, -4.5)
    frame.part('plainOxide', [x, 63.6, 0], [6.4, 1.2, 6.4])
  }
}

import { Color, Group, Matrix4, Mesh, Quaternion, Vector3 } from 'three'
import type { Dressing } from '../../../packages/content/maps/paradiso/island'
import { sceneryModel, type SceneryModel, type SceneryPiece } from '../assets/scenery'
import { architectureGeometry } from './index-architecture'
import { illustratedKind } from './illustrated-materials'
import type { EnvironmentKit } from './kit'
import { surfaceAppearance, type EnvironmentMaterials, type Finish } from './materials'

/**
 * How a model's turning parts move, by model and part: a spin about one of the part's own axes, in radians per
 * second, or a cabin that hangs level as its wheel turns. Parts not listed here are baked in place.
 */
type Motion = { spin: 'x' | 'y' | 'z'; rate: number } | { hang: string } | { bob: number; sway: number }
const motions: Record<string, Record<string, Motion>> = {
  sunburst: { fan: { spin: 'z', rate: -0.45 } },
  windmill: { sails: { spin: 'z', rate: -0.6 } },
  watermill: { wheel: { spin: 'x', rate: 0.7 } },
  ferris: { wheel: { spin: 'z', rate: 0.12 }, ...Object.fromEntries(Array.from({ length: 12 }, (_, k) => ['cabin' + k, { hang: 'wheel' }])) },
  blimp: { hull: { bob: 0.9, sway: 0.06 } },
  'flag-giant': {},
}

/** The transform that stands a model at its dressing, fitted to the dressing's size. */
export function placement(model: SceneryModel, { at, yaw, size }: Dressing) {
  const extent = model.bounds.getSize(new Vector3())
  const given = (['x', 'y', 'z'] as const).filter(axis => size[axis] !== undefined)
  const scales = given.map(axis => size[axis]! / (extent[axis] || 1))
  const uniform = scales.reduce((sum, scale) => sum + scale, 0) / (scales.length || 1)
  const scale = new Vector3(size.x !== undefined ? size.x / (extent.x || 1) : uniform,
    size.y !== undefined ? size.y / (extent.y || 1) : uniform, size.z !== undefined ? size.z / (extent.z || 1) : uniform)
  // The middle of the bounds' base stands at the dressing: a model kept only for its turning parts sits above its origin.
  const { min, max } = model.bounds
  const base = new Matrix4().makeTranslation(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2)
  return new Matrix4().compose(new Vector3(at.x, at.y, at.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), scale)
    .multiply(base)
}

const sceneryFinishes: Readonly<Record<string, Finish>> = {
  watertower: 'paintedToy', mast: 'metalToy', streetlight: 'metalToy',
  ferris: 'paintedToy', windmill: 'paintedToy', watermill: 'paintedToy', cactus: 'paintedToy',
  rocket: 'paintedToy', blimp: 'paintedToy', lighthouse: 'paintedToy',
}
const finishOf = (dressing: Dressing): Finish => dressing.glow ? 'toyGlow' : sceneryFinishes[dressing.model] ?? 'toy'

// These are the town asset recipe's glass, tomato and sunflower swatches. It bakes per-face shade
// by scaling all three channels together, so the pigment still identifies the material.
const glassPaint = new Color(0x9fd3ee)
const roofPaints = [new Color(0xe5533d), new Color(0xf6c33a)]
const townKinds = new WeakMap<SceneryPiece, Uint8Array>()

function matchesPaint(r: number, g: number, b: number, paint: Color) {
  const shade = g / paint.g
  return shade > .4 && Math.abs(r - Math.min(1, paint.r * shade)) < .004
    && Math.abs(b - Math.min(1, paint.b * shade)) < .004
}

function townMaterialKinds(piece: SceneryPiece) {
  const cached = townKinds.get(piece)
  if (cached) return cached
  const { colors } = piece
  const kinds = new Uint8Array(colors.length / 9)
  for (let i = 0; i < colors.length; i += 9) {
    const r = colors[i], g = colors[i + 1], b = colors[i + 2]
    kinds[i / 9] = matchesPaint(r, g, b, glassPaint) ? illustratedKind.glass
      : roofPaints.some(paint => matchesPaint(r, g, b, paint)) ? illustratedKind.enamel : illustratedKind.concrete
  }
  townKinds.set(piece, kinds)
  return kinds
}

// The hub stays upright while the golden blades spin behind it. Build in units of the
// original dressing height so the ornaments follow moves and resizes in the editor.
function landmarkDetails(kit: EnvironmentKit, item: Dressing, parent: Matrix4) {
  if (item.model !== 'sunburst' && item.model !== 'cactus') return
  const { at, yaw } = item
  const sun = item.model === 'sunburst'
  const scale = (item.size.y ?? 0) / (sun ? 24 : 34)
  if (!scale) return
  const pose = new Matrix4().makeRotationY(yaw).scale(new Vector3(scale, scale, scale)).setPosition(at.x, at.y, at.z)
  kit.withTransform(parent.clone().multiply(pose), () => {
    if (!sun) {
      // Two tiers of pointed prickly pear petals.
      for (let i = 0; i < 12; i++) {
        const petal = kit.frame(0, 32.5, 0, new Quaternion().setFromAxisAngle(new Vector3(0,1,0), i * Math.PI / 6))
        const reach = i % 2 ? 4.3 : 6
        const tip = i % 2 ? 6 : 3.7
        petal.profile(i % 2 ? 'towerLip' : 'towerPlum', [[0,0],[3,.2],[reach,tip],[2,tip-.65]], .72, -.72)
      }
      return
    }
    const oval = (x: number, y: number, w: number, h: number) => Array.from({ length: 24 }, (_, i) => {
      const a = i * Math.PI / 12
      return [x + w * Math.cos(a), y + h * Math.sin(a)] as const
    })
    const hub = kit.frame(0,12,0)
    hub.profile('towerInk', oval(0,0,4.8,4.8), 2,-2)
    for (const side of [0, Math.PI]) {
      const face = kit.frame(0,12,0,new Quaternion().setFromAxisAngle(new Vector3(0,1,0),side))
      face.profile('towerLip', oval(0,0,4.45,4.45), 2.2,2)
      face.profile('towerLight', oval(0,0,3.8,3.8), 2.3,2.2)
      face.profile('towerInk', oval(-1.35,.6,.46,1.1), 2.4,2.3)
      face.profile('towerInk', [[.45,.5],[2,1.55],[2.4,1.15],[1.35,.52],[2.4,.05],[2,-.35]], 2.4,2.3)
      face.profile('towerInk', [[-1.5,-.94],[1.5,-.94],[.7,-2.3],[0,-2.55],[-.7,-2.3]], 2.4,2.3)
      face.profile('towerLip', oval(0,-1.95,.63,.38), 2.5,2.4)
    }
  })
}

/** Bakes every dressing's still pieces into the kit. Returns the turning ones, for `addSceneryMotion` after the bake. */
export function addScenery(kit: EnvironmentKit, dressing: readonly Dressing[], parent?: Matrix4) {
  const moving: { dressing: Dressing; model: SceneryModel; transform: Matrix4 }[] = []
  for (const item of dressing) {
    const model = sceneryModel(item.model)
    if (!model) continue
    const transform = parent ? parent.clone().multiply(placement(model, item)) : placement(model, item)
    landmarkDetails(kit, item, parent ?? new Matrix4())
    const motion = motions[item.model] ?? {}
    const still = [...(model.body ? [model.body] : []), ...[...model.parts].filter(([name]) => !motion[name]).map(([, piece]) => piece)]
    for (const piece of still) {
      const at = transform.clone().multiply(new Matrix4().makeTranslation(piece.pivot.x, piece.pivot.y, piece.pivot.z))
      const kinds = !item.glow && /^(shop|hall|house)-/.test(item.model) ? townMaterialKinds(piece) : undefined
      kit.colored(finishOf(item), piece.positions, piece.normals, piece.colors, at, kinds)
    }
    if ([...model.parts.keys()].some(name => motion[name])) moving.push({ dressing: item, model, transform })
  }
  return moving
}

function partMesh(piece: SceneryPiece, finish: Finish, materials: EnvironmentMaterials) {
  const { color, kind, rim } = surfaceAppearance(finish)
  const geometry = architectureGeometry([{
    positions: Array.from(piece.positions), normals: Array.from(piece.normals), colors: Array.from(piece.colors),
    paint: [color.r, color.g, color.b, kind, rim],
  }], piece.positions.length / 3)
  return new Mesh(geometry, materials.get('architecture'))
}

/** The turning parts, as meshes that move every frame. Dressing only: none of them carries collision. */
export function addSceneryMotion(root: Group, materials: EnvironmentMaterials, moving: ReturnType<typeof addScenery>) {
  for (const { dressing, model, transform } of moving) {
    const mount = new Group()
    mount.name = 'Scenery ' + dressing.model
    transform.decompose(mount.position, mount.quaternion, mount.scale)
    const motion = motions[dressing.model]
    const meshes = new Map<string, Mesh>()
    for (const [name, piece] of model.parts) {
      if (!motion[name]) continue
      const mesh = partMesh(piece, finishOf(dressing), materials)
      mesh.position.copy(piece.pivot)
      meshes.set(name, mesh)
      mount.add(mesh)
    }
    const phase = (dressing.at.x * 0.37 + dressing.at.z * 0.11) % 6.28
    for (const [name, mesh] of meshes) {
      const move = motion[name]
      const rest = mesh.position.clone()
      if ('spin' in move) {
        mesh.onBeforeRender = () => { mesh.rotation[move.spin] = (performance.now() / 1000 * move.rate + phase) % (Math.PI * 2) }
      } else if ('hang' in move) {
        const wheel = meshes.get(move.hang)!
        const center = wheel.position, offset = rest.clone().sub(center)
        mesh.onBeforeRender = () => {
          mesh.position.copy(offset).applyAxisAngle(new Vector3(0, 0, 1), wheel.rotation.z).add(center)
        }
      } else {
        mesh.onBeforeRender = () => {
          const t = performance.now() / 1000 + phase
          mesh.position.set(rest.x, rest.y + Math.sin(t * 0.5) * move.bob * (1 / mount.scale.y), rest.z)
          mesh.rotation.set(Math.sin(t * 0.3) * move.sway * 0.3, Math.sin(t * 0.21) * move.sway, 0)
        }
      }
    }
    root.add(mount)
  }
}

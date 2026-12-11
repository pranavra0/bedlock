import { Box3, Matrix4, Mesh, Vector3, type BufferGeometry, type Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

/**
 * Scenery models: sourced meshes recolored to a map's palette by scripts/maps/build-paradiso-assets.py. Each file
 * holds one node per model, its base centered on the origin, with a `body` mesh and any turning parts, each part
 * pivoting at its own origin. They carry per-vertex colors and no materials: the stage shades them like the rest of
 * its architecture.
 */
export interface SceneryPiece {
  /** Non-indexed triangles in the piece's own frame: three floats per corner. */
  positions: Float32Array
  normals: Float32Array
  /** Linear colors per corner. */
  colors: Float32Array
  /** The piece's pivot in the model's frame. The body's is the origin. */
  pivot: Vector3
}

export interface SceneryModel {
  body?: SceneryPiece
  parts: ReadonlyMap<string, SceneryPiece>
  /** The model's bounds, all its pieces included. */
  bounds: Box3
}

const loader = new GLTFLoader()
const models = new Map<string, SceneryModel>()

function piece(mesh: Mesh, pivot: Vector3): SceneryPiece {
  const geometry = (mesh.geometry as BufferGeometry).index ? (mesh.geometry as BufferGeometry).toNonIndexed() : mesh.geometry as BufferGeometry
  const local = new Matrix4().compose(new Vector3(), mesh.quaternion, mesh.scale)
  const placed = geometry.clone().applyMatrix4(local)
  const color = placed.getAttribute('color')
  const count = placed.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color ? color.getX(i) : 1
    colors[i * 3 + 1] = color ? color.getY(i) : 1
    colors[i * 3 + 2] = color ? color.getZ(i) : 1
  }
  if (!placed.getAttribute('normal')) placed.computeVertexNormals()
  return {
    positions: Float32Array.from(placed.getAttribute('position').array),
    normals: Float32Array.from(placed.getAttribute('normal').array),
    colors, pivot,
  }
}

/** Loads scenery files from public/models, by name without the extension. A model missing later simply isn't drawn. */
export async function loadScenery(files: readonly string[]) {
  await Promise.all(files.map(async file => {
    const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + 'models/' + file + '.glb')
    scene.updateMatrixWorld(true)
    for (const holder of scene.children as Object3D[]) {
      const parts = new Map<string, SceneryPiece>()
      const model: SceneryModel = { parts, bounds: new Box3() }
      for (const child of holder.children) {
        if (!(child instanceof Mesh)) continue
        // The loader turns the exporter's "model.part" into "model_part".
        const name = child.name.slice(holder.name.length + 1)
        const made = piece(child, child.position.clone())
        if (name === 'body') model.body = made
        else parts.set(name, made)
        model.bounds.expandByObject(child, true)
      }
      models.set(holder.name, model)
    }
  }))
}

export const sceneryModel = (name: string) => models.get(name)

/** Model names exposed to the world editor's asset library after loading. */
export const sceneryNames = () => [...models.keys()]

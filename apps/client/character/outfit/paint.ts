import {
  Color, DoubleSide, LOD, Mesh, Object3D, SkinnedMesh, Vector4, type BufferGeometry, type Material, type MeshToonMaterialParameters,
} from 'three'
import { CelMaterial } from '../../environment/materials'
import { outfitOutline, type CharacterFinish } from '../lighting'

/** Cel material for a generated outfit piece. */
export function cel(color: number | Color, finish: CharacterFinish = 'suit', parameters: MeshToonMaterialParameters = {}) {
  return new CelMaterial({ color: new Color(color), ...parameters }, finish)
}

export interface GarmentPaint {
  base: number
  trim?: number
  /** Width of the contrasting band along the garment's edge, in metres. */
  trimWidth?: number
  stripe?: number
  /** Stripes per metre of height; 0 for none. */
  stripeFrequency?: number
  /** Fraction of each stripe period painted in the stripe colour. */
  stripeDuty?: number
  /** Bind-space height below which the trim colour is painted, for footwear soles. */
  soleLine?: number
}

/**
 * A garment shell's material. The `garment` attribute carries the signed
 * distance to the garment's edge (x), the bind-space height (y), and the
 * distance to a fabric join (z). A join can get a contact shadow without
 * changing the cut or the dyed trim.
 */
export class GarmentMaterial extends CelMaterial {
  readonly trim = { value: new Color() }
  readonly stripe = { value: new Color() }
  readonly bands = { value: new Vector4() }

  constructor(paint: GarmentPaint) {
    super({ color: new Color(paint.base), side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }, 'cloth')
    this.setPaint(paint)
  }

  setPaint(paint: GarmentPaint) {
    this.color.set(paint.base)
    this.trim.value.set(paint.trim ?? paint.base)
    this.stripe.value.set(paint.stripe ?? paint.trim ?? paint.base)
    this.bands.value.set(paint.trim === undefined ? 0 : paint.trimWidth ?? 0.018, paint.stripeFrequency ?? 0, paint.stripeDuty ?? 0.5,
      paint.soleLine ?? -9)
  }

  override onBeforeCompile(shader: Parameters<CelMaterial['onBeforeCompile']>[0]) {
    super.onBeforeCompile(shader)
    shader.uniforms.uTrim = this.trim
    shader.uniforms.uStripe = this.stripe
    shader.uniforms.uBands = this.bands
    shader.vertexShader = 'attribute vec3 garment;\nvarying vec3 vGarment;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGarment = garment;')
    shader.fragmentShader = 'uniform vec3 uTrim, uStripe;\nuniform vec4 uBands;\nvarying vec3 vGarment;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        float edgeAA = max(0.0001, fwidth(vGarment.x) * 0.6);
        float heightAA = max(0.0001, fwidth(vGarment.y) * 0.6);
        float joinAA = max(0.0001, fwidth(vGarment.z) * 0.6);
        if (vGarment.x < 0.0) discard;
        if (uBands.y > 0.0) {
          float stripeDist = abs(fract(vGarment.y * uBands.y) - 0.5);
          float stripeAA = min(0.5, heightAA * uBands.y);
          float stripe = 1.0 - smoothstep(uBands.z * 0.5 - stripeAA, uBands.z * 0.5 + stripeAA, stripeDist);
          diffuseColor.rgb = mix(diffuseColor.rgb, uStripe, stripe);
        }
        float trim = uBands.x > 0.0 ? 1.0 - smoothstep(uBands.x - edgeAA, uBands.x + edgeAA, vGarment.x) : 0.0;
        float tread = 1.0 - smoothstep(uBands.w - heightAA, uBands.w + heightAA, vGarment.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, uTrim, max(trim, tread));
        float join = 1.0 - smoothstep(0.002 - joinAA, 0.014 + joinAA, vGarment.z);
        float soleJoin = 1.0 - smoothstep(0.001 - heightAA, 0.008 + heightAA, abs(vGarment.y - uBands.w));
        float contact = max(0.46 * max(join, soleJoin), gl_FrontFacing ? 0.0 : 0.30);
        diffuseColor.rgb *= 1.0 - contact;
      `)
  }

  override customProgramCacheKey() { return 'cel-garment' }

  override clone() {
    const copy = new GarmentMaterial({ base: 0 })
    copy.copy(this)
    copy.trim.value.copy(this.trim.value)
    copy.stripe.value.copy(this.stripe.value)
    copy.bands.value.copy(this.bands.value)
    return copy as this
  }
}

/** Adds the pilot's ink line to a generated mesh, skinned or rigid. */
export function inked<T extends Mesh>(mesh: T, clip = false, cloth = clip) {
  const fill = (mesh.material as CelMaterial).color
  const { material, range } = outfitOutline(fill, clip, cloth)
  const outline = (mesh as unknown as SkinnedMesh).isSkinnedMesh
    ? new SkinnedMesh(mesh.geometry, material)
    : new Mesh(mesh.geometry, material)
  if (outline instanceof SkinnedMesh) {
    const skin = mesh as unknown as SkinnedMesh
    outline.bind(skin.skeleton, skin.bindMatrix)
    outline.frustumCulled = false
  }
  outline.name = 'outfit:ink'
  const lod = new LOD()
  lod.addLevel(outline)
  lod.addLevel(new Object3D(), range)
  mesh.add(lod)
  return mesh
}

/** Disposes geometry and materials under a root; textures are owned by their caches. */
export function disposeTree(root: Object3D) {
  root.traverse(node => {
    const mesh = node as Mesh<BufferGeometry, Material | Material[]>
    if (!mesh.isMesh) return
    mesh.geometry.dispose()
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose()
  })
}

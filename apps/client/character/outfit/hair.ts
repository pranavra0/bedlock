import { Box3, Color, Float32BufferAttribute, Group, Mesh, Vector3, type BufferGeometry, type Object3D } from 'three'
import type { HairStyle } from '../../../../packages/content/cosmetics/catalog'
import { CelMaterial } from '../../environment/materials'
import { modelScene } from '../../assets/models'
import { cel, inked } from './paint'
import type { ChainTube, SpringChain } from './springs'

/**
 * Paints the highlight band authored into `_shine` (scripts/characters/build-hair.py). The field is a tent cut at
 * 0.5, so the band keeps the hard, angular edges the build gave it. The band is drawn as a lighter shade of the
 * dye, at full strength where the key light reaches it and softer on the shadow side.
 */
function shineBand(material: CelMaterial) {
  const compile = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = shader => {
    compile(shader)
    shader.vertexShader = 'attribute float shine;\nvarying float vShine;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShine = shine;')
    shader.fragmentShader = 'varying float vShine;\n' + shader.fragmentShader
      .replace('vec3 actorShade = shadeActor(diffuseColor.rgb, worldNormal, -ray);', /* glsl */ `
        vec3 actorShade = shadeActor(diffuseColor.rgb, worldNormal, -ray);
        float shineEdge = clamp(0.65 * fwidth(vShine), 1e-3, 0.26);
        float band = smoothstep(0.5 - shineEdge, 0.5 + shineEdge, vShine);
        float keyFacing = smoothstep(-0.16, 0.40, dot(worldNormal, uActorKey));
        vec3 sheen = mix(diffuseColor.rgb * 1.2, vec3(0.80, 0.75, 0.82), 0.27);
        actorShade = mix(actorShade, max(actorShade, sheen), band * mix(0.18, 0.88, keyFacing));
      `)
  }
  material.customProgramCacheKey = () => 'cel-hair-shine'
}

/**
 * Sculpted anime hair from `hair.glb` (built by scripts/characters/build-hair.py).
 * Each style is a rigid, closed mesh in the head bone's frame, fitted to body A's
 * head and dyed here per vertex from the root colour to the tip colour along the
 * `_tip` attribute. Its `Tie` part takes the tip colour.
 */

export interface HairBuild {
  root: Group
  chains: { chain: SpringChain; tube: ChainTube }[]
  crown: HairCrown
}

export interface HairCrown {
  bounds: (from: number, halfWidth: number) => Box3
  topAt: (x: number, z: number, reach: number) => number
  tuck: (bandY: number, height: number, width: number, depth: number, centerZ: number) => void
}

type HairMesh = Mesh<BufferGeometry, CelMaterial>

/**
 * @param frame a group in bind orientation that follows the head
 * @param origin the head bone's position in that frame
 * @param faceWidth the body's face width, which the style is scaled to
 */
export function buildHair(frame: Object3D, origin: { x: number; y: number; z: number }, faceWidth: number, style: HairStyle,
  hairColor: number, tipColor: number): HairBuild {
  const library = modelScene('hair').getObjectByName('hair')!
  const source = library.getObjectByName(`hair_${style}`) as HairMesh | undefined
  const root = new Group()
  root.name = 'outfit:hair'
  root.position.set(origin.x, origin.y, origin.z)
  root.scale.setScalar(faceWidth / (library.userData.faceWidth as number))
  frame.add(root)
  const visit = (sample: (point: Vector3) => void) => {
    const point = new Vector3()
    for (const mesh of root.children as HairMesh[]) {
      const position = mesh.geometry.getAttribute('position')
      for (let vertex = 0; vertex < position.count; vertex++) {
        sample(point.fromBufferAttribute(position, vertex).multiply(root.scale).add(root.position))
      }
    }
  }
  const crown: HairCrown = {
    bounds: (from, halfWidth) => {
      const box = new Box3()
      visit(point => {
        if (point.y >= from && Math.abs(point.x) <= halfWidth) box.expandByPoint(point)
      })
      return box
    },
    topAt: (x, z, reach) => {
      let y = -Infinity
      visit(point => {
        if ((point.x - x) ** 2 + (point.z - z) ** 2 < reach ** 2) y = Math.max(y, point.y)
      })
      return y
    },
    tuck: (bandY, height, width, depth, centerZ) => {
      for (const mesh of root.children as HairMesh[]) {
        const position = mesh.geometry.getAttribute('position')
        const point = new Vector3()
        for (let vertex = 0; vertex < position.count; vertex++) {
          point.fromBufferAttribute(position, vertex).multiply(root.scale).add(root.position)
          const rise = (point.y - bandY) / height
          if (rise <= 0) continue
          // Tuck high tufts under the dome and leave the fringe and tails free below the band.
          const brimBlend = Math.min(1, rise * 6)
          const radial = Math.hypot(point.x / width, (point.z - centerZ) / depth)
          const dome = Math.sqrt(Math.max(0.04, 1 - Math.min(0.96, rise) ** 2)) * 0.94
          const scale = 1 - (1 - Math.min(1, dome / Math.max(1e-4, radial))) * brimBlend
          point.set(point.x * scale, Math.min(point.y, bandY + height * 0.96), centerZ + (point.z - centerZ) * scale)
          point.sub(root.position).divide(root.scale)
          position.setXYZ(vertex, point.x, point.y, point.z)
        }
        position.needsUpdate = true
        mesh.geometry.computeBoundingSphere()
      }
    },
  }
  if (!source) return { root, chains: [], crown }
  const color = new Color(hairColor)
  const tip = new Color(tipColor)
  const mix = new Color()
  // The ink line takes its colour from the material; give it a darkened hair colour.
  const inkSource = cel(color.clone().multiplyScalar(0.75), 'hair')
  for (const part of source.isMesh ? [source] : source.children as HairMesh[]) {
    const geometry = part.geometry.clone()
    const tie = part.material.name === 'Tie'
    const along = geometry.getAttribute('_tip')
    const colors = new Float32Array(along.count * 3)
    for (let vertex = 0; vertex < along.count; vertex++) {
      (tie ? tip : mix.copy(color).lerp(tip, along.getX(vertex))).toArray(colors, vertex * 3)
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    geometry.setAttribute('shine', geometry.getAttribute('_shine'))
    geometry.setAttribute('ink', geometry.getAttribute('_ink'))
    const material = new CelMaterial({ vertexColors: true }, 'hair')
    shineBand(material)
    const mesh = new Mesh(geometry, inkSource)
    inked(mesh, false, false, 'ink')
    mesh.material = material
    root.add(mesh)
  }
  inkSource.dispose()
  return { root, chains: [], crown }
}

import {
  AmbientLight, DepthTexture, DirectionalLight, FogExp2, Group, Matrix4, MeshDepthMaterial, OrthographicCamera, RedFormat,
  Scene, UnsignedIntType, Vector3, WebGLRenderer, WebGLRenderTarget, type Camera,
} from 'three'
import { addAtmosphere } from './atmosphere'
import { EnvironmentKit } from './kit'
import { EnvironmentMaterials, staticShadowLayer } from './materials'
import { palette, quality, readQuality, style } from './palette'
import { makePost } from './post'

function bakeSun(renderer: WebGLRenderer, scene: Scene, materials: EnvironmentMaterials, center: Vector3, span: number, resolution: number) {
  const camera = new OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 1, span * 175 / 116)
  camera.position.copy(center).addScaledVector(materials.atmosphere.uSun.value, span * 88 / 116)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  camera.layers.set(staticShadowLayer)
  const depth = new DepthTexture(resolution, resolution, UnsignedIntType)
  const target = new WebGLRenderTarget(resolution, resolution, { depthTexture: depth, format: RedFormat })
  const override = new MeshDepthMaterial()
  scene.overrideMaterial = override
  renderer.setRenderTarget(target)
  renderer.render(scene, camera)
  renderer.setRenderTarget(null)
  scene.overrideMaterial = null
  override.dispose()
  return { target, depth, matrix: new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse) }
}

export function makeStage(canvas: HTMLCanvasElement, build: (kit: EnvironmentKit) => void,
  shadowCenter: readonly [number, number, number], tier = readQuality(window.location.search)) {
  const renderer = new WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: tier === 'high' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality[tier].pixelRatio))
  renderer.info.autoReset = false

  const scene = new Scene()
  scene.fog = new FogExp2(palette.skyHorizon, style.fog.actorDensity)
  const materials = new EnvironmentMaterials()
  // Legacy actor materials take the same sun direction and neutral ambient fill.
  scene.add(new AmbientLight(palette.rim, 1.62))
  const sun = new DirectionalLight(palette.sun, 2.3)
  sun.position.copy(materials.atmosphere.uSun.value)
  scene.add(sun)

  const levels = new Map<typeof build, { root: Group; sunlight: ReturnType<typeof bakeSun> }>()
  let root: Group | undefined
  function setLevel(level: typeof build, center: readonly [number, number, number], span: number = style.shadow.span, resolution: number = style.shadow.resolution) {
    root?.removeFromParent()
    let layout = levels.get(level)
    if (!layout) {
      const next = new Group()
      next.name = level.name
      const kit = new EnvironmentKit(next, materials)
      level(kit)
      kit.build()
      scene.add(next)
      const limit = tier === 'low' ? 1024 : tier === 'medium' ? 2048 : resolution
      layout = { root: next, sunlight: bakeSun(renderer, scene, materials, new Vector3(...center), span,
        Math.min(resolution, limit, renderer.capabilities.maxTextureSize)) }
      levels.set(level, layout)
    }
    root = layout.root
    scene.add(root)
    materials.setSunDepth(layout.sunlight.depth, layout.sunlight.matrix)
  }

  setLevel(build, shadowCenter)
  const atmosphere = addAtmosphere(scene, materials)
  const post = makePost(renderer, materials, tier)

  return {
    scene,
    renderer,
    materials,
    setLevel,
    resize: post.resize,
    render(camera: Camera, now: number) {
      atmosphere.update(camera)
      post.render(scene, camera, now)
    },
  }
}

import {
  AmbientLight, DepthTexture, DirectionalLight, FogExp2, Group, Matrix4, MeshDepthMaterial, OrthographicCamera, RedFormat,
  Scene, UnsignedIntType, Vector3, WebGLRenderer, WebGLRenderTarget, type Camera,
} from 'three'
import { addAtmosphere } from './atmosphere'
import { EnvironmentKit } from './kit'
import { EnvironmentMaterials, staticShadowLayer } from './materials'
import { palette, quality, readQuality, style } from './palette'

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
  scene.add(new AmbientLight(palette.rim, 0.92))
  const sun = new DirectionalLight(palette.sun, 1.65)
  sun.position.copy(materials.atmosphere.uSun.value)
  scene.add(sun)

  const root = new Group()
  const kit = new EnvironmentKit(root, materials)
  build(kit)
  kit.build()
  scene.add(root)
  const resolution = tier === 'low' ? 1024 : style.shadow.resolution
  const sunlight = bakeSun(renderer, scene, materials, new Vector3(...shadowCenter), style.shadow.span,
    Math.min(resolution, renderer.capabilities.maxTextureSize))
  materials.setSunDepth(sunlight.depth, sunlight.matrix)
  const atmosphere = addAtmosphere(scene, materials)

  return {
    scene,
    renderer,
    resize(width: number, height: number) { renderer.setSize(width, height, false) },
    render(camera: Camera, _now: number) {
      atmosphere.update(camera)
      renderer.info.reset()
      renderer.render(scene, camera)
    },
  }
}

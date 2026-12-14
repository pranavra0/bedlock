import {
  Color, DepthTexture, FogExp2, Group, Matrix4, MeshDepthMaterial, OrthographicCamera, RedFormat,
  MathUtils, Scene, UnsignedIntType, Vector3, WebGLRenderTarget, type Camera, type WebGLRenderer,
} from 'three'
import type { FieldFog } from '../../../packages/shared/match/field-events'
import { addAtmosphere } from './atmosphere'
import { EnvironmentKit } from './kit'
import { EnvironmentMaterials, staticShadowLayer } from './materials'
import { makeGameRenderer } from '../game-renderer'
import { palette, readQuality, style, type Quality } from './palette'
import { WaterView } from './water-view'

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

/** Static architecture goes in the kit. The returned step adds dressing that stays out of the baked shadow. */
export type StageBuild = (kit: EnvironmentKit, tier: Quality) => ((root: Group, materials: EnvironmentMaterials) => void) | undefined

export function makeStage(canvas: HTMLCanvasElement, build: StageBuild,
  shadowCenter: readonly [number, number, number], tier = readQuality(window.location.search), shadowSpan: number = style.shadow.span, shadowResolution?: number) {
  const game = makeGameRenderer(canvas, tier)
  const { renderer } = game

  const scene = new Scene()
  const fog = scene.fog = new FogExp2(palette.skyHorizon, style.fog.actorDensity)
  const search = new URLSearchParams(location.search)
  const classicFinish = import.meta.env.DEV && search.get('finish') === 'classic'
  const materials = new EnvironmentMaterials(import.meta.env.DEV && search.get('light') === 'soft', tier, !classicFinish)
  const root = new Group()
  const kit = new EnvironmentKit(root, materials)
  const finish = build(kit, tier)
  const { ink, shadowCaster } = kit.build()
  scene.add(root)
  // Larger arenas get proportionally more texels, so shadow edges stay as crisp as Sluice's.
  const resolution = shadowResolution ?? Math.round((tier === 'low' ? 1024 : style.shadow.resolution) * Math.max(1, shadowSpan / style.shadow.span))
  let sunlight = bakeSun(renderer, scene, materials, new Vector3(...shadowCenter), shadowSpan,
    Math.min(resolution, 4096, renderer.capabilities.maxTextureSize))
  materials.setSunDepth(sunlight.depth, sunlight.matrix)
  if (shadowCaster) {
    shadowCaster.removeFromParent()
    shadowCaster.geometry.dispose()
    shadowCaster.material.dispose()
  }
  const atmosphere = addAtmosphere(scene, materials)
  const sunColor = materials.lighting.uSunTint.value.clone()
  const shadowColor = materials.lighting.uGroundShade.value.clone()
  const meteorSun = sunColor.clone().setHex(0xff7343)
  const meteorShadow = shadowColor.clone().setHex(0x592538)
  const fills = [materials.lighting.uSkyFill.value, materials.lighting.uBounceFill.value]
  const fillColors = fills.map(fill => fill.clone())
  const meteorFills = [new Color(0xc87890), new Color(0xff9a78)]
  finish?.(root, materials)
  const eye = new Vector3()
  const updateMeadow = kit.updateMeadow
  const waterMeshes = kit.waterMeshes.filter(mesh => mesh.parent)
  const water = waterMeshes.length ? new WaterView(root, waterMeshes, materials) : undefined

  return {
    scene,
    renderer,
    materials,
    tier,
    water,
    refreshShadows() {
      sunlight.target.dispose()
      sunlight.depth.dispose()
      sunlight = bakeSun(renderer, scene, materials, new Vector3(...shadowCenter), shadowSpan,
        Math.min(resolution, 4096, renderer.capabilities.maxTextureSize))
      materials.setSunDepth(sunlight.depth, sunlight.matrix)
    },
    meteorTint(amount: number) {
      atmosphere.meteorTint(amount)
      materials.lighting.uSunTint.value.copy(sunColor).lerp(meteorSun, amount)
      materials.lighting.uGroundShade.value.copy(shadowColor).lerp(meteorShadow, amount)
      fills.forEach((fill, index) => fill.copy(fillColors[index]).lerp(meteorFills[index], amount))
    },
    fieldFog(weather: FieldFog | undefined, tick: number) {
      const { uFieldFogColor, uFieldFogStrength, uFieldFogDensity } = materials.atmosphere
      const edge = weather ? Math.min(tick - weather.start, weather.end - tick) : 0
      const strength = MathUtils.smoothstep(edge, 0, Math.max(1, weather?.fadeTicks ?? 1))
      uFieldFogStrength.value = strength
      uFieldFogDensity.value = weather?.density ?? 0
      fog.color.setHex(palette.skyHorizon).lerp(uFieldFogColor.value, strength)
      fog.density = MathUtils.lerp(style.fog.actorDensity, uFieldFogDensity.value, strength)
    },
    resize(width: number, height: number) {
      game.resize(width, height)
      ink?.resize(width, height)
      water?.resize(height * renderer.getPixelRatio())
    },
    render(camera: Camera, seconds: number) {
      updateMeadow?.(camera.getWorldPosition(eye))
      atmosphere.update(camera)
      materials.atmosphere.uTime.value = seconds
      water?.camera(camera)
      game.render(scene, camera)
    },
  }
}

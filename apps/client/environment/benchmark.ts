import RAPIER from '@dimforge/rapier3d-compat'
import { stageRays, stageShapeSweeps } from '../../../packages/shared/physics/stage-queries'
import type { MatchConnection } from '../connection'
import { BufferGeometry, Material, ShaderMaterial, Texture, type BufferAttribute, type InterleavedBufferAttribute,
  type Scene, type WebGLRenderer } from 'three'

const physicsMethods = [
  'step', 'castShape', 'castRay', 'castRayAndGetNormal', 'intersectionWithShape',
  'intersectionsWithShape', 'intersectionsWithRay', 'intersectionsWithPoint',
] as const
type Work = 'physicsQuery' | 'physicsTick' | 'prediction' | 'replay' | 'snapshot' | 'tick' | 'inputToSubmission'

type GpuTimer = {
  TIME_ELAPSED_EXT: number
  GPU_DISJOINT_EXT: number
}

interface Frame {
  interval: number
  cpu: number
  simulation: number
  presentation: number
  render: number
  draws: number
  triangles: number
  shaderSwitches: number
}

export class BrowserBenchmark {
  private active = false
  private readonly batches = new Map<string, { calls: number; triangles: number }>()
  private frames: Frame[] = []
  private work = this.emptyWork()
  private gpu: number[] = []
  private physicsInTick = 0
  private inputAt?: number
  private previousFrame?: number
  private frameInterval = 0
  private shaderSwitches = 0
  private queries: WebGLQuery[] = []
  private currentQuery: WebGLQuery | null = null
  private readonly gl: WebGL2RenderingContext
  private readonly timer: GpuTimer | null

  constructor(private readonly renderer: WebGLRenderer, private readonly scene: Scene, connection: typeof MatchConnection) {
    const gl = this.gl = renderer.getContext() as WebGL2RenderingContext
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    const submit = renderer.renderBufferDirect.bind(renderer)
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      const info = renderer.info.render
      const { calls, triangles } = info
      submit(camera, scene, geometry, material, object, group)
      if (!this.active || this.frames.length) return
      const key = object.name || object.parent?.name || material.name || material.type + '/' + geometry.type
      let batch = this.batches.get(key)
      if (!batch) this.batches.set(key, batch = { calls: 0, triangles: 0 })
      batch.calls += info.calls - calls
      batch.triangles += info.triangles - triangles
    }
    const useProgram = gl.useProgram
    gl.useProgram = (program) => {
      if (this.active) this.shaderSwitches++
      useProgram.call(gl, program)
    }
    const measure = (prototype: object, name: string, category: Work | ((args: unknown[]) => Work)) => {
      const methods = prototype as Record<string, (...args: unknown[]) => unknown>
      const original = methods[name]
      if (!original) return
      const benchmark = this
      methods[name] = function (...args) {
        if (!benchmark.active) return Reflect.apply(original, this, args)
        const start = performance.now()
        try {
          return Reflect.apply(original, this, args)
        } finally {
          benchmark.record(typeof category === 'string' ? category : category(args), start)
        }
      }
    }
    for (const name of physicsMethods) measure(RAPIER.World.prototype, name, 'physicsQuery')
    measure(stageShapeSweeps, 'cast', 'physicsQuery')
    measure(stageRays, 'cast', 'physicsQuery')
    measure(stageRays, 'castAndGetNormal', 'physicsQuery')
    measure(RAPIER.KinematicCharacterController.prototype, 'computeColliderMovement', 'physicsQuery')
    measure(RAPIER.Collider.prototype, 'intersectsShape', 'physicsQuery')
    measure(connection.prototype, 'receive', 'snapshot')
    measure(connection.prototype, 'predict', args => args[1] === false ? 'replay' : 'prediction')
    window.addEventListener('keydown', event => {
      if (this.active && !event.repeat) this.inputAt = event.timeStamp
    }, true)
  }

  private emptyWork(): Record<Work, number[]> {
    return { physicsQuery: [], physicsTick: [], prediction: [], replay: [], snapshot: [], tick: [], inputToSubmission: [] }
  }

  start() {
    this.batches.clear()
    this.active = true
    this.frames = []
    this.work = this.emptyWork()
    this.gpu = []
    this.inputAt = this.previousFrame = undefined
  }

  stop() {
    this.active = false
    this.pollGpu()
    for (const query of this.queries) this.gl.deleteQuery(query)
    this.queries.length = 0
    const samples = { frames: this.frames, work: this.work, gpu: this.gpu }
    this.frames = []
    this.work = this.emptyWork()
    this.gpu = []
    const gl = this.gl
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      ...samples,
      device: {
        renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string,
        vendor: gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR) as string,
        gpuTimer: Boolean(this.timer),
        parallelShaderCompile: Boolean(gl.getExtension('KHR_parallel_shader_compile')),
      },
      resources: {
        ...this.renderer.info.memory,
        firstFrameBatches: Object.fromEntries(this.batches),
        programs: this.renderer.info.programs?.length ?? 0,
        ...estimateSceneMemory(this.scene),
        framebufferBytesEstimate: gl.drawingBufferWidth * gl.drawingBufferHeight * 8 * Math.max(1, gl.getParameter(gl.SAMPLES)),
      },
    }
  }

  record(category: Work, start: number) {
    if (!this.active) return
    const duration = performance.now() - start
    if (category === 'physicsQuery') this.physicsInTick += duration
    this.work[category].push(duration)
  }

  beginTick() {
    this.physicsInTick = 0
    return performance.now()
  }

  endTick(start: number) {
    if (this.active) this.work.physicsTick.push(this.physicsInTick)
    this.record('tick', start)
  }

  beginFrame() {
    if (!this.active) return
    const now = performance.now()
    this.frameInterval = this.previousFrame === undefined ? 0 : now - this.previousFrame
    this.previousFrame = now
    this.shaderSwitches = 0
  }

  private pollGpu() {
    const { gl, timer } = this
    if (!timer || !this.queries.length) return
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
      for (const query of this.queries) gl.deleteQuery(query)
      this.queries.length = 0
      return
    }
    while (this.queries.length) {
      const query = this.queries[0]
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return
      this.gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
      gl.deleteQuery(query)
      this.queries.shift()
    }
  }

  beginRender() {
    if (!this.active || !this.timer) return
    this.pollGpu()
    if (this.queries.length >= 8) return
    this.currentQuery = this.gl.createQuery()
    if (this.currentQuery) this.gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.currentQuery)
  }

  endFrame(simulation: number, presentation: number, render: number) {
    if (!this.active) return
    if (this.currentQuery && this.timer) {
      this.gl.endQuery(this.timer.TIME_ELAPSED_EXT)
      this.queries.push(this.currentQuery)
      this.currentQuery = null
    }
    if (this.inputAt !== undefined) {
      this.record('inputToSubmission', this.inputAt)
      this.inputAt = undefined
    }
    this.frames.push({
      interval: this.frameInterval, cpu: simulation + presentation + render, simulation, presentation, render,
      draws: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles, shaderSwitches: this.shaderSwitches,
    })
  }
}

declare global {
  interface Window {
    bedlockBenchmark?: Pick<BrowserBenchmark, 'start' | 'stop'>
  }
}

function estimateSceneMemory(scene: Scene) {
  const attributes = new Set<BufferAttribute | InterleavedBufferAttribute['data']>()
  const materials = new Set<Material>()
  const textures = new Set<Texture>()
  const add = (attribute: BufferAttribute | InterleavedBufferAttribute) => {
    attributes.add('data' in attribute ? attribute.data : attribute)
  }
  scene.traverse(object => {
    if (!('geometry' in object) || !(object.geometry instanceof BufferGeometry)) return
    const { attributes: vertex, index, morphAttributes } = object.geometry
    for (const attribute of Object.values(vertex)) {
      if (attribute && typeof attribute === 'object' && 'array' in attribute) {
        add(attribute as BufferAttribute | InterleavedBufferAttribute)
      }
    }
    for (const morph of Object.values(morphAttributes)) for (const attribute of morph ?? []) add(attribute)
    if (index) add(index)
    if ('instanceMatrix' in object) add(object.instanceMatrix as BufferAttribute)
    if ('instanceColor' in object && object.instanceColor) add(object.instanceColor as BufferAttribute)
    if ('material' in object) {
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) if (material instanceof Material) materials.add(material)
    }
  })
  for (const material of materials) {
    const values = Object.values(material)
    if (material instanceof ShaderMaterial) {
      for (const uniform of Object.values(material.uniforms)) values.push(uniform.value)
    }
    for (const value of values) if (value instanceof Texture) textures.add(value)
  }
  let geometryBytesEstimate = 0
  for (const attribute of attributes) geometryBytesEstimate += attribute.array.byteLength
  let textureBytesEstimate = 0
  for (const texture of textures) {
    const source = texture.image as { width?: number; height?: number; data?: ArrayBufferView } | undefined
    const bytes = source?.data?.byteLength ?? (source?.width ?? 0) * (source?.height ?? 0) * 4
    textureBytesEstimate += Math.ceil(bytes * (texture.generateMipmaps ? 4 / 3 : 1))
  }
  return { geometryBytesEstimate, textureBytesEstimate }
}

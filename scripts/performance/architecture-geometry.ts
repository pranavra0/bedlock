import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Group, InterleavedBufferAttribute, Mesh } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EnvironmentKit } from '../../apps/client/environment/kit'
import { EnvironmentMaterials } from '../../apps/client/environment/materials'
import { buildSluice } from '../../apps/client/environment/sluice'
import { distribution } from './statistics'

const revision = process.argv[2] ?? '4a04811'
const source = revision === '--stdin' ? readFileSync(0, 'utf8')
  : execFileSync('git', ['show', revision + ':apps/client/environment/kit.ts'], { encoding: 'utf8' })
const directory = await mkdtemp(fileURLToPath(new URL('.architecture-reference-', import.meta.url)))

// The fixture bakes mesh attributes and never samples image data.
Object.assign(globalThis, { self: globalThis, createImageBitmap: async () => ({ width: 1, height: 1, close() {} }) })
const bytes = await readFile(new URL('../../public/environment/sluice-lock.glb', import.meta.url))
const { scene: gate } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')
const materials = new EnvironmentMaterials(false, 'medium', true)

function build(Kit: typeof EnvironmentKit) {
  const root = new Group()
  const start = performance.now()
  const kit = new Kit(root, materials)
  buildSluice(kit, gate, 'medium')
  const assembled = performance.now()
  kit.build({ bakeShadow: false, drawInk: false })
  return {
    time: performance.now() - start, assembly: performance.now() - assembled,
    meshes: root.children.filter((object): object is Mesh => object instanceof Mesh && object.name.startsWith('Sluice')),
  }
}

try {
  const referenceFile = join(directory, 'kit.ts')
  await writeFile(referenceFile, source.replaceAll("from './", "from '../../../apps/client/environment/"))
  const { EnvironmentKit: Reference } = await import(pathToFileURL(referenceFile).href) as typeof import('../../apps/client/environment/kit')
  const old = build(Reference).meshes
  const current = build(EnvironmentKit).meshes
  assert.equal(old.length, current.length)
  for (const [index, { geometry }] of old.entries()) {
    const candidate = current[index].geometry
    const indices = candidate.index!.array
    let originalBytes = 0
    for (const name of Object.keys(geometry.attributes)) {
      const before = geometry.getAttribute(name)
      const after = candidate.getAttribute(name)
      assert.ok(after instanceof InterleavedBufferAttribute)
      assert.equal(before.count, indices.length)
      const words = new Uint32Array(after.data.array.buffer)
      const expanded = new Uint32Array(before.array.length)
      for (const [corner, vertex] of indices.entries()) {
        for (let component = 0; component < before.itemSize; component++) {
          expanded[corner * before.itemSize + component] = words[vertex * after.data.stride + after.offset + component]
        }
      }
      assert.deepEqual(new Uint8Array(expanded.buffer),
        new Uint8Array(before.array.buffer, before.array.byteOffset, before.array.byteLength))
      originalBytes += before.array.byteLength
    }
    const packed = candidate.getAttribute('position') as InterleavedBufferAttribute
    console.log(JSON.stringify({ name: old[index].name, originalVertices: geometry.getAttribute('position').count,
      newVertices: packed.count, originalBytes, newBytes: packed.data.array.byteLength + indices.byteLength }))
  }
  const samples = { reference: [] as number[], indexed: [] as number[] }
  const assembly = { reference: [] as number[], indexed: [] as number[] }
  const variants = { reference: Reference, indexed: EnvironmentKit }
  for (let trial = -6; trial < 30; trial++) {
    for (const mode of trial % 2 ? ['indexed', 'reference'] as const : ['reference', 'indexed'] as const) {
      const { meshes, time, assembly: finalization } = build(variants[mode])
      if (trial >= 0) {
        samples[mode].push(time)
        assembly[mode].push(finalization)
      }
      for (const mesh of meshes) mesh.geometry.dispose()
    }
  }
  console.log(JSON.stringify({ reference: distribution(samples.reference), indexed: distribution(samples.indexed),
    referenceFinalization: distribution(assembly.reference), indexedFinalization: distribution(assembly.indexed) }))
} finally {
  await rm(directory, { recursive: true, force: true })
}

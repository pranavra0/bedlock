import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group, Object3D } from 'three'
import { PilotBody } from '../../apps/client/character/pilot-body'
import { distribution } from './statistics'

interface Node {
  children?: number[]
  translation?: [number, number, number]
  rotation?: [number, number, number, number]
  scale?: [number, number, number]
}
const asset = readFileSync(new URL('../../public/models/pilot.glb', import.meta.url))
const { nodes, scenes } = JSON.parse(asset.toString('utf8', 20, 20 + asset.readUInt32LE(12))) as {
  nodes: Node[]; scenes: { nodes: number[] }[]
}

function makeNode(index: number): Object3D {
  const data = nodes[index]
  const node = new Object3D()
  if (data.translation) node.position.set(...data.translation)
  if (data.rotation) node.quaternion.set(...data.rotation)
  if (data.scale) node.scale.set(...data.scale)
  for (const child of data.children ?? []) node.add(makeNode(child))
  return node
}

function makeScene(reuse: boolean) {
  const scene = new Group()
  const pilots = Array.from({ length: 8 }, () => {
    const body = reuse ? new PilotBody() : new Group()
    for (const root of scenes[0].nodes) body.add(makeNode(root))
    scene.add(body)
    return body
  })
  return { scene, pilots }
}

function pose({ scene, pilots }: ReturnType<typeof makeScene>, frame: number) {
  for (let index = 0; index < pilots.length; index++) {
    const pilot = pilots[index]
    pilot.position.set(index * 3, 1, Math.sin(frame * 0.01 + index))
    pilot.rotation.y = frame * 0.05
    if (pilot instanceof PilotBody) pilot.updatePose()
    else pilot.updateMatrixWorld(true)
  }
  scene.updateMatrixWorld()
}

function matrices(scene: Group) {
  const state: number[][] = []
  scene.traverse(node => state.push([...node.matrixWorld.elements]))
  return state
}

const existing = makeScene(false)
const cached = makeScene(true)
for (let frame = 0; frame < 120; frame++) {
  pose(existing, frame)
  pose(cached, frame)
  assert.deepEqual(matrices(cached.scene), matrices(existing.scene))
}
for (const x of [1, 0]) {
  existing.scene.position.x = cached.scene.position.x = x
  existing.scene.updateMatrixWorld()
  cached.scene.updateMatrixWorld()
  assert.deepEqual(matrices(cached.scene), matrices(existing.scene))
}

const samples = { existing: [] as number[], cached: [] as number[] }
const variants = { existing, cached }
for (let trial = 0; trial < 12; trial++) {
  for (const mode of trial % 2 ? ['cached', 'existing'] as const : ['existing', 'cached'] as const) {
    const start = performance.now()
    for (let frame = 0; frame < 1800; frame++) pose(variants[mode], frame)
    samples[mode].push(performance.now() - start)
  }
}
console.log(JSON.stringify({ existing: distribution(samples.existing), cached: distribution(samples.cached), samples }, null, 2))

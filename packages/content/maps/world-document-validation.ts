import { isMapId } from './arena.ts'
import type { Vec3 } from '../../shared/movement/math'
import type { SolidData, Transform, VisualStyle, WorldDocument } from './world-document'

const visualStyles: readonly VisualStyle[] = ['ground', 'cover', 'plain', 'standard', 'water', 'tower', 'crown', 'cat', 'bolt']

/** Validate at file boundaries; unsupported versions and invalid physics data fail explicitly. */
export function parseDocument(value: unknown): WorldDocument {
  const doc = value as WorldDocument
  if (!doc || doc.version !== 1 || !isMapId(doc.mapId) || !Array.isArray(doc.objects) || !doc.landscape) throw new Error('Expected a version 1 Bedlock world document')
  const ids = new Set<string>(), collisionIds = new Set<string>()
  const finite = (v: Vec3) => v && ['x','y','z'].every(a => Number.isFinite(v[a as keyof Vec3]))
  const transform = (t: Transform) => t && finite(t.position) && finite(t.rotation) && finite(t.scale) && Object.values(t.scale).every(v => v > 0)
  const rotated = (t: Transform) => Object.values(t.rotation).some(v => v !== 0)
  const positive = (v:number) => Number.isFinite(v) && v > 0
  const solid = (s: SolidData) => {
    if (!s || !['floor','bank','steel','deck','ramp','ledge','wall','facade','oxide','terrain','cliff'].includes(s.tone)) throw new Error('Invalid geometry material')
    if ('heights' in s) {
      if (!Number.isInteger(s.rows) || !Number.isInteger(s.cols) || s.rows < 1 || s.cols < 1 || !Array.isArray(s.heights) || s.heights.length !== (s.rows+1)*(s.cols+1) || !s.heights.every(Number.isFinite) || !finite(s.center) || !(positive(s.size.x) && positive(s.size.z))) throw new Error('Invalid terrain grid')
    } else if ('path' in s) {
      if (!Array.isArray(s.path) || s.path.length < 2 || !s.path.every(finite) || !positive(s.width) || !positive(s.thickness) || !['road','halfpipe','quarterpipe'].includes(s.profile)
        || (s.curl !== undefined && (!Number.isFinite(s.curl) || s.curl < 0))
        || (s.bank && (s.bank.length !== s.path.length || !s.bank.every(Number.isFinite)))) throw new Error('Invalid surface path')
    } else if ('vertices' in s) {
      if (!Array.isArray(s.vertices) || s.vertices.length < 4 || !s.vertices.every(finite) || !Array.isArray(s.faces) || s.faces.length < 3 || s.faces.length % 3 || !s.faces.every(i => Number.isInteger(i) && i >= 0 && i < s.vertices.length)) throw new Error('Invalid mesh')
      if (s.drape && (!Array.isArray(s.drape) || s.drape.length !== s.vertices.length || !s.drape.every(i => Number.isInteger(i) && i >= -1))) throw new Error('Invalid draped mesh')
    } else {
      if (!finite(s.center) || !finite(s.size) || !Object.values(s.size).every(positive)) throw new Error('Invalid box')
      if (s.rotation && (!finite(s.rotation) || !Number.isFinite(s.rotation.w) || Math.abs(Math.hypot(s.rotation.x,s.rotation.y,s.rotation.z,s.rotation.w)-1) > .001)) throw new Error('Invalid box rotation')
      if ('edgeRise' in s && !Number.isFinite(s.edgeRise)) throw new Error('Invalid road rise')
    }
  }
  solid(doc.landscape.surface)
  if (!('heights' in doc.landscape.surface)) throw new Error('Invalid landscape surface')
  if (!Array.isArray(doc.landscape.rimBand) || !doc.landscape.rimBand.every(row=>Array.isArray(row) && row.length >= 2 && row.every(finite))) throw new Error('Invalid landscape presentation')
  if(!Array.isArray(doc.landscape.outline) || doc.landscape.outline.length < 3 || !doc.landscape.outline.every(p=>Number.isFinite(p.x) && Number.isFinite(p.z))) throw new Error('Invalid landscape outline')
  for (const o of doc.objects) {
    if (typeof o.id !== 'string' || !o.id || ids.has(o.id) || typeof o.name !== 'string' || typeof o.region !== 'string' || !finite(o.pivot) || !transform(o.transform) || !Array.isArray(o.collisions)) throw new Error(`Invalid or duplicate object: ${o.id}`)
    ids.add(o.id)
    if (o.visual && 'solid' in o.visual) {
      solid(o.visual.solid)
      if (!visualStyles.includes(o.visual.style)) throw new Error(`Invalid visual style: ${o.id}`)
      if (o.visual.style === 'water' && !('vertices' in o.visual.solid)) throw new Error(`Water must be a mesh: ${o.id}`)
      if ('heights' in o.visual.solid && rotated(o.transform)) throw new Error('Terrain cannot be rotated')
    } else if (o.visual && 'model' in o.visual) {
      const m=o.visual.model
      if(typeof m.model !== 'string' || !finite(m.at) || !Number.isFinite(m.yaw) || !m.size || !Object.values(m.size).every(positive)) throw new Error(`Invalid model: ${o.id}`)
    }
    for (const c of o.collisions) {
      if (!c.id || collisionIds.has(c.id) || !transform(c.transform) || (c.order !== undefined && (!Number.isInteger(c.order) || c.order < 0))) throw new Error(`Invalid collision: ${o.id}`)
      collisionIds.add(c.id); solid(c.solid)
      if(c.followsVisual && (!o.visual || !('solid' in o.visual))) throw new Error(`Collision has no visual geometry: ${o.id}`)
      if ('heights' in c.solid && (rotated(c.transform) || rotated(o.transform))) throw new Error('Terrain collision cannot be rotated')
    }
    if (o.rail && (!['express','urban','sky','stunt','subway'].includes(o.rail.kind) || !Array.isArray(o.rail.path) || o.rail.path.length < 2 || !o.rail.path.every(finite))) throw new Error(`Invalid rail: ${o.id}`)
    if (o.gadget) {
      const g=o.gadget
      if(!['boost','launch','ring','cannon','stream'].includes(g.kind) || !positive(g.radius)) throw new Error(`Invalid traversal gadget: ${o.id}`)
      if(g.kind === 'stream') {
        if(!finite(g.from) || !finite(g.to) || !positive(g.speed) || !positive(g.grip)) throw new Error(`Invalid air stream: ${o.id}`)
      } else {
        if(!finite(g.position)) throw new Error(`Invalid traversal position: ${o.id}`)
        if(g.kind === 'cannon' && (!finite(g.target) || !positive(g.flight))) throw new Error(`Invalid cannon: ${o.id}`)
        if(g.kind === 'launch' && !finite(g.velocity)) throw new Error(`Invalid launch: ${o.id}`)
        if((g.kind === 'boost' || g.kind === 'ring') && (!positive(g.speed) || !Number.isFinite(g.kick) || !finite(g.kind === 'boost' ? g.direction : g.axis))) throw new Error(`Invalid boost: ${o.id}`)
      }
    }
  }
  return doc
}

import { createHash } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { parseDocument } from '../../packages/content/maps/world-document-validation.ts'

const mapFiles: Record<string,string> = { paradiso:'packages/content/maps/edits/paradiso.json' }
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
/** Local Vite only. Production servers have no map-writing endpoint. */
export function editorStorage(): Plugin {
  let writing = false
  return {
    name:'bedlock-world-editor-storage',
    configureServer(server) {
      server.middlewares.use('/__world-editor/', async (req, res) => {
        res.setHeader('Content-Type','application/json')
        res.setHeader('Cache-Control','no-store')
        const mapId=(req.url ?? '').split('?')[0].replace(/^\//,'')
        const file=Object.hasOwn(mapFiles,mapId) ? mapFiles[mapId] : undefined
        if(!file){res.statusCode=404;res.end('{}');return}
        const path = resolve(server.config.root,file)
        try {
          if (req.method === 'GET') {
            const text = await readFile(path,'utf8')
            res.end(JSON.stringify({ revision:hash(text), document:JSON.parse(text) })); return
          }
          if (req.method !== 'PUT') { res.statusCode = 405; res.end('{}'); return }
          const origin = req.headers.origin
          if (!origin || new URL(origin).host !== req.headers.host || req.headers['x-bedlock-editor'] !== '1') {
            res.statusCode = 403; res.end(JSON.stringify({ error:'Use the local editor to save' })); return
          }
          if (writing) { res.statusCode = 409; res.end(JSON.stringify({ error:'Another save is in progress' })); return }
          writing = true
          try {
            let body = ''
            for await (const chunk of req) {
              body += chunk.toString()
              if (body.length > 32 * 1024 * 1024) throw new Error('Map exceeds 32 MB')
            }
            const incoming = JSON.parse(body) as { revision:string; document:unknown }
            const document = parseDocument(incoming.document)
            if(document.mapId!==mapId)throw new Error(`Expected a ${mapId} document`)
            const current = await readFile(path,'utf8')
            if (incoming.revision !== hash(current)) {
              res.statusCode = 409; res.end(JSON.stringify({ error:'The map changed on disk. Export your edits, then reload before saving.' })); return
            }
            const text = serializeDocument(document)
            await writeFile(path + '.tmp',text,'utf8')
            await rename(path + '.tmp',path)
            res.end(JSON.stringify({ revision:hash(text) }))
          } finally { writing = false }
        } catch (error) {
          res.statusCode = 400; res.end(JSON.stringify({ error:error instanceof Error ? error.message : 'Unable to save map' }))
        }
      })
    },
    // Saving must not replace a running editor with an HMR reload.
    handleHotUpdate(context) {
      if (context.file.endsWith('/maps/edits/paradiso.json')) return []
      return undefined
    },
  }
}
export function serializeDocument(document: unknown) {
  // Keep short numeric arrays inline and wrap large grids so terrain edits produce useful diffs.
  return JSON.stringify(document,null,2).replace(/\[\s+(-?\d[\d.eE+\-]*(?:,\s+-?\d[\d.eE+\-]*)*)\s+\]/g,
    (_match, numbers: string) => {
      const values = numbers.split(/,\s*/)
      if (values.length <= 24) return '[' + values.join(', ') + ']'
      const lines: string[] = []
      for (let i = 0; i < values.length; i += 24) lines.push('      ' + values.slice(i, i + 24).join(', '))
      return '[\n' + lines.join(',\n') + '\n    ]'
    }).replace(/\{\s+"x": ([^,]+),\s+"y": ([^,]+),\s+"z": ([^,}]+)\s+\}/g,
      '{ "x": $1, "y": $2, "z": $3 }') + '\n'
}

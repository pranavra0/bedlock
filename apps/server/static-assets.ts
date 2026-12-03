import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants } from 'node:zlib'
import express, { type RequestHandler, type Response } from 'express'

const encodedAsset = /\.(?:js|css|wasm|glb)$/i
const compress = promisify(brotliCompress)

export async function compressStaticAssets(directory: string): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true })
  await Promise.all(entries.map(async entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return compressStaticAssets(path)
    if (!encodedAsset.test(entry.name)) return

    const original = await readFile(path)
    if (original.length >= 1024) {
      const compressed = await compress(original, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
      if (compressed.length < original.length * 0.95) {
        await writeFile(path + '.br', compressed)
        return
      }
    }
    await rm(path + '.br', { force: true })
  }))
}

export function staticAssets(directory: string, options: Parameters<typeof express.static>[1]): RequestHandler {
  const original = express.static(directory, options)
  const compressed = express.static(directory, {
    ...options,
    setHeaders(response: Response, path) {
      const extension = extname(path.slice(0, -3))
      response.type(extension)
      response.setHeader('Content-Encoding', 'br')
    },
  })

  return (request, response, next) => {
    const url = request.url
    const query = url.indexOf('?')
    const path = query < 0 ? url : url.slice(0, query)
    if (!encodedAsset.test(path)) return original(request, response, next)
    response.vary('Accept-Encoding')

    // Byte ranges are served from the original representation.
    if (request.headers.range || request.acceptsEncodings('br', 'identity') !== 'br') {
      return original(request, response, next)
    }
    request.url = path + '.br' + (query < 0 ? '' : url.slice(query))
    compressed(request, response, error => {
      request.url = url
      if (error) return next(error)
      original(request, response, next)
    })
  }
}

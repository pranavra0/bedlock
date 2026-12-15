import { SpyRoom } from './spies'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { staticAssets } from './static-assets'
import { Server } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import RAPIER from '@dimforge/rapier3d-compat'
import { FFA_ROOM } from '../../packages/shared/match/ffa'
import { PilotRoom } from './room'

await RAPIER.init()

const port = Number(process.env.PORT ?? 2567)
const host = process.env.HOST ?? '0.0.0.0'
const serveClient = process.env.SERVE_CLIENT === '1'
const dist = resolve('dist')
if (serveClient && !existsSync(resolve(dist, 'index.html'))) {
  throw new Error('Run npm run build before starting with SERVE_CLIENT=1.')
}
const server = new Server({
  transport: new WebSocketTransport({ maxPayload: 4096 }), greet: false,
  express: serveClient ? app => {
    app.use('/assets', staticAssets(resolve(dist, 'assets'), { immutable: true, maxAge: '1y' }))
    app.use(staticAssets(dist, { maxAge: 0 }))
  } : undefined,
})
server.define('spies', SpyRoom)
server.define(FFA_ROOM, PilotRoom).filterBy(['map'])
await server.listen(port, host)
console.log(`Bedlock ${serveClient ? 'game and web' : 'game'} server listening on ${host}:${port}`)

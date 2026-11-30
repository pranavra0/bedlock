import { Server } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import RAPIER from '@dimforge/rapier3d-compat'
import { SCRIM_ROOM } from '../../packages/shared/scrim/protocol'
import { ScrimRoom } from './room'

await RAPIER.init()

const port = Number(process.env.PORT ?? 2567)
const host = process.env.HOST ?? '0.0.0.0'
const server = new Server({ transport: new WebSocketTransport({ maxPayload: 4096 }), greet: false })
server.define(SCRIM_ROOM, ScrimRoom)
await server.listen(port, host)
console.log(`Bedlock scrim server listening on ${host}:${port}`)

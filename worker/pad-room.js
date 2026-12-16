import { DurableObject } from 'cloudflare:workers'

// One room per pairing code. The computer ("host") and any number of phones
// ("pad") connect over WebSocket and the room forwards every message to the other
// side. It keeps nothing: when both leave, the room is gone.
const MAX_MESSAGE = 600

export class PadRoom extends DurableObject {
  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    const role = new URL(request.url).searchParams.get('role') === 'host' ? 'host' : 'pad'
    if (role === 'host') for (const old of this.ctx.getWebSockets('host')) old.close(1000, 'replaced')
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server, [role])
    this.#presence()
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > MAX_MESSAGE) return
    const [role] = this.ctx.getTags(ws)
    for (const peer of this.ctx.getWebSockets(role === 'host' ? 'pad' : 'host')) {
      try { peer.send(message) } catch {}
    }
  }

  webSocketClose(ws) { this.#presence(ws) }
  webSocketError(ws) { this.#presence(ws) }

  #presence(leaving) {
    const alive = tag => this.ctx.getWebSockets(tag).filter(ws => ws !== leaving && ws.readyState === 1)
    const message = JSON.stringify({ t: 'presence', host: alive('host').length > 0, pads: alive('pad').length })
    for (const ws of [...alive('host'), ...alive('pad')]) {
      try { ws.send(message) } catch {}
    }
  }
}

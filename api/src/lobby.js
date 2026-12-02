import { DurableObject } from 'cloudflare:workers';
import { isCompatible } from './match.js';

// Wire protocol, mirrored in src/live.js
const FRAME_MATCH = 'match';
const FRAME_MESSAGE = 'msg';
const FRAME_LEFT = 'left';
const KEEPALIVE_PING = 'ping';
const KEEPALIVE_PONG = 'pong';
const SEEKER_PARAM = 'seeker';
const MAX_FRAME_BYTES = 64 * 1024;
const MAX_TYPE_LENGTH = 32;
// Token bucket per socket. The burst covers two full voice notes (96 chunks each, src/chat/protocol.js)
// on top of an ICE candidate flood; the refill covers fast typing.
const RATE_BURST = 240;
const RATE_REFILL_PER_SECOND = 20;
const MS_PER_SECOND = 1000;
const CLOSE_NORMAL = 1000;
const CLOSE_POLICY = 1008;
const CLOSE_TOO_BIG = 1009;
const REASON_PEER_LEFT = 'peer left';
const REASON_BAD_FRAME = 'bad frame';
const REASON_RATE = 'rate limit';
const STATUS_UPGRADE_REQUIRED = 426;
const STATUS_SWITCHING_PROTOCOLS = 101;

/**
 * @typedef {import('./match.js').Seeker & {id: string, peer: string|null}} Client
 * Socket attachment. `peer` is the partner's socket tag, null while waiting. It survives hibernation.
 */

/**
 * One lobby holds every live socket, so pairing is serialized and a socket can never be matched twice.
 * Sockets use the Hibernation API: the lobby sleeps between frames and rebuilds its queue on wake.
 */
export class Lobby extends DurableObject {
  /** @param {DurableObjectState} ctx @param {unknown} env */
  constructor(ctx, env) {
    super(ctx, env);
    /** Waiting sockets by id, oldest first. @type {Map<string, WebSocket>} */
    this.waiting = new Map();
    /** Rate limit buckets; lost on hibernation, which only resets an idle socket's allowance. @type {WeakMap<WebSocket, {tokens: number, at: number}>} */
    this.buckets = new WeakMap();
    for (const socket of ctx.getWebSockets()) {
      const client = /** @type {Client} */ (socket.deserializeAttachment());
      if (!client.peer) this.waiting.set(client.id, socket);
    }
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(KEEPALIVE_PING, KEEPALIVE_PONG));
  }

  /** Accepts a socket the Worker has already validated; the seeker arrives as JSON in the query. @param {Request} request */
  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: STATUS_UPGRADE_REQUIRED });
    const seeker = JSON.parse(new URL(request.url).searchParams.get(SEEKER_PARAM) ?? '{}');
    /** @type {Client} */
    const client = { ...seeker, id: crypto.randomUUID(), peer: null };
    const { 0: clientSocket, 1: serverSocket } = new WebSocketPair();
    this.ctx.acceptWebSocket(serverSocket, [client.id]);
    this.join(serverSocket, client);
    return new Response(null, { status: STATUS_SWITCHING_PROTOCOLS, webSocket: clientSocket });
  }

  /** Pairs the newcomer with the longest-waiting compatible socket, or queues it. @param {WebSocket} socket @param {Client} client */
  join(socket, client) {
    for (const [waitingId, waitingSocket] of this.waiting) {
      const waiter = /** @type {Client} */ (waitingSocket.deserializeAttachment());
      if (!isCompatible(client, waiter)) continue;
      this.waiting.delete(waitingId);
      client.peer = waiter.id;
      waiter.peer = client.id;
      socket.serializeAttachment(client);
      waitingSocket.serializeAttachment(waiter);
      // The newcomer starts WebRTC negotiation; the waiter answers
      this.sendMatch(socket, waiter, true);
      this.sendMatch(waitingSocket, client, false);
      return;
    }
    socket.serializeAttachment(client);
    this.waiting.set(client.id, socket);
  }

  /** @param {WebSocket} socket @param {Client} person @param {boolean} initiator */
  sendMatch(socket, person, initiator) {
    this.safeSend(socket, JSON.stringify({ t: FRAME_MATCH, person: { name: person.name, city: person.city }, initiator }));
  }

  /** A socket that died between events must not break the handler that found it. @param {WebSocket} socket @param {string} frame */
  safeSend(socket, frame) {
    try {
      socket.send(frame);
    } catch {
      // Its close event runs the normal leave path
    }
  }

  /** @param {WebSocket} socket @param {number} code @param {string} reason */
  safeClose(socket, code, reason) {
    try {
      socket.close(code, reason);
    } catch {
      // Already closed
    }
  }

  /** @param {WebSocket} socket */
  takeToken(socket) {
    const now = Date.now();
    const bucket = this.buckets.get(socket) ?? { tokens: RATE_BURST, at: now };
    bucket.tokens = Math.min(RATE_BURST, bucket.tokens + ((now - bucket.at) / MS_PER_SECOND) * RATE_REFILL_PER_SECOND);
    bucket.at = now;
    this.buckets.set(socket, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  /** Relays one validated frame to the partner. Frames sent before a match are dropped. @param {WebSocket} socket @param {string|ArrayBuffer} raw */
  webSocketMessage(socket, raw) {
    if (typeof raw !== 'string') return this.leave(socket, CLOSE_POLICY, REASON_BAD_FRAME);
    if (raw.length > MAX_FRAME_BYTES) return this.leave(socket, CLOSE_TOO_BIG, REASON_BAD_FRAME);
    if (!this.takeToken(socket)) return this.leave(socket, CLOSE_POLICY, REASON_RATE);
    let frame;
    try {
      frame = JSON.parse(raw);
    } catch {
      return this.leave(socket, CLOSE_POLICY, REASON_BAD_FRAME);
    }
    const isMessage = frame?.t === FRAME_MESSAGE && typeof frame.type === 'string' && frame.type.length > 0 && frame.type.length <= MAX_TYPE_LENGTH;
    if (!isMessage) return this.leave(socket, CLOSE_POLICY, REASON_BAD_FRAME);
    const client = /** @type {Client} */ (socket.deserializeAttachment());
    if (!client.peer) return;
    const peerSocket = this.ctx.getWebSockets(client.peer)[0];
    if (!peerSocket) return;
    // Rebuilt rather than forwarded so the peer only ever receives the three known fields
    this.safeSend(peerSocket, JSON.stringify({ t: FRAME_MESSAGE, type: frame.type, payload: frame.payload ?? null }));
  }

  /** @param {WebSocket} socket */
  webSocketClose(socket) {
    this.leave(socket, CLOSE_NORMAL, '');
  }

  /** @param {WebSocket} socket */
  webSocketError(socket) {
    this.leave(socket, CLOSE_NORMAL, '');
  }

  /**
   * Removes a socket from the queue or ends its pairing. The partner is told and closed too:
   * one socket is one pairing, so finding someone new always means a fresh connection.
   * @param {WebSocket} socket @param {number} code @param {string} reason
   */
  leave(socket, code, reason) {
    const client = /** @type {Client|null} */ (socket.deserializeAttachment());
    // Cleared before closing so the partner's own close event cannot notify this socket back
    if (client?.peer) socket.serializeAttachment({ ...client, peer: null });
    this.safeClose(socket, code, reason);
    if (!client) return;
    this.waiting.delete(client.id);
    if (!client.peer) return;
    const peerSocket = this.ctx.getWebSockets(client.peer)[0];
    if (!peerSocket) return;
    const peer = /** @type {Client} */ (peerSocket.deserializeAttachment());
    if (peer.peer !== client.id) return;
    peerSocket.serializeAttachment({ ...peer, peer: null });
    this.safeSend(peerSocket, JSON.stringify({ t: FRAME_LEFT }));
    this.safeClose(peerSocket, CLOSE_NORMAL, REASON_PEER_LEFT);
  }
}

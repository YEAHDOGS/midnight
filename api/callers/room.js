import { DurableObject } from 'cloudflare:workers';
import { CallersCore } from './core.js';

const KEEPALIVE_PING = 'ping';
const KEEPALIVE_PONG = 'pong';
const CITY_PARAM = 'city';
const MAX_FRAME_BYTES = 64 * 1024;
// Token bucket per socket: bursts cover ICE candidate floods, the refill covers fast typing
const RATE_BURST = 60;
const RATE_REFILL_PER_SECOND = 10;
const MS_PER_SECOND = 1000;
const CLOSE_POLICY = 1008;
const CLOSE_TOO_BIG = 1009;
const REASON_BAD_FRAME = 'bad frame';
const REASON_RATE = 'rate limit';
const STATUS_UPGRADE_REQUIRED = 426;
const STATUS_SWITCHING_PROTOCOLS = 101;
// An alarm already due within this margin of the wanted time is left alone, to save storage writes
const ALARM_SLACK_MS = 1000;

/**
 * The one room every Live Callers socket connects to, so invitations and pairing are serialized and a
 * caller can never be in two calls. Rules live in CallersCore; this class only adapts hibernating
 * WebSockets to it. All state is in socket attachments, so the room sleeps between frames; an alarm
 * wakes it to lapse invitations and remove callers whose connection silently died.
 */
export class CallersRoom extends DurableObject {
  /** @param {DurableObjectState} ctx @param {unknown} env */
  constructor(ctx, env) {
    super(ctx, env);
    /** Rate limit buckets; lost on hibernation, which only resets an idle socket's allowance. @type {WeakMap<WebSocket, {tokens: number, at: number}>} */
    this.buckets = new WeakMap();
    this.core = new CallersCore({
      send: (id, frame) => {
        try {
          this.socketOf(id)?.send(frame);
        } catch {
          // Its close event runs the normal drop path
        }
      },
      close: (id, code, reason) => {
        try {
          this.socketOf(id)?.close(code, reason);
        } catch {
          // Already closed
        }
      },
      save: (client) => {
        try {
          this.socketOf(client.id)?.serializeAttachment(client);
        } catch {
          // The socket is gone and so is the need to remember it
        }
      },
      lastPing: (id) => {
        const socket = this.socketOf(id);
        return (socket && ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime()) || 0;
      },
    });
    for (const socket of ctx.getWebSockets()) {
      const client = socket.deserializeAttachment();
      if (client) this.core.restore(client);
    }
    // Answered at the edge without waking the room; the answer time is what marks a caller as present
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(KEEPALIVE_PING, KEEPALIVE_PONG));
  }

  /** @param {string} id @returns {WebSocket|undefined} */
  socketOf(id) {
    return this.ctx.getWebSockets(id)[0];
  }

  /** Accepts a socket the Worker has already validated; the approximate city arrives in the query. @param {Request} request */
  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: STATUS_UPGRADE_REQUIRED });
    const id = crypto.randomUUID();
    const { 0: clientSocket, 1: serverSocket } = new WebSocketPair();
    this.ctx.acceptWebSocket(serverSocket, [id]);
    this.core.join(id, new URL(request.url).searchParams.get(CITY_PARAM) ?? '');
    return new Response(null, { status: STATUS_SWITCHING_PROTOCOLS, webSocket: clientSocket });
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

  /** Drops a misbehaving socket and everything that depended on it. @param {WebSocket} socket @param {number} code @param {string} reason */
  async evict(socket, code, reason) {
    const id = socket.deserializeAttachment()?.id;
    try {
      socket.close(code, reason);
    } catch {
      // Already closed
    }
    if (id) this.core.drop(id);
    await this.scheduleSweep();
  }

  /** @param {WebSocket} socket @param {string|ArrayBuffer} raw */
  async webSocketMessage(socket, raw) {
    if (typeof raw !== 'string') return this.evict(socket, CLOSE_POLICY, REASON_BAD_FRAME);
    if (raw.length > MAX_FRAME_BYTES) return this.evict(socket, CLOSE_TOO_BIG, REASON_BAD_FRAME);
    if (!this.takeToken(socket)) return this.evict(socket, CLOSE_POLICY, REASON_RATE);
    let frame;
    try {
      frame = JSON.parse(raw);
    } catch {
      return this.evict(socket, CLOSE_POLICY, REASON_BAD_FRAME);
    }
    const id = socket.deserializeAttachment()?.id;
    if (!id || !this.core.receive(id, frame)) return this.evict(socket, CLOSE_POLICY, REASON_BAD_FRAME);
    await this.scheduleSweep();
  }

  /** @param {WebSocket} socket */
  async webSocketClose(socket) {
    const id = socket.deserializeAttachment()?.id;
    if (id) this.core.drop(id);
    await this.scheduleSweep();
  }

  /** @param {WebSocket} socket */
  webSocketError(socket) {
    return this.webSocketClose(socket);
  }

  async alarm() {
    this.core.sweep();
    await this.scheduleSweep();
  }

  /** Keeps exactly one alarm pending while something can lapse, and none while the room is idle. */
  async scheduleSweep() {
    const wanted = this.core.nextSweepAt();
    const current = await this.ctx.storage.getAlarm();
    if (wanted === null) {
      if (current !== null) await this.ctx.storage.deleteAlarm();
      return;
    }
    if (current === null || current > wanted + ALARM_SLACK_MS) await this.ctx.storage.setAlarm(wanted);
  }
}

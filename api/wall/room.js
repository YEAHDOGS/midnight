// WallRoom: the one Durable Object behind the global wall. It owns the posts (SQLite), applies the
// abuse rules, and pushes every accepted post to all connected readers over hibernatable WebSockets,
// so an idle wall costs nothing. Reached only through api/wall/handler.js.
import { WALL_ERROR } from '../../src/wall/rules.js';
import { WallStore } from './store.js';

/** Header carrying the visitor key computed by the handler; never trusted from the public internet. */
export const KEY_HEADER = 'X-Wall-Key';
export const WALL_PATH = { POSTS: '/api/wall/posts', LIVE: '/api/wall/live' };
export const EVENT = { HELLO: 'hello', POST: 'post', REMOVE: 'remove' };
/** Keepalive the edge answers without waking the object. */
export const PING = 'ping';
export const PONG = 'pong';

const MAX_READERS = 5000;
const MAX_SOCKETS_PER_KEY = 6;
const REPORT_SUFFIX = '/report';
const UNKNOWN_KEY = 'unknown';
const CLOSE_POLICY = 1008;
const CLOSE_NORMAL = 1000;
const READ_ONLY_REASON = 'The wall socket is read only';

/** @param {number} status @param {unknown} [body] @param {Record<string, string>} [headers] */
const json = (status, body, headers = {}) =>
  body === undefined ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
/** @param {{status: number, code: string, retryAfter?: number}} refusal */
const refusal = ({ status, code, retryAfter }) =>
  json(status, { error: { code, retryAfter } }, retryAfter ? { 'Retry-After': String(retryAfter) } : {});

export class WallRoom {
  /** @param {any} ctx Durable Object state */
  constructor(ctx) {
    this.ctx = ctx;
    this.store = new WallStore(ctx.storage.sql);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  /** @param {Request} request */
  async fetch(request) {
    const url = new URL(request.url);
    const key = request.headers.get(KEY_HEADER) ?? UNKNOWN_KEY;

    if (url.pathname === WALL_PATH.LIVE) return this.connect(key, url.searchParams.get('after'));
    if (url.pathname === WALL_PATH.POSTS && request.method === 'GET') {
      return json(200, this.store.page(Object.fromEntries(url.searchParams)));
    }
    if (url.pathname === WALL_PATH.POSTS && request.method === 'POST') {
      return this.post(await request.json().catch(() => null), key);
    }
    if (url.pathname.startsWith(WALL_PATH.POSTS + '/') && url.pathname.endsWith(REPORT_SUFFIX) && request.method === 'POST') {
      return this.report(url.pathname.slice(WALL_PATH.POSTS.length + 1, -REPORT_SUFFIX.length), key);
    }
    return refusal({ status: 404, code: WALL_ERROR.NOT_FOUND });
  }

  /** @param {any} input @param {string} key */
  post(input, key) {
    // Bots fill every field: a filled hidden `website` field is accepted and silently dropped
    if (input?.website) return json(204);
    const result = this.store.add(input, key, Date.now());
    if (!result.ok) return refusal(result);
    if (result.created) this.broadcast({ type: EVENT.POST, post: result.post });
    return json(result.created ? 201 : 200, { post: result.post });
  }

  /** @param {string} id @param {string} key */
  report(id, key) {
    const result = this.store.report(id, key, Date.now());
    if (!result.ok) return refusal(result);
    if (result.hidden) this.broadcast({ type: EVENT.REMOVE, id });
    return json(204);
  }

  /** Accepts a reader. @param {string} key @param {string | null} after last sequence the reader already has */
  connect(key, after) {
    if (this.ctx.getWebSockets().length >= MAX_READERS) return refusal({ status: 503, code: WALL_ERROR.BUSY });
    if (this.ctx.getWebSockets(key).length >= MAX_SOCKETS_PER_KEY) return refusal({ status: 429, code: WALL_ERROR.COOLDOWN });
    const [client, server] = Object.values(new WebSocketPair());
    this.welcome(server, key, after);
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * Starts a reader with history: the newest page, or only what it missed since `after`. The object is
   * single-threaded, so nothing can slip between this snapshot and the broadcasts that follow.
   * @param {any} socket server end of the pair
   * @param {string} key
   * @param {string | null} after
   */
  welcome(socket, key, after) {
    this.ctx.acceptWebSocket(socket, [key]);
    socket.send(JSON.stringify({ type: EVENT.HELLO, ...this.store.page({ after }), readers: this.ctx.getWebSockets().length }));
  }

  /** Sends an event to every connected reader, with the current reader count. @param {object} event */
  broadcast(event) {
    const sockets = this.ctx.getWebSockets();
    const message = JSON.stringify({ ...event, readers: sockets.length });
    for (const socket of sockets) {
      try {
        socket.send(message);
      } catch {
        // A socket that closed mid-broadcast is cleaned up by the runtime; the others must still be served
      }
    }
  }

  /** Readers only listen; posting goes through the rate-limited HTTP route. @param {any} socket */
  webSocketMessage(socket) {
    socket.close(CLOSE_POLICY, READ_ONLY_REASON);
  }

  /** @param {any} socket */
  webSocketClose(socket) {
    try {
      socket.close(CLOSE_NORMAL);
    } catch {
      // Already closed by the runtime
    }
  }
}

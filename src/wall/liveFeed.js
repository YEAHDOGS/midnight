// Live transport for the wall (api/wall). One WebSocket delivers history on connect and every new post
// after it; posting, reporting and older pages go over HTTP. Reconnects with backoff, asks only for what
// it missed, and falls back to slow HTTP polling on networks that block WebSockets.
//
// Shared contract with src/wall/demoFeed.js, consumed by src/wall/wallState.svelte.js:
//   new Feed({ onPosts(posts, { reset, hasMore }), onRemove(id), onStatus(status), onReaders(count) })
//   start() / stop()
//   send(post) -> Promise<post>       rejects with WallError { code, retryAfter }
//   report(id) -> Promise<void>
//   older(beforeSeq) -> Promise<{ posts, hasMore }>
import { WALL_ERROR } from './rules.js';

export const WALL_STATUS = {
  CONNECTING: 'connecting',
  LIVE: 'live',
  POLLING: 'polling',
  RECONNECTING: 'reconnecting',
  OFFLINE: 'offline',
  DEMO: 'demo',
};

const PRODUCTION_ORIGIN = 'https://midnight.dogs.red';
const POSTS_PATH = '/api/wall/posts';
const LIVE_PATH = '/api/wall/live';
const REPORT_SUFFIX = '/report';
// Wire protocol, mirrored in api/wall/room.js
const EVENT_HELLO = 'hello';
const EVENT_POST = 'post';
const EVENT_REMOVE = 'remove';
const KEEPALIVE_PING = 'ping';
const KEEPALIVE_PONG = 'pong';
// Keeps idle connections open through proxies and mobile networks; answered by the edge without waking the room
const KEEPALIVE_INTERVAL_MS = 25_000;
// No frame for this long means the connection died silently (sleeping laptop, dropped Wi-Fi)
const SILENCE_LIMIT_MS = 60_000;
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;
const RETRY_MAX_DOUBLINGS = 5;
/** Handshakes that fail before ever opening, after which HTTP polling takes over. */
const FALLBACK_AFTER_FAILURES = 2;
const POLL_INTERVAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const WEB_PROTOCOL_PATTERN = /^https?:$/;
const TAURI_HOSTNAME = 'tauri.localhost';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** A refused or failed wall request. `code` is one of WALL_ERROR; `retryAfter` is in seconds. */
export class WallError extends Error {
  /** @param {string} code @param {number} [retryAfter] */
  constructor(code, retryAfter = 0) {
    super(code);
    this.name = 'WallError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/**
 * Same-origin on the web; the native shells have no server of their own and use production.
 * @param {string} apiBase explicit origin, e.g. from a prop
 */
function wallOrigin(apiBase) {
  const override = apiBase || import.meta.env?.VITE_LIVE_ORIGIN;
  const isWebOrigin = WEB_PROTOCOL_PATTERN.test(location.protocol) && location.hostname !== TAURI_HOSTNAME;
  return (override || (isWebOrigin ? location.origin : PRODUCTION_ORIGIN)).replace(/\/$/, '');
}

export class LiveWallFeed {
  #handlers;
  #origin;
  /** @type {WebSocket | null} */
  #socket = null;
  /** Highest sequence number received; a reconnect asks only for posts after it. */
  #cursor = 0;
  #loaded = false;
  #stopped = true;
  #attempt = 0;
  #failuresBeforeOpen = 0;
  #lastHeard = 0;
  #retryTimer = 0;
  #pollTimer = 0;
  #pingTimer = 0;

  /**
   * @param {{onPosts: Function, onRemove: Function, onStatus: Function, onReaders: Function}} handlers
   * @param {string} [apiBase]
   */
  constructor(handlers, apiBase = '') {
    this.#handlers = handlers;
    this.#origin = wallOrigin(apiBase);
  }

  start() {
    this.#stopped = false;
    addEventListener('online', this.#wake);
    addEventListener('offline', this.#sleep);
    document.addEventListener('visibilitychange', this.#wake);
    this.#connect();
  }

  stop() {
    this.#stopped = true;
    removeEventListener('online', this.#wake);
    removeEventListener('offline', this.#sleep);
    document.removeEventListener('visibilitychange', this.#wake);
    clearTimeout(this.#retryTimer);
    clearInterval(this.#pollTimer);
    clearInterval(this.#pingTimer);
    this.#pollTimer = 0;
    this.#socket?.close();
    this.#socket = null;
  }

  /** @param {{id: string, name: string, mood: string, text: string, website?: string}} post */
  async send({ id, name, mood, text, website = '' }) {
    const response = await this.#request(POSTS_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ id, name, mood, text, website }) });
    const body = await response.json().catch(() => null);
    if (!body?.post) throw new WallError(WALL_ERROR.BAD_REQUEST);
    return body.post;
  }

  /** @param {string} id */
  async report(id) {
    await this.#request(`${POSTS_PATH}/${encodeURIComponent(id)}${REPORT_SUFFIX}`, { method: 'POST' });
  }

  /** @param {number} beforeSeq */
  async older(beforeSeq) {
    const response = await this.#request(`${POSTS_PATH}?before=${beforeSeq}`);
    return response.json();
  }

  /** @param {string} path @param {RequestInit} [init] */
  async #request(path, init = {}) {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    /** @type {Response} */
    let response;
    try {
      response = await fetch(this.#origin + path, { ...init, signal: abort.signal });
    } catch {
      throw new WallError(WALL_ERROR.OFFLINE);
    } finally {
      clearTimeout(timeout);
    }
    if (response.ok) return response;
    const body = await response.json().catch(() => null);
    throw new WallError(body?.error?.code ?? WALL_ERROR.BAD_REQUEST, body?.error?.retryAfter ?? 0);
  }

  #connect() {
    if (this.#stopped || this.#socket) return;
    if (navigator.onLine === false) return this.#handlers.onStatus(WALL_STATUS.OFFLINE);
    if (!this.#pollTimer) this.#handlers.onStatus(this.#loaded ? WALL_STATUS.RECONNECTING : WALL_STATUS.CONNECTING);

    const url = new URL(this.#origin.replace(/^http/, 'ws') + LIVE_PATH);
    if (this.#cursor > 0) url.searchParams.set('after', String(this.#cursor));
    const socket = new WebSocket(url);
    let opened = false;
    this.#socket = socket;

    socket.onopen = () => {
      opened = true;
      this.#failuresBeforeOpen = 0;
      this.#lastHeard = Date.now();
      this.#pingTimer = setInterval(() => this.#keepAlive(socket), KEEPALIVE_INTERVAL_MS);
    };
    socket.onmessage = (message) => {
      this.#lastHeard = Date.now();
      if (message.data !== KEEPALIVE_PONG) this.#receive(JSON.parse(message.data));
    };
    socket.onclose = () => this.#dropped(socket, opened);
  }

  /** @param {WebSocket} socket @param {boolean} opened */
  #dropped(socket, opened) {
    if (this.#socket !== socket) return;
    this.#socket = null;
    socket.onclose = null;
    socket.onmessage = null;
    clearInterval(this.#pingTimer);
    if (this.#stopped) return;

    if (!opened) this.#failuresBeforeOpen += 1;
    if (this.#failuresBeforeOpen >= FALLBACK_AFTER_FAILURES && !this.#pollTimer) {
      this.#pollTimer = setInterval(this.#poll, POLL_INTERVAL_MS);
      this.#poll();
    }
    if (!this.#pollTimer) {
      const waiting = this.#loaded ? WALL_STATUS.RECONNECTING : WALL_STATUS.CONNECTING;
      this.#handlers.onStatus(navigator.onLine === false ? WALL_STATUS.OFFLINE : waiting);
    }
    const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(this.#attempt, RETRY_MAX_DOUBLINGS));
    this.#attempt += 1;
    // Jitter spreads a crowd of readers reconnecting after the same outage
    this.#retryTimer = setTimeout(() => this.#connect(), backoff * (0.5 + Math.random() / 2));
  }

  /** @param {WebSocket} socket */
  #keepAlive(socket) {
    if (Date.now() - this.#lastHeard > SILENCE_LIMIT_MS) {
      socket.close();
      return this.#dropped(socket, true);
    }
    if (socket.readyState === WebSocket.OPEN) socket.send(KEEPALIVE_PING);
  }

  /** @param {any} event frame from the room, or a polled page shaped like a hello */
  #receive(event) {
    if (typeof event.readers === 'number') this.#handlers.onReaders(event.readers);
    if (event.type === EVENT_REMOVE) return this.#handlers.onRemove(event.id);
    if (event.type === EVENT_POST) {
      this.#cursor = Math.max(this.#cursor, event.post.seq);
      return this.#handlers.onPosts([event.post], { reset: false });
    }
    if (event.type !== EVENT_HELLO) return;

    this.#cursor = event.latestSeq;
    this.#loaded = true;
    this.#handlers.onPosts(event.posts, event.reset ? { reset: true, hasMore: event.hasMore } : { reset: false });
    if (this.#socket?.readyState !== WebSocket.OPEN) return this.#handlers.onStatus(WALL_STATUS.POLLING);
    clearInterval(this.#pollTimer);
    this.#pollTimer = 0;
    this.#attempt = 0;
    this.#handlers.onStatus(WALL_STATUS.LIVE);
  }

  #poll = async () => {
    if (document.hidden || this.#socket?.readyState === WebSocket.OPEN) return;
    try {
      const response = await this.#request(this.#cursor > 0 ? `${POSTS_PATH}?after=${this.#cursor}` : POSTS_PATH);
      const page = await response.json();
      if (this.#pollTimer) this.#receive({ type: EVENT_HELLO, ...page });
    } catch {
      this.#handlers.onStatus(navigator.onLine === false ? WALL_STATUS.OFFLINE : WALL_STATUS.RECONNECTING);
    }
  };

  /** Back online or back in view: do not wait out the backoff. */
  #wake = () => {
    if (this.#stopped || document.hidden) return;
    if (this.#pollTimer) this.#poll();
    if (this.#socket) return;
    clearTimeout(this.#retryTimer);
    this.#attempt = 0;
    this.#connect();
  };

  #sleep = () => this.#handlers.onStatus(WALL_STATUS.OFFLINE);
}

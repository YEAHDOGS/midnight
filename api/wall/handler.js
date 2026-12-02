// Edge side of the wall API. Host-agnostic: takes a Request and an env with the Durable Object binding
// `WALL_ROOM`, returns a Response, or null when the path is not under /api/wall. It checks the origin,
// bounds the body, derives the visitor key and forwards to the single WallRoom. See INTEGRATION.md.
import { WALL_ERROR } from '../../src/wall/rules.js';
import { KEY_HEADER, WALL_PATH } from './room.js';

export const WALL_ROUTE_PREFIX = '/api/wall';

const ROOM_NAME = 'global';
const MAX_BODY_BYTES = 2048;
// The shipped web origin and the Tauri WebView origins (iOS, Android, desktop); mirrors api/src/index.js
const ALLOWED_ORIGINS = ['https://midnight.dogs.red', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'];
const UNKNOWN_ADDRESS = 'unknown';
// Used only when the WALL_SALT secret is missing (local dev); production should set the secret
const DEV_SALT = 'midnight-wall-dev';
const DAY_MS = 24 * 60 * 60_000;
const KEY_BYTES = 16;
const PREFLIGHT_MAX_AGE_S = '86400';
const JSON_TYPE = 'application/json';

/** @param {number} status @param {string} code */
const fail = (status, code) => Response.json({ error: { code } }, { status });

/**
 * Browsers always send Origin on writes and WebSocket handshakes, so this keeps other sites off the
 * wall. A missing Origin is a same-origin read or a non-browser client and is allowed.
 * @param {Request} request
 * @param {{WALL_ALLOWED_ORIGINS?: string}} env optional comma-separated extra origins
 */
function isAllowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin) || (env.WALL_ALLOWED_ORIGINS ?? '').split(',').includes(origin)) return true;
  const url = URL.parse(origin);
  if (!url) return false;
  // Same host covers the staging Worker on its own workers.dev address
  return url.host === new URL(request.url).host || LOCAL_HOSTNAMES.includes(url.hostname);
}

/**
 * Opaque per-visitor key for rate limits: a salted hash of the address that changes every day, so
 * the wall never stores an IP address and keys cannot be linked across days.
 * @param {Request} request
 * @param {{WALL_SALT?: string}} env
 */
async function visitorKey(request, env) {
  const address = request.headers.get('CF-Connecting-IP') ?? UNKNOWN_ADDRESS;
  const day = Math.floor(Date.now() / DAY_MS);
  const data = new TextEncoder().encode(`${env.WALL_SALT ?? DEV_SALT}|${day}|${address}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data)).slice(0, KEY_BYTES);
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Reads a small JSON body as text, refusing anything oversized before it reaches the room.
 * @param {Request} request
 * @returns {Promise<{body: string | null} | {error: Response}>}
 */
async function readBody(request) {
  if (request.method !== 'POST' || new URL(request.url).pathname !== WALL_PATH.POSTS) return { body: null };
  if (!(request.headers.get('Content-Type') ?? '').includes(JSON_TYPE)) return { error: fail(415, WALL_ERROR.BAD_REQUEST) };
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY_BYTES) return { error: fail(413, WALL_ERROR.TEXT_LONG) };
  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return { error: fail(413, WALL_ERROR.TEXT_LONG) };
  return { body };
}

/**
 * Handles every /api/wall request.
 * @param {Request} request
 * @param {{WALL_ROOM: any, WALL_SALT?: string, WALL_ALLOWED_ORIGINS?: string}} env
 * @returns {Promise<Response | null>} null when the request is not for the wall
 */
export async function handleWallRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== WALL_ROUTE_PREFIX && !url.pathname.startsWith(WALL_ROUTE_PREFIX + '/')) return null;
  if (!isAllowedOrigin(request, env)) return fail(403, WALL_ERROR.FORBIDDEN);

  const origin = request.headers.get('Origin');
  const cors = origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': PREFLIGHT_MAX_AGE_S },
    });
  }

  const isLive = url.pathname === WALL_PATH.LIVE;
  if (isLive && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return fail(426, WALL_ERROR.BAD_REQUEST);
  const read = await readBody(request);
  if ('error' in read) return read.error;

  // Rebuilt headers: a client-sent key header is dropped, the Upgrade handshake is kept
  const headers = new Headers({ [KEY_HEADER]: await visitorKey(request, env) });
  for (const name of ['Upgrade', 'Connection', 'Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Extensions']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const room = env.WALL_ROOM.get(env.WALL_ROOM.idFromName(ROOM_NAME));
  const response = await room.fetch(new Request(url, { method: request.method, headers, body: read.body }));
  if (isLive && response.webSocket) return response;

  const answer = new Response(response.body, response);
  for (const [name, value] of Object.entries(cors)) answer.headers.set(name, value);
  // Live data: a cached page would hide posts the socket already delivered
  answer.headers.set('Cache-Control', 'no-store');
  return answer;
}

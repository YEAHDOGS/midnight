// Live Callers Worker entry points. Integration (see api/callers/CONTRACT.md):
//   export { CallersRoom } from '../callers/index.js';                      // in the Worker's main module
//   if (url.pathname === ROUTE_CALLERS) return handleCallers(request, env);   // in its fetch handler
// plus a `CALLERS` Durable Object binding for the class `CallersRoom` in the Wrangler configuration.
import { MAX_CITY_LENGTH, cleanText } from './core.js';

export { CallersRoom } from './room.js';

export const ROUTE_CALLERS = '/api/callers';
const ROOM_NAME = 'global';
const CITY_PARAM = 'city';
// The shipped web origin, the Tauri WebView origins (iOS, Android, desktop) and local dev servers; same list as api/src/index.js
const ALLOWED_ORIGINS = ['https://midnight.dogs.red', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'];
const STATUS_FORBIDDEN = 403;
const STATUS_UPGRADE_REQUIRED = 426;
const STATUS_UNAVAILABLE = 503;

/**
 * Browsers always send Origin on a WebSocket handshake and CORS does not apply to it, so this check is
 * what stops other sites from using the room. A missing Origin is a non-browser client and is allowed.
 * @param {Request} request
 */
function isAllowedOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin || ALLOWED_ORIGINS.includes(origin)) return true;
  const url = URL.parse(origin);
  if (!url) return false;
  // Same host covers the staging Worker on its own workers.dev address
  return url.host === new URL(request.url).host || LOCAL_HOSTNAMES.includes(url.hostname);
}

/**
 * Upgrades a validated request to a WebSocket in the one callers room.
 * @param {Request} request
 * @param {{CALLERS?: DurableObjectNamespace}} env
 * @returns {Promise<Response>}
 */
export async function handleCallers(request, env) {
  if (!env.CALLERS) return new Response(null, { status: STATUS_UNAVAILABLE });
  if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: STATUS_UPGRADE_REQUIRED });
  if (!isAllowedOrigin(request)) return new Response(null, { status: STATUS_FORBIDDEN });

  // Only the approximate city crosses over; everything a caller says about themselves arrives as frames
  const roomUrl = new URL(new URL(request.url).origin + ROUTE_CALLERS);
  roomUrl.searchParams.set(CITY_PARAM, cleanText(request.cf?.city, MAX_CITY_LENGTH));
  return env.CALLERS.get(env.CALLERS.idFromName(ROOM_NAME)).fetch(new Request(roomUrl, request));
}

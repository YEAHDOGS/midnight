import { normalizeSeeker } from './match.js';

export { Lobby } from './lobby.js';

const ROUTE_HEALTH = '/api/health';
const ROUTE_LIVE = '/api/live';
const LOBBY_NAME = 'global';
const SEEKER_PARAM = 'seeker';
const SEEKER_FIELDS = ['name', 'city', 'country', 'scope', 'mode'];
// The shipped web origin, the Tauri WebView origins (iOS, Android, desktop) and local dev servers
const ALLOWED_ORIGINS = ['https://midnight.dogs.red', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'];
const STATUS_FORBIDDEN = 403;
const STATUS_NOT_FOUND = 404;
const STATUS_UPGRADE_REQUIRED = 426;

/**
 * Browsers always send Origin on a WebSocket handshake and CORS does not apply to it, so this check is
 * what stops other sites from using the lobby. A missing Origin is a non-browser client and is allowed.
 * @param {Request} request
 */
function isAllowedOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  const url = URL.parse(origin);
  if (!url) return false;
  // Same host covers the staging Worker on its own workers.dev address
  return url.host === new URL(request.url).host || LOCAL_HOSTNAMES.includes(url.hostname);
}

export default {
  /**
   * Static assets are served before this Worker runs; only /api/* reaches it.
   * @param {Request} request
   * @param {{LOBBY: DurableObjectNamespace}} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === ROUTE_HEALTH) return Response.json({ ok: true });
    if (url.pathname !== ROUTE_LIVE) return new Response(null, { status: STATUS_NOT_FOUND });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: STATUS_UPGRADE_REQUIRED });
    if (!isAllowedOrigin(request)) return new Response(null, { status: STATUS_FORBIDDEN });

    const input = Object.fromEntries(SEEKER_FIELDS.map((field) => [field, url.searchParams.get(field) ?? undefined]));
    const seeker = normalizeSeeker(input, { city: request.cf?.city, country: request.cf?.country });
    const lobbyUrl = new URL(url.origin + ROUTE_LIVE);
    lobbyUrl.searchParams.set(SEEKER_PARAM, JSON.stringify(seeker));
    return env.LOBBY.get(env.LOBBY.idFromName(LOBBY_NAME)).fetch(new Request(lobbyUrl, request));
  },
};

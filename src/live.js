// Live matchmaking and chat/signaling transport. One WebSocket to the Worker's lobby (api/src/lobby.js)
// is one pairing: it waits for a stranger, relays messages between the two, and ends when either leaves.
//
// Contract for callers:
//   const { person, session } = await connect({ name, city, country, scope, mode }, signal)
//   - every option is optional. Without `city`/`country` the server uses Cloudflare's approximate location.
//   - scope: 'city' (default) | 'country' | 'global'. A scope the known location cannot satisfy widens.
//   - mode: modality token such as 'text' or 'video'; strangers are paired only on an equal mode.
//   - aborting `signal` before a match leaves the queue and rejects with the signal's reason (an AbortError).
//   - person: { name, city } of the stranger; city is '' when unknown.
//   session.initiator        true on exactly one side: that side creates the WebRTC offer.
//   session.send(type, payload)  relays any JSON payload to the stranger; false once the session has ended.
//   session.subscribe(cb)    cb({ type, payload }) for each relayed message. Returns an unsubscribe function.
//                            Messages that arrive before the first subscriber are held and delivered to it.
//                            The session ends with one final { type: PEER_LEFT, payload: null } when the
//                            stranger leaves or the connection drops.
//   session.close()          leaves the stranger; nothing more is delivered. To meet someone new, connect again.

/** Event type delivered once when the stranger leaves or the connection drops. */
export const PEER_LEFT = 'peer-left';
/** `error.name` of the rejection when the lobby cannot be reached or closes before a match. */
export const LIVE_ERROR_NAME = 'LiveError';

const PRODUCTION_ORIGIN = 'https://midnight.dogs.red';
const LIVE_PATH = '/api/live';
const SEEKER_FIELDS = ['name', 'city', 'country', 'scope', 'mode'];
// Wire protocol, mirrored in api/src/lobby.js
const FRAME_MATCH = 'match';
const FRAME_MESSAGE = 'msg';
const FRAME_LEFT = 'left';
const KEEPALIVE_PING = 'ping';
const KEEPALIVE_PONG = 'pong';
// Keeps idle connections open through proxies and mobile networks; answered by the edge without waking the lobby
const KEEPALIVE_INTERVAL_MS = 25000;
const WEB_PROTOCOL_PATTERN = /^https?:$/;
const TAURI_HOSTNAME = 'tauri.localhost';
const UNREACHABLE_MESSAGE = 'Live connection closed before a match';

/**
 * @typedef {object} LiveOptions
 * @property {string} [name] display name shown to the stranger
 * @property {string} [city] explicit city; defaults to Cloudflare's approximate city
 * @property {string} [country] explicit ISO 3166-1 alpha-2 country; defaults to Cloudflare's
 * @property {'city'|'country'|'global'} [scope] how far away the stranger may be
 * @property {string} [mode] modality token, e.g. 'text' or 'video'
 *
 * @typedef {{type: string, payload: any}} LiveEvent
 *
 * @typedef {object} LiveSession
 * @property {boolean} initiator
 * @property {(type: string, payload?: any) => boolean} send
 * @property {(callback: (event: LiveEvent) => void) => () => void} subscribe
 * @property {() => void} close
 */

/** Same origin on the web; the production Worker from a Tauri WebView, whose own origin serves no API. */
function liveUrl() {
  const override = import.meta.env?.VITE_LIVE_ORIGIN;
  const isWebOrigin = WEB_PROTOCOL_PATTERN.test(location.protocol) && location.hostname !== TAURI_HOSTNAME;
  const origin = override || (isWebOrigin ? location.origin : PRODUCTION_ORIGIN);
  return new URL(origin.replace(/^http/, 'ws') + LIVE_PATH);
}

/**
 * Waits in the lobby until a compatible stranger is found.
 * @param {LiveOptions} [options]
 * @param {AbortSignal} [signal] cancels the wait
 * @returns {Promise<{person: {name: string, city: string}, session: LiveSession}>}
 */
export function connect(options = {}, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);

    const url = liveUrl();
    for (const field of SEEKER_FIELDS) {
      if (options[field]) url.searchParams.set(field, options[field]);
    }
    const socket = new WebSocket(url);
    /** @type {Set<(event: LiveEvent) => void>} */
    const subscribers = new Set();
    /** Events held until the first subscriber arrives. @type {LiveEvent[]} */
    const held = [];
    let matched = false;
    let ended = false;
    const keepalive = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(KEEPALIVE_PING);
    }, KEEPALIVE_INTERVAL_MS);

    /** @param {LiveEvent} event */
    const emit = (event) => {
      if (subscribers.size === 0) return held.push(event);
      for (const callback of [...subscribers]) callback(event);
    };
    /** Stops the transport. Only a remote end is announced to subscribers. @param {boolean} announce */
    const end = (announce) => {
      if (ended) return;
      ended = true;
      clearInterval(keepalive);
      signal?.removeEventListener('abort', onAbort);
      socket.close();
      if (matched && announce) emit({ type: PEER_LEFT, payload: null });
    };
    const onAbort = () => {
      end(false);
      reject(signal.reason);
    };
    signal?.addEventListener('abort', onAbort);

    /** @type {LiveSession} */
    const session = {
      initiator: false,
      send(type, payload = null) {
        if (ended || socket.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify({ t: FRAME_MESSAGE, type, payload }));
        return true;
      },
      subscribe(callback) {
        subscribers.add(callback);
        for (const event of held.splice(0)) callback(event);
        return () => subscribers.delete(callback);
      },
      close() {
        end(false);
      },
    };

    socket.addEventListener('message', ({ data }) => {
      if (ended || data === KEEPALIVE_PONG) return;
      const frame = JSON.parse(data);
      if (frame.t === FRAME_MESSAGE && matched) return emit({ type: frame.type, payload: frame.payload });
      if (frame.t === FRAME_LEFT) return end(true);
      if (frame.t !== FRAME_MATCH || matched) return;
      matched = true;
      // From here on only session.close() ends the session; the signal covered the wait
      signal?.removeEventListener('abort', onAbort);
      session.initiator = frame.initiator;
      resolve({ person: frame.person, session });
    });
    socket.addEventListener('close', () => {
      const wasWaiting = !matched && !ended;
      end(true);
      if (!wasWaiting) return;
      const error = new Error(UNREACHABLE_MESSAGE);
      error.name = LIVE_ERROR_NAME;
      reject(error);
    });
  });
}

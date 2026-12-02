// Live Callers client: one WebSocket to the callers room (api/callers/room.js). It carries the list of
// people available for a call and the caller's invitations; once both sides have said yes, the same
// socket becomes the conversation's session and this client lets go of it.
//
//   const callers = createLiveCallers({ onMatched })
//   callers.subscribe((state) => ...)   current CallersState immediately, then on every change
//   callers.goAvailable({ name, topic }) / callers.goUnavailable()
//   callers.invite(callerId, name) / callers.cancelInvite() / callers.respond(inviteId, accept)
//   callers.destroy()                   leaves the room; a session already handed to onMatched lives on
//
// onMatched({ person: { name, city, topic }, session }) fires once per call. `session` follows the
// src/live.js contract: send(type, payload), subscribe(cb), close(), initiator.
import { PEER_LEFT } from '../live.js';

const PRODUCTION_ORIGIN = 'https://midnight.dogs.red';
const CALLERS_PATH = '/api/callers';
const WEB_PROTOCOL_PATTERN = /^https?:$/;
const TAURI_HOSTNAME = 'tauri.localhost';
// Wire protocol, mirrored in api/callers/core.js
const FRAME = Object.freeze({
  AVAILABLE: 'available', UNAVAILABLE: 'unavailable', INVITE: 'invite', CANCEL: 'cancel', RESPOND: 'respond', HANGUP: 'hangup',
  WELCOME: 'welcome', CALLERS: 'callers', ME: 'me', INVITED: 'invited', INVITE_GONE: 'invite-gone', OUTGOING: 'outgoing',
  MATCH: 'match', MESSAGE: 'msg', LEFT: 'left', ERROR: 'error',
});
const KEEPALIVE_PING = 'ping';
const KEEPALIVE_PONG = 'pong';
// Answered at the edge; the room drops a caller that stops pinging (STALE_AFTER_MS in api/callers/core.js)
const KEEPALIVE_INTERVAL_MS = 15000;
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];

export const STATUS = Object.freeze({ CONNECTING: 'connecting', ONLINE: 'online', OFFLINE: 'offline' });
export const INVITE_PENDING = 'pending';
/** How long a finished invitation or an error stays in the state for the UI to show. */
export const NOTICE_MS = 5000;

/**
 * @typedef {{id: string, name: string, topic: string, city: string, since: number}} Caller `since` is on the local clock
 * @typedef {{id: string, from: Caller, expiresAt: number, sentAt: number}} IncomingInvite
 * @typedef {{id: string, to: string, status: string, expiresAt?: number, sentAt?: number}} OutgoingInvite status is 'pending' or how it ended
 *
 * @typedef {object} CallersState
 * @property {'connecting'|'online'|'offline'} status
 * @property {{id: string, topic: string, available: boolean}} me
 * @property {Caller[]} callers everyone available, without the viewer
 * @property {IncomingInvite[]} incoming
 * @property {OutgoingInvite|null} outgoing
 * @property {string|null} error latest rejection code (CALLERS_ERROR in api/callers/core.js)
 *
 * @typedef {object} CallersClient
 * @property {(callback: (state: CallersState) => void) => () => void} subscribe
 * @property {(profile: {name: string, topic: string}) => void} goAvailable
 * @property {() => void} goUnavailable
 * @property {(callerId: string, name: string) => void} invite
 * @property {() => void} cancelInvite
 * @property {(inviteId: string, accept: boolean) => void} respond
 * @property {() => void} destroy
 */

/** @returns {CallersState} */
export function emptyState() {
  return { status: STATUS.CONNECTING, me: { id: '', topic: '', available: false }, callers: [], incoming: [], outgoing: null, error: null };
}

/** Same origin on the web; the production Worker from a Tauri WebView, whose own origin serves no API. */
function callersUrl() {
  const override = import.meta.env?.VITE_LIVE_ORIGIN;
  const isWebOrigin = WEB_PROTOCOL_PATTERN.test(location.protocol) && location.hostname !== TAURI_HOSTNAME;
  const origin = override || (isWebOrigin ? location.origin : PRODUCTION_ORIGIN);
  return origin.replace(/^http/, 'ws') + CALLERS_PATH;
}

/**
 * Wraps a matched socket as a conversation session (the src/live.js contract).
 * @param {WebSocket} socket @param {boolean} initiator @param {() => void} stopKeepalive
 * @returns {{session: import('../live.js').LiveSession, deliver: (frame: any) => void, end: (announce: boolean) => void}}
 */
function createSession(socket, initiator, stopKeepalive) {
  /** @type {Set<(event: import('../live.js').LiveEvent) => void>} */
  const subscribers = new Set();
  /** Events held until the first subscriber arrives. @type {import('../live.js').LiveEvent[]} */
  const held = [];
  let ended = false;

  /** @param {import('../live.js').LiveEvent} event */
  const emit = (event) => {
    if (subscribers.size === 0) return held.push(event);
    for (const callback of [...subscribers]) callback(event);
  };
  /** Only a remote end is announced to subscribers. @param {boolean} announce */
  const end = (announce) => {
    if (ended) return;
    ended = true;
    stopKeepalive();
    socket.close();
    if (announce) emit({ type: PEER_LEFT, payload: null });
  };

  return {
    end,
    deliver(frame) {
      if (ended) return;
      if (frame.t === FRAME.MESSAGE) return emit({ type: frame.type, payload: frame.payload });
      if (frame.t === FRAME.LEFT) end(true);
    },
    session: {
      initiator,
      send(type, payload = null) {
        if (ended || socket.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify({ t: FRAME.MESSAGE, type, payload }));
        return true;
      },
      subscribe(callback) {
        subscribers.add(callback);
        for (const event of held.splice(0)) callback(event);
        return () => subscribers.delete(callback);
      },
      close() {
        if (!ended && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: FRAME.HANGUP }));
        end(false);
      },
    },
  };
}

/**
 * @param {{onMatched: (match: {person: {name: string, city: string, topic: string}, session: import('../live.js').LiveSession}) => void}} options
 * @returns {CallersClient}
 */
export function createLiveCallers({ onMatched }) {
  let state = emptyState();
  /** @type {Set<(state: CallersState) => void>} */
  const subscribers = new Set();
  /** @type {WebSocket|null} */
  let socket = null;
  let destroyed = false;
  let retries = 0;
  /** What to re-announce after a reconnect. @type {{name: string, topic: string}|null} */
  let wanted = null;
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let retryTimer;
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let outgoingTimer;
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let errorTimer;

  /** @param {Partial<CallersState>} patch */
  const update = (patch) => {
    state = { ...state, ...patch };
    for (const callback of [...subscribers]) callback(state);
  };
  /** @param {object} frame */
  const sendFrame = (frame) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
  };
  /** Shows a rejection briefly. @param {string} code */
  const showError = (code) => {
    // A refused availability must not be re-announced on the next reconnect
    if (!state.me.available) wanted = null;
    clearTimeout(errorTimer);
    update({ error: code });
    errorTimer = setTimeout(() => update({ error: null }), NOTICE_MS);
  };

  /** Lobby frames; `skew` converts the room's clock to this device's. @param {any} frame */
  const onLobbyFrame = (frame) => {
    const skew = typeof frame.now === 'number' ? Date.now() - frame.now : 0;
    /** @param {Caller[]} list */
    const others = (list) => list.filter((caller) => caller.id !== state.me.id).map((caller) => ({ ...caller, since: caller.since + skew }));

    if (frame.t === FRAME.WELCOME) {
      retries = 0;
      state = { ...state, me: { ...state.me, id: frame.id, available: false } };
      update({ status: STATUS.ONLINE, callers: others(frame.callers), incoming: [], outgoing: null });
      if (wanted) sendFrame({ t: FRAME.AVAILABLE, ...wanted });
      return;
    }
    if (frame.t === FRAME.CALLERS) return update({ callers: others(frame.callers) });
    if (frame.t === FRAME.ME) return update({ me: { ...state.me, topic: frame.topic, available: frame.available } });
    if (frame.t === FRAME.ERROR) return showError(frame.code);
    if (frame.t === FRAME.INVITE_GONE) return update({ incoming: state.incoming.filter((invite) => invite.id !== frame.id) });
    if (frame.t === FRAME.INVITED) {
      const invite = { ...frame.invite, expiresAt: frame.invite.expiresAt + skew, sentAt: Date.now() };
      return update({ incoming: [...state.incoming, invite] });
    }
    if (frame.t !== FRAME.OUTGOING) return;
    clearTimeout(outgoingTimer);
    const pending = frame.invite.status === INVITE_PENDING;
    update({ outgoing: pending ? { ...frame.invite, expiresAt: frame.invite.expiresAt + skew, sentAt: Date.now() } : frame.invite });
    // A finished invitation lingers so the UI can say how it ended
    if (!pending) outgoingTimer = setTimeout(() => update({ outgoing: null }), NOTICE_MS);
  };

  const connect = () => {
    if (destroyed) return;
    const current = new WebSocket(callersUrl());
    socket = current;
    /** Set once matched: from then on the socket belongs to the conversation. @type {ReturnType<typeof createSession>|null} */
    let call = null;
    const keepalive = setInterval(() => {
      if (current.readyState === WebSocket.OPEN) current.send(KEEPALIVE_PING);
    }, KEEPALIVE_INTERVAL_MS);

    current.addEventListener('message', ({ data }) => {
      if (data === KEEPALIVE_PONG) return;
      const frame = JSON.parse(data);
      if (call) return call.deliver(frame);
      if (frame.t !== FRAME.MATCH) return onLobbyFrame(frame);

      call = createSession(current, frame.initiator, () => clearInterval(keepalive));
      // Let go of the socket: this client is finished, and destroy() must not hang up the call
      socket = null;
      wanted = null;
      clearTimeout(outgoingTimer);
      update({ me: { ...state.me, available: false }, incoming: [], outgoing: null });
      onMatched({ person: frame.person, session: call.session });
    });
    current.addEventListener('close', () => {
      if (call) return call.end(true);
      clearInterval(keepalive);
      if (destroyed || socket !== current) return;
      socket = null;
      update({ status: STATUS.OFFLINE, callers: [], incoming: [], outgoing: null, me: { ...state.me, available: false } });
      retryTimer = setTimeout(connect, RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]);
      retries += 1;
    });
  };
  connect();

  return {
    subscribe(callback) {
      subscribers.add(callback);
      callback(state);
      return () => subscribers.delete(callback);
    },
    goAvailable(profile) {
      wanted = profile;
      sendFrame({ t: FRAME.AVAILABLE, ...profile });
    },
    goUnavailable() {
      wanted = null;
      sendFrame({ t: FRAME.UNAVAILABLE });
    },
    invite(callerId, name) {
      sendFrame({ t: FRAME.INVITE, to: callerId, name });
    },
    cancelInvite() {
      sendFrame({ t: FRAME.CANCEL });
    },
    respond(inviteId, accept) {
      sendFrame({ t: FRAME.RESPOND, invite: inviteId, accept });
    },
    destroy() {
      destroyed = true;
      clearTimeout(retryTimer);
      clearTimeout(outgoingTimer);
      clearTimeout(errorTimer);
      subscribers.clear();
      // Closing the socket is the whole cleanup: the room unlists us and ends our invitations
      socket?.close();
      socket = null;
    },
  };
}

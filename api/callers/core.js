// Live Callers rules: who is explicitly available for a voice call, targeted invitations, and the
// two-sided opt-in that turns an invitation into a private relay. Free of platform APIs: the Durable
// Object (api/callers/room.js) supplies sockets through a small port, and api/callers/core.test.js
// drives the same code with in-memory clients. The wire protocol is mirrored in src/callers/live.js.

/** Client to server frame types. */
export const IN = Object.freeze({
  AVAILABLE: 'available',
  UNAVAILABLE: 'unavailable',
  INVITE: 'invite',
  CANCEL: 'cancel',
  RESPOND: 'respond',
  MESSAGE: 'msg',
  HANGUP: 'hangup',
});

/** Server to client frame types. */
export const OUT = Object.freeze({
  WELCOME: 'welcome',
  CALLERS: 'callers',
  ME: 'me',
  INVITED: 'invited',
  INVITE_GONE: 'invite-gone',
  OUTGOING: 'outgoing',
  MATCH: 'match',
  MESSAGE: 'msg',
  LEFT: 'left',
  ERROR: 'error',
});

/** How an invitation ended, as told to either side. */
export const OUTCOME = Object.freeze({
  PENDING: 'pending',
  DECLINED: 'declined',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  BUSY: 'busy',
  LEFT: 'left',
});

/** Machine-readable rejections; the client maps them to copy in src/callers/strings.json. */
export const CALLERS_ERROR = Object.freeze({
  NAME_REQUIRED: 'name-required',
  TOPIC_REQUIRED: 'topic-required',
  IN_CALL: 'in-call',
  SELF: 'self',
  UNAVAILABLE: 'unavailable',
  BUSY: 'busy',
  INVITE_PENDING: 'invite-pending',
  COOLDOWN: 'cooldown',
  GONE: 'gone',
  BAD_FRAME: 'bad-frame',
});

export const MAX_NAME_LENGTH = 24;
export const MAX_TOPIC_LENGTH = 80;
export const MAX_CITY_LENGTH = 64;
/** An unanswered invitation lapses after this long. */
export const INVITE_TTL_MS = 30_000;
/** After a decline, the same person cannot be invited again by the same caller for this long. */
export const REINVITE_COOLDOWN_MS = 60_000;
/** A client that has neither pinged nor spoken for this long is treated as gone. */
export const STALE_AFTER_MS = 45_000;
/** How often presence is swept while anyone is listed, inviting or in a call. */
export const SWEEP_INTERVAL_MS = 20_000;
export const MAX_LISTED_CALLERS = 50;
export const MAX_INCOMING_INVITES = 5;
const MAX_TYPE_LENGTH = 32;
const CLOSE_NORMAL = 1000;
const REASON_CALL_ENDED = 'call ended';
const REASON_STALE = 'stale';
// Control characters and whitespace runs collapse to one space so names and topics stay single-line
const UNSAFE_WHITESPACE = /[\u0000-\u001f\u007f\s]+/g;

/**
 * @typedef {object} Client one connected socket; persisted as its attachment so it survives hibernation
 * @property {string} id
 * @property {string} name
 * @property {string} topic
 * @property {string} city approximate city, '' when unknown
 * @property {boolean} available listed for calls
 * @property {number} since when the client became available
 * @property {string|null} peer id of the other side of the live call
 * @property {{id: string, to: string, at: number}|null} out the one invitation this client has waiting
 * @property {{by: string, until: number}|null} declined who last declined this client, for the re-invite cooldown
 * @property {number} seenAt last time the client connected or sent a frame
 *
 * @typedef {object} Port what the host provides
 * @property {(id: string, frame: string) => void} send must not throw for a dead socket
 * @property {(id: string, code: number, reason: string) => void} close
 * @property {(client: Client) => void} save persists the client's attachment
 * @property {(id: string) => number} [lastPing] last keepalive answered for the socket, 0 when unknown
 */

/** @param {unknown} value @param {number} maxLength */
export function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(UNSAFE_WHITESPACE, ' ').trim().slice(0, maxLength).trim();
}

export class CallersCore {
  /** @param {Port} port @param {() => number} [now] */
  constructor(port, now = Date.now) {
    this.port = port;
    this.now = now;
    /** @type {Map<string, Client>} */
    this.clients = new Map();
  }

  /** Re-adds a client after the host woke from hibernation. @param {Client} client */
  restore(client) {
    this.clients.set(client.id, client);
  }

  /** A new socket: it can browse immediately and is listed only once it says it is available. @param {string} id @param {string} [city] */
  join(id, city) {
    const now = this.now();
    /** @type {Client} */
    const client = { id, name: '', topic: '', city: cleanText(city, MAX_CITY_LENGTH), available: false, since: 0, peer: null, out: null, declined: null, seenAt: now };
    this.clients.set(id, client);
    this.port.save(client);
    this.send(id, { t: OUT.WELCOME, id, now, callers: this.listed() });
  }

  /** @param {string} id @param {object} frame */
  send(id, frame) {
    this.port.send(id, JSON.stringify(frame));
  }

  /** @param {Client} client */
  isFresh(client) {
    return Math.max(client.seenAt, this.port.lastPing?.(client.id) ?? 0) > this.now() - STALE_AFTER_MS;
  }

  /** @param {Client} client */
  card(client) {
    return { id: client.id, name: client.name, topic: client.topic, city: client.city, since: client.since };
  }

  /** Everyone available right now, most recent first. */
  listed() {
    return [...this.clients.values()]
      .filter((client) => client.available && this.isFresh(client))
      .sort((a, b) => b.since - a.since)
      .slice(0, MAX_LISTED_CALLERS)
      .map((client) => this.card(client));
  }

  /** Sends the current list to everyone still in the lobby; people in a call are not disturbed. */
  broadcast() {
    const frame = JSON.stringify({ t: OUT.CALLERS, now: this.now(), callers: this.listed() });
    for (const client of this.clients.values()) {
      if (!client.peer) this.port.send(client.id, frame);
    }
  }

  /** @param {Client} client */
  sendMe(client) {
    this.send(client.id, { t: OUT.ME, name: client.name, topic: client.topic, available: client.available });
  }

  /** Clients whose waiting invitation targets `id`. @param {string} id */
  invitersOf(id) {
    return [...this.clients.values()].filter((client) => client.out?.to === id);
  }

  /**
   * Ends a waiting invitation and tells both sides why.
   * @param {Client} inviter @param {string} outcome one of OUTCOME
   */
  closeInvite(inviter, outcome) {
    const invite = inviter.out;
    if (!invite) return;
    inviter.out = null;
    if (outcome === OUTCOME.DECLINED) inviter.declined = { by: invite.to, until: this.now() + REINVITE_COOLDOWN_MS };
    this.port.save(inviter);
    this.send(inviter.id, { t: OUT.OUTGOING, invite: { id: invite.id, to: invite.to, status: outcome } });
    this.send(invite.to, { t: OUT.INVITE_GONE, id: invite.id, reason: outcome });
  }

  /**
   * Handles one parsed frame from a client. Returns false for a frame the host should treat as abuse.
   * @param {string} id @param {any} frame
   */
  receive(id, frame) {
    const client = this.clients.get(id);
    if (!client || !frame || typeof frame !== 'object') return false;
    client.seenAt = this.now();
    switch (frame.t) {
      case IN.AVAILABLE: return this.goAvailable(client, frame);
      case IN.UNAVAILABLE: return this.goUnavailable(client);
      case IN.INVITE: return this.invite(client, frame);
      case IN.CANCEL: return this.closeInvite(client, OUTCOME.CANCELLED) ?? true;
      case IN.RESPOND: return this.respond(client, frame);
      case IN.MESSAGE: return this.relay(client, frame);
      case IN.HANGUP: return this.drop(id, true) ?? true;
      default: return false;
    }
  }

  /** @param {Client} client @param {string} code */
  reject(client, code) {
    this.send(client.id, { t: OUT.ERROR, code });
    return true;
  }

  /** @param {Client} client @param {{name?: unknown, topic?: unknown}} frame */
  goAvailable(client, frame) {
    if (client.peer) return this.reject(client, CALLERS_ERROR.IN_CALL);
    const name = cleanText(frame.name, MAX_NAME_LENGTH);
    const topic = cleanText(frame.topic, MAX_TOPIC_LENGTH);
    if (!name) return this.reject(client, CALLERS_ERROR.NAME_REQUIRED);
    if (!topic) return this.reject(client, CALLERS_ERROR.TOPIC_REQUIRED);
    Object.assign(client, { name, topic, available: true, since: this.now() });
    this.port.save(client);
    this.sendMe(client);
    this.broadcast();
    return true;
  }

  /** @param {Client} client */
  goUnavailable(client) {
    if (!client.available) return true;
    client.available = false;
    this.port.save(client);
    for (const inviter of this.invitersOf(client.id)) this.closeInvite(inviter, OUTCOME.LEFT);
    this.sendMe(client);
    this.broadcast();
    return true;
  }

  /** @param {Client} client @param {{to?: unknown, name?: unknown}} frame */
  invite(client, frame) {
    const now = this.now();
    const name = cleanText(frame.name, MAX_NAME_LENGTH);
    if (!name) return this.reject(client, CALLERS_ERROR.NAME_REQUIRED);
    if (frame.to === client.id) return this.reject(client, CALLERS_ERROR.SELF);
    if (client.peer) return this.reject(client, CALLERS_ERROR.IN_CALL);
    if (client.out) return this.reject(client, CALLERS_ERROR.INVITE_PENDING);
    const target = typeof frame.to === 'string' ? this.clients.get(frame.to) : undefined;
    if (!target || !target.available || !this.isFresh(target)) return this.reject(client, CALLERS_ERROR.UNAVAILABLE);
    if (target.peer) return this.reject(client, CALLERS_ERROR.BUSY);
    if (client.declined?.by === target.id && client.declined.until > now) return this.reject(client, CALLERS_ERROR.COOLDOWN);

    client.name = name;
    // Both people chose each other: the invitation already waiting for us is the second yes
    if (target.out?.to === client.id) return this.match(target, client);
    if (this.invitersOf(target.id).length >= MAX_INCOMING_INVITES) return this.reject(client, CALLERS_ERROR.BUSY);

    client.out = { id: crypto.randomUUID(), to: target.id, at: now };
    this.port.save(client);
    const expiresAt = now + INVITE_TTL_MS;
    this.send(client.id, { t: OUT.OUTGOING, now, invite: { id: client.out.id, to: target.id, status: OUTCOME.PENDING, expiresAt } });
    this.send(target.id, { t: OUT.INVITED, now, invite: { id: client.out.id, from: this.card(client), expiresAt } });
    return true;
  }

  /** @param {Client} client @param {{invite?: unknown, accept?: unknown}} frame */
  respond(client, frame) {
    if (typeof frame.accept !== 'boolean') return false;
    const inviter = this.invitersOf(client.id).find((candidate) => candidate.out?.id === frame.invite);
    if (!inviter || inviter.out.at <= this.now() - INVITE_TTL_MS) return this.reject(client, CALLERS_ERROR.GONE);
    if (!frame.accept) return this.closeInvite(inviter, OUTCOME.DECLINED) ?? true;
    if (client.peer || inviter.peer) return this.reject(client, CALLERS_ERROR.BUSY);
    return this.match(inviter, client);
  }

  /**
   * Both sides have said yes: pair them exclusively, clear every other invitation touching either,
   * and take both off the list. No media is involved here; each side still chooses to unmute in the call.
   * @param {Client} inviter creates the WebRTC offer @param {Client} invitee
   */
  match(inviter, invitee) {
    const pair = [inviter, invitee];
    inviter.out = null;
    for (const client of pair) {
      if (client.out) this.closeInvite(client, OUTCOME.CANCELLED);
      for (const other of this.invitersOf(client.id)) this.closeInvite(other, OUTCOME.BUSY);
    }
    inviter.peer = invitee.id;
    invitee.peer = inviter.id;
    for (const client of pair) {
      client.available = false;
      this.port.save(client);
    }
    const person = (/** @type {Client} */ client) => ({ name: client.name, city: client.city, topic: client.topic });
    this.send(inviter.id, { t: OUT.MATCH, person: person(invitee), initiator: true });
    this.send(invitee.id, { t: OUT.MATCH, person: person(inviter), initiator: false });
    this.broadcast();
    return true;
  }

  /** Relays one message to the other side of the call. Messages outside a call are dropped. @param {Client} client @param {{type?: unknown, payload?: unknown}} frame */
  relay(client, frame) {
    if (typeof frame.type !== 'string' || !frame.type || frame.type.length > MAX_TYPE_LENGTH) return false;
    if (!client.peer) return true;
    // Rebuilt rather than forwarded so the peer only ever receives the three known fields
    this.send(client.peer, { t: OUT.MESSAGE, type: frame.type, payload: frame.payload ?? null });
    return true;
  }

  /**
   * Removes a client: its socket closed, it hung up, or it went stale. Its invitations end, and the
   * other side of its call is told once and disconnected, since one socket is one call.
   * @param {string} id @param {boolean} [closeSocket] also close the client's own socket
   */
  drop(id, closeSocket = false) {
    const client = this.clients.get(id);
    if (!client) return;
    this.clients.delete(id);
    this.closeInvite(client, OUTCOME.CANCELLED);
    for (const inviter of this.invitersOf(id)) this.closeInvite(inviter, OUTCOME.LEFT);
    if (closeSocket) this.port.close(id, CLOSE_NORMAL, REASON_CALL_ENDED);

    const peer = client.peer ? this.clients.get(client.peer) : undefined;
    if (peer?.peer === id) {
      this.clients.delete(peer.id);
      this.send(peer.id, { t: OUT.LEFT });
      this.port.close(peer.id, CLOSE_NORMAL, REASON_CALL_ENDED);
    }
    if (client.available) this.broadcast();
  }

  /** Periodic upkeep: lapses old invitations and removes clients that silently vanished. */
  sweep() {
    const now = this.now();
    for (const client of [...this.clients.values()]) {
      if (!this.clients.has(client.id)) continue;
      if (!this.isFresh(client)) {
        this.drop(client.id);
        this.port.close(client.id, CLOSE_NORMAL, REASON_STALE);
        continue;
      }
      if (client.out && client.out.at <= now - INVITE_TTL_MS) this.closeInvite(client, OUTCOME.EXPIRED);
    }
  }

  /** When the host should next call sweep(), or null while nothing can lapse. @returns {number|null} */
  nextSweepAt() {
    let next = null;
    for (const client of this.clients.values()) {
      if (!client.available && !client.out && !client.peer) continue;
      const due = client.out ? client.out.at + INVITE_TTL_MS : Infinity;
      next = Math.min(next ?? Infinity, due, this.now() + SWEEP_INTERVAL_MS);
    }
    return next;
  }
}

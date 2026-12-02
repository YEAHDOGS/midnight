// Simulated Live Callers for the demo: the same client interface as src/callers/live.js, driven only by
// timers and the fixtures beside this file. It never opens a connection and shares no state with live.
import FIXTURES from './demo-callers.json';
import { INVITE_PENDING, NOTICE_MS, STATUS, emptyState } from './live.js';

const DEMO_SELF_ID = 'sim-you';
/** How many simulated callers are listed at once; the rest wait to rotate in. */
const LISTED_COUNT = 6;
const INVITE_TTL_MS = 30000;
/** The list changes this often: someone leaves and someone else goes live. */
const ROTATE_MIN_MS = 6000;
const ROTATE_MAX_MS = 11000;
/** How long a simulated caller takes to answer the visitor's invitation. */
const ANSWER_MIN_MS = 1800;
const ANSWER_MAX_MS = 4200;
const ACCEPT_CHANCE = 0.75;
/** How long after going live (or after an invitation ends) a simulated caller invites the visitor. */
const INCOMING_MIN_MS = 4000;
const INCOMING_MAX_MS = 9000;
/** Simulated callers have been live for up to this long when the list opens. */
const MAX_BACKDATE_MS = 9 * 60000;
const OUTCOME_DECLINED = 'declined';
const OUTCOME_CANCELLED = 'cancelled';
const ERROR_NAME_REQUIRED = 'name-required';
const ERROR_TOPIC_REQUIRED = 'topic-required';

/** A session that goes nowhere: in the demo the conversation itself is simulated by Chat. */
function inertSession() {
  return { initiator: true, send: () => true, subscribe: () => () => {}, close: () => {} };
}

/**
 * @param {{onMatched: (match: {person: {name: string, city: string, topic: string}, session: any}) => void, random?: () => number}} options
 * @returns {import('./live.js').CallersClient}
 */
export function createDemoCallers({ onMatched, random = Math.random }) {
  let state = { ...emptyState(), status: STATUS.ONLINE, me: { id: DEMO_SELF_ID, topic: '', available: false } };
  /** @type {Set<(state: import('./live.js').CallersState) => void>} */
  const subscribers = new Set();
  /** Every pending timer, so destroy() leaves nothing running. @type {Set<ReturnType<typeof setTimeout>>} */
  const timers = new Set();
  /** Timers that belong to the current outgoing and incoming invitation. */
  let answerTimer;
  let incomingTimer;
  let matched = false;

  const between = (/** @type {number} */ min, /** @type {number} */ max) => min + random() * (max - min);
  /** @param {() => void} run @param {number} ms */
  const later = (run, ms) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
    return timer;
  };
  /** @param {ReturnType<typeof setTimeout>|undefined} timer */
  const cancel = (timer) => {
    clearTimeout(timer);
    timers.delete(timer);
  };
  /** @param {Partial<import('./live.js').CallersState>} patch */
  const update = (patch) => {
    state = { ...state, ...patch };
    for (const callback of [...subscribers]) callback(state);
  };
  /** @param {string} code */
  const showError = (code) => {
    update({ error: code });
    later(() => update({ error: null }), NOTICE_MS);
  };

  const pool = FIXTURES.map((caller) => ({ ...caller, since: 0 }));
  /** Simulated callers not listed right now, next to rotate in first. */
  const bench = pool.splice(LISTED_COUNT);
  update({ callers: pool.map((caller) => ({ ...caller, since: Date.now() - random() * MAX_BACKDATE_MS })).sort((a, b) => b.since - a.since) });

  /** @param {import('./live.js').Caller} caller */
  const match = (caller) => {
    matched = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    update({ me: { ...state.me, available: false }, incoming: [], outgoing: null });
    onMatched({ person: { name: caller.name, city: caller.city, topic: caller.topic }, session: inertSession() });
  };

  /** Someone the visitor is not already dealing with leaves, and a benched caller goes live. */
  const rotate = () => {
    const engaged = [state.outgoing?.to, ...state.incoming.map((invite) => invite.from.id)];
    const leaving = state.callers.filter((caller) => !engaged.includes(caller.id)).at(-1);
    const arriving = bench.shift();
    if (leaving && arriving) {
      bench.push(leaving);
      update({ callers: [{ ...arriving, since: Date.now() }, ...state.callers.filter((caller) => caller !== leaving)] });
    }
    later(rotate, between(ROTATE_MIN_MS, ROTATE_MAX_MS));
  };
  later(rotate, between(ROTATE_MIN_MS, ROTATE_MAX_MS));

  /** While the visitor is available and nobody is waiting, a simulated caller invites them. */
  const scheduleIncoming = () => {
    cancel(incomingTimer);
    incomingTimer = later(() => {
      if (!state.me.available || state.incoming.length > 0 || state.callers.length === 0) return;
      const from = state.callers[Math.floor(random() * state.callers.length)];
      const invite = { id: `sim-invite-${Date.now()}`, from, sentAt: Date.now(), expiresAt: Date.now() + INVITE_TTL_MS };
      update({ incoming: [invite] });
      incomingTimer = later(() => {
        update({ incoming: state.incoming.filter((waiting) => waiting.id !== invite.id) });
        scheduleIncoming();
      }, INVITE_TTL_MS);
    }, between(INCOMING_MIN_MS, INCOMING_MAX_MS));
  };

  /** @param {string} status how the visitor's invitation ended */
  const finishOutgoing = (status) => {
    if (!state.outgoing) return;
    cancel(answerTimer);
    update({ outgoing: { id: state.outgoing.id, to: state.outgoing.to, status } });
    answerTimer = later(() => update({ outgoing: null }), NOTICE_MS);
  };

  return {
    subscribe(callback) {
      subscribers.add(callback);
      callback(state);
      return () => subscribers.delete(callback);
    },
    goAvailable({ name, topic }) {
      if (matched) return;
      if (!name.trim()) return showError(ERROR_NAME_REQUIRED);
      if (!topic.trim()) return showError(ERROR_TOPIC_REQUIRED);
      update({ me: { ...state.me, topic: topic.trim(), available: true } });
      scheduleIncoming();
    },
    goUnavailable() {
      cancel(incomingTimer);
      update({ me: { ...state.me, available: false }, incoming: [] });
    },
    invite(callerId, name) {
      if (matched || state.outgoing?.status === INVITE_PENDING) return;
      if (!name.trim()) return showError(ERROR_NAME_REQUIRED);
      const caller = state.callers.find((candidate) => candidate.id === callerId);
      if (!caller) return;
      cancel(answerTimer);
      update({ outgoing: { id: `sim-out-${Date.now()}`, to: callerId, status: INVITE_PENDING, sentAt: Date.now(), expiresAt: Date.now() + INVITE_TTL_MS } });
      const accepts = random() < ACCEPT_CHANCE;
      answerTimer = later(() => (accepts ? match(caller) : finishOutgoing(OUTCOME_DECLINED)), between(ANSWER_MIN_MS, ANSWER_MAX_MS));
    },
    cancelInvite() {
      if (state.outgoing?.status === INVITE_PENDING) finishOutgoing(OUTCOME_CANCELLED);
    },
    respond(inviteId, accept) {
      const invite = state.incoming.find((waiting) => waiting.id === inviteId);
      if (!invite || matched) return;
      if (accept) return match(invite.from);
      update({ incoming: state.incoming.filter((waiting) => waiting !== invite) });
      scheduleIncoming();
    },
    destroy() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      subscribers.clear();
    },
  };
}

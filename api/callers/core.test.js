import { beforeEach, describe, expect, it } from 'vitest';
import { CALLERS_ERROR, CallersCore, INVITE_TTL_MS, MAX_INCOMING_INVITES, MAX_NAME_LENGTH, MAX_TOPIC_LENGTH, OUTCOME, REINVITE_COOLDOWN_MS, STALE_AFTER_MS, SWEEP_INTERVAL_MS } from './core.js';

const START = 1_000_000;
const TOPIC = 'Night shift stories';

/** An in-memory host: records every frame per client and which sockets were closed. */
function createRoom() {
  let now = START;
  /** @type {Map<string, any[]>} */
  const inbox = new Map();
  const closed = new Set();
  const pings = new Map();
  const core = new CallersCore({
    send: (id, frame) => inbox.get(id)?.push(JSON.parse(frame)),
    close: (id) => closed.add(id),
    save: () => {},
    lastPing: (id) => pings.get(id) ?? 0,
  }, () => now);
  return {
    core,
    closed,
    advance: (ms) => { now += ms; },
    /** Marks a client as still answering keepalives. */
    ping: (id) => pings.set(id, now),
    join(id, city = '') {
      inbox.set(id, []);
      core.join(id, city);
      return id;
    },
    /** Frames received since the last call, optionally of one type. */
    take(id, type) {
      const frames = inbox.get(id).splice(0);
      return type ? frames.filter((frame) => frame.t === type) : frames;
    },
    last: (id, type) => inbox.get(id).findLast((frame) => frame.t === type),
    available: (id, name, topic = TOPIC) => core.receive(id, { t: 'available', name, topic }),
    invite: (from, to, name = from) => core.receive(from, { t: 'invite', to, name }),
    /** The id of the invitation `to` is currently being offered. */
    inviteId: (to) => inbox.get(to).findLast((frame) => frame.t === 'invited').invite.id,
  };
}

describe('CallersCore', () => {
  /** @type {ReturnType<typeof createRoom>} */
  let room;
  beforeEach(() => {
    room = createRoom();
    room.join('ada', 'Paris');
    room.join('bo', 'Tulsa');
  });

  it('lists only people who explicitly made themselves available, with a short topic', () => {
    expect(room.take('ada', 'welcome')[0]).toMatchObject({ id: 'ada', callers: [] });
    room.available('ada', '  Ada\n Lovelace ', `  ${TOPIC}  `);
    expect(room.last('bo', 'callers').callers).toEqual([{ id: 'ada', name: 'Ada Lovelace', topic: TOPIC, city: 'Paris', since: START }]);
    expect(room.last('ada', 'me')).toEqual({ t: 'me', name: 'Ada Lovelace', topic: TOPIC, available: true });
    // A newcomer sees the same list straight away
    room.join('cy');
    expect(room.last('cy', 'welcome').callers).toHaveLength(1);
  });

  it('requires a name and a topic, and caps both', () => {
    room.available('ada', '', TOPIC);
    expect(room.last('ada', 'error').code).toBe(CALLERS_ERROR.NAME_REQUIRED);
    room.available('ada', 'Ada', '   ');
    expect(room.last('ada', 'error').code).toBe(CALLERS_ERROR.TOPIC_REQUIRED);
    room.available('ada', 'n'.repeat(99), 't'.repeat(999));
    const [listed] = room.last('bo', 'callers').callers;
    expect(listed.name).toHaveLength(MAX_NAME_LENGTH);
    expect(listed.topic).toHaveLength(MAX_TOPIC_LENGTH);
  });

  it('removes a caller who leaves availability or disconnects', () => {
    room.available('ada', 'Ada');
    room.core.receive('ada', { t: 'unavailable' });
    expect(room.last('bo', 'callers').callers).toEqual([]);
    room.available('ada', 'Ada');
    room.core.drop('ada');
    expect(room.last('bo', 'callers').callers).toEqual([]);
  });

  it('removes stale presence: a caller whose connection silently died', () => {
    room.available('ada', 'Ada');
    room.advance(STALE_AFTER_MS - 1);
    room.ping('bo');
    room.core.sweep();
    expect(room.closed.has('ada')).toBe(false);
    room.advance(2);
    // Hidden from lists and uninvitable even before the sweep runs
    room.join('cy');
    expect(room.last('cy', 'welcome').callers).toEqual([]);
    room.invite('cy', 'ada');
    expect(room.last('cy', 'error').code).toBe(CALLERS_ERROR.UNAVAILABLE);
    room.core.sweep();
    expect(room.closed.has('ada')).toBe(true);
    expect(room.core.clients.has('ada')).toBe(false);
    // Bo kept answering keepalives and stays
    expect(room.core.clients.has('bo')).toBe(true);
  });

  it('keeps a caller who answers keepalives listed', () => {
    room.available('ada', 'Ada');
    room.advance(STALE_AFTER_MS * 3);
    room.ping('ada');
    room.core.sweep();
    expect(room.core.listed()).toHaveLength(1);
  });

  it('runs the two-client call flow: invite, accept, relay both ways, hang up', () => {
    room.available('ada', 'Ada');
    room.invite('bo', 'ada', 'Bo');
    expect(room.last('bo', 'outgoing').invite).toMatchObject({ to: 'ada', status: OUTCOME.PENDING, expiresAt: START + INVITE_TTL_MS });
    const invited = room.last('ada', 'invited').invite;
    expect(invited.from).toMatchObject({ id: 'bo', name: 'Bo', city: 'Tulsa' });
    // Nothing is connected until the invitee says yes
    expect(room.take('ada', 'match')).toEqual([]);
    room.core.receive('bo', { t: 'msg', type: 'chat', payload: 'early' });
    expect(room.take('ada', 'msg')).toEqual([]);

    room.core.receive('ada', { t: 'respond', invite: invited.id, accept: true });
    expect(room.last('bo', 'match')).toEqual({ t: 'match', person: { name: 'Ada', city: 'Paris', topic: TOPIC }, initiator: true });
    expect(room.last('ada', 'match')).toEqual({ t: 'match', person: { name: 'Bo', city: 'Tulsa', topic: '' }, initiator: false });
    // Both are off the list for everyone else
    room.join('cy');
    expect(room.last('cy', 'welcome').callers).toEqual([]);

    room.take('ada');
    room.take('bo');
    room.core.receive('bo', { t: 'msg', type: 'rtc-description', payload: { sdp: 'x' } });
    room.core.receive('ada', { t: 'msg', type: 'chat' });
    expect(room.take('ada')).toEqual([{ t: 'msg', type: 'rtc-description', payload: { sdp: 'x' } }]);
    expect(room.take('bo')).toEqual([{ t: 'msg', type: 'chat', payload: null }]);

    room.core.receive('ada', { t: 'hangup' });
    expect(room.take('bo')).toEqual([{ t: 'left' }]);
    expect([...room.closed].sort()).toEqual(['ada', 'bo']);
    expect(room.core.clients.size).toBe(1);
    expect(room.core.nextSweepAt()).toBeNull();
  });

  it('tells the remaining side once when the peer disconnects mid-call', () => {
    room.available('ada', 'Ada');
    room.invite('bo', 'ada');
    room.core.receive('ada', { t: 'respond', invite: room.inviteId('ada'), accept: true });
    room.take('ada');
    room.core.drop('bo');
    room.core.drop('bo');
    expect(room.take('ada')).toEqual([{ t: 'left' }]);
    expect(room.closed.has('ada')).toBe(true);
  });

  it('declines without connecting, then enforces a re-invite cooldown', () => {
    room.available('ada', 'Ada');
    room.invite('bo', 'ada');
    const id = room.inviteId('ada');
    room.core.receive('ada', { t: 'respond', invite: id, accept: false });
    expect(room.last('bo', 'outgoing').invite).toEqual({ id, to: 'ada', status: OUTCOME.DECLINED });
    expect(room.last('ada', 'invite-gone')).toEqual({ t: 'invite-gone', id, reason: OUTCOME.DECLINED });
    expect(room.take('bo', 'match')).toEqual([]);
    // Ada stays available for other people
    expect(room.core.listed()).toHaveLength(1);

    room.invite('bo', 'ada');
    expect(room.last('bo', 'error').code).toBe(CALLERS_ERROR.COOLDOWN);
    room.advance(REINVITE_COOLDOWN_MS + 1);
    room.ping('ada');
    room.invite('bo', 'ada');
    expect(room.last('bo', 'outgoing').invite.status).toBe(OUTCOME.PENDING);
  });

  it('lets the inviter cancel, and lapses an unanswered invitation', () => {
    room.available('ada', 'Ada');
    room.invite('bo', 'ada');
    const first = room.inviteId('ada');
    room.core.receive('bo', { t: 'cancel' });
    expect(room.last('ada', 'invite-gone')).toEqual({ t: 'invite-gone', id: first, reason: OUTCOME.CANCELLED });
    room.core.receive('ada', { t: 'respond', invite: first, accept: true });
    expect(room.last('ada', 'error').code).toBe(CALLERS_ERROR.GONE);

    room.invite('bo', 'ada');
    const second = room.inviteId('ada');
    expect(room.core.nextSweepAt()).toBe(START + SWEEP_INTERVAL_MS);
    room.advance(INVITE_TTL_MS);
    room.ping('ada');
    room.ping('bo');
    // Too late to accept even before the sweep
    room.core.receive('ada', { t: 'respond', invite: second, accept: true });
    expect(room.last('ada', 'error').code).toBe(CALLERS_ERROR.GONE);
    room.core.sweep();
    expect(room.last('bo', 'outgoing').invite.status).toBe(OUTCOME.EXPIRED);
    expect(room.last('ada', 'invite-gone').reason).toBe(OUTCOME.EXPIRED);
    expect(room.take('bo', 'match')).toEqual([]);
  });

  it('targets invitations: only the invitee can answer', () => {
    room.join('cy');
    room.available('ada', 'Ada');
    room.invite('bo', 'ada');
    expect(room.take('cy', 'invited')).toEqual([]);
    room.core.receive('cy', { t: 'respond', invite: room.inviteId('ada'), accept: true });
    expect(room.last('cy', 'error').code).toBe(CALLERS_ERROR.GONE);
    expect(room.take('bo', 'match')).toEqual([]);
  });

  it('pairs exclusively: accepting one invitation turns the others away', () => {
    room.join('cy');
    room.join('di');
    room.available('ada', 'Ada');
    room.available('di', 'Di');
    room.invite('bo', 'ada');
    room.invite('cy', 'ada');
    // Ada had her own invitation out to Di when she accepted Bo
    room.invite('ada', 'di');
    const [fromBo] = room.take('ada', 'invited');
    room.core.receive('ada', { t: 'respond', invite: fromBo.invite.id, accept: true });

    expect(room.last('cy', 'outgoing').invite.status).toBe(OUTCOME.BUSY);
    expect(room.last('di', 'invite-gone').reason).toBe(OUTCOME.CANCELLED);
    expect(room.take('cy', 'match')).toEqual([]);
    room.invite('cy', 'ada');
    expect(room.last('cy', 'error').code).toBe(CALLERS_ERROR.UNAVAILABLE);
    room.available('ada', 'Ada');
    expect(room.last('ada', 'error').code).toBe(CALLERS_ERROR.IN_CALL);
    // People in a call get no lobby traffic
    room.take('ada');
    room.available('cy', 'Cy');
    expect(room.take('ada')).toEqual([]);
  });

  it('rejects inviting yourself, a second pending invitation, and a full inbox', () => {
    room.join('cy');
    room.available('ada', 'Ada');
    room.available('cy', 'Cy');
    room.invite('ada', 'ada');
    expect(room.last('ada', 'error').code).toBe(CALLERS_ERROR.SELF);
    room.invite('bo', 'ada', '');
    expect(room.last('bo', 'error').code).toBe(CALLERS_ERROR.NAME_REQUIRED);
    room.invite('bo', 'ada');
    room.invite('bo', 'cy');
    expect(room.last('bo', 'error').code).toBe(CALLERS_ERROR.INVITE_PENDING);

    for (let index = 1; index < MAX_INCOMING_INVITES; index += 1) room.invite(room.join(`fan${index}`), 'ada');
    room.invite(room.join('late'), 'ada');
    expect(room.last('late', 'error').code).toBe(CALLERS_ERROR.BUSY);
  });

  it('treats two people inviting each other as mutual consent', () => {
    room.available('ada', 'Ada');
    room.available('bo', 'Bo');
    room.invite('ada', 'bo', 'Ada');
    room.invite('bo', 'ada', 'Bo');
    expect(room.last('ada', 'match')).toMatchObject({ initiator: true, person: { name: 'Bo' } });
    expect(room.last('bo', 'match')).toMatchObject({ initiator: false, person: { name: 'Ada' } });
  });

  it('ends invitations when either side goes away', () => {
    room.available('ada', 'Ada');
    room.invite('bo', 'ada');
    room.core.receive('ada', { t: 'unavailable' });
    expect(room.last('bo', 'outgoing').invite.status).toBe(OUTCOME.LEFT);

    room.available('ada', 'Ada');
    room.invite('bo', 'ada');
    room.core.drop('bo');
    expect(room.last('ada', 'invite-gone').reason).toBe(OUTCOME.CANCELLED);
    expect(room.core.nextSweepAt()).toBe(START + SWEEP_INTERVAL_MS);
  });

  it('flags malformed frames for the host to evict', () => {
    expect(room.core.receive('ada', { t: 'nope' })).toBe(false);
    expect(room.core.receive('ada', null)).toBe(false);
    expect(room.core.receive('ada', { t: 'msg', type: '' })).toBe(false);
    expect(room.core.receive('ada', { t: 'respond', invite: 'x' })).toBe(false);
    expect(room.core.receive('ghost', { t: 'cancel' })).toBe(false);
  });
});

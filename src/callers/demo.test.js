import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoCallers } from './demo.js';

const LONG_ENOUGH_MS = 60_000;
const ALWAYS_ACCEPTS = () => 0;
const ALWAYS_DECLINES = () => 0.99;

describe('demo callers', () => {
  /** @type {Array<{destroy: () => void}>} */
  let opened = [];
  /** @param {() => number} random */
  function open(random) {
    const tab = { /** @type {any} */ state: null, /** @type {any[]} */ matches: [] };
    const client = createDemoCallers({ onMatched: (match) => tab.matches.push(match), random });
    client.subscribe((state) => { tab.state = state; });
    opened.push(client);
    return { ...tab, client, get state() { return tab.state; }, matches: tab.matches };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    // The demo must never reach the network: any attempt fails the test
    vi.stubGlobal('WebSocket', class { constructor() { throw new Error('demo opened a WebSocket'); } });
    vi.stubGlobal('fetch', () => { throw new Error('demo called fetch'); });
  });
  afterEach(() => {
    for (const client of opened.splice(0)) client.destroy();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('lists simulated callers with topics and keeps the list moving', () => {
    const tab = open(ALWAYS_ACCEPTS);
    expect(tab.state.status).toBe('online');
    const before = tab.state.callers.map((caller) => caller.id);
    expect(before.length).toBeGreaterThan(0);
    expect(tab.state.callers.every((caller) => caller.id.startsWith('sim-') && caller.topic && caller.name)).toBe(true);
    vi.advanceTimersByTime(LONG_ENOUGH_MS);
    expect(tab.state.callers.map((caller) => caller.id)).not.toEqual(before);
    expect(tab.state.callers).toHaveLength(before.length);
  });

  it('matches only after the simulated caller accepts the invitation', () => {
    const tab = open(ALWAYS_ACCEPTS);
    const [caller] = tab.state.callers;
    tab.client.invite(caller.id, 'Guest');
    expect(tab.state.outgoing).toMatchObject({ to: caller.id, status: 'pending' });
    expect(tab.matches).toEqual([]);
    vi.advanceTimersByTime(LONG_ENOUGH_MS);
    expect(tab.matches).toHaveLength(1);
    expect(tab.matches[0].person).toEqual({ name: caller.name, city: caller.city, topic: caller.topic });
    expect(tab.matches[0].session.send('chat', {})).toBe(true);
    expect(tab.state.outgoing).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows a decline, lets the visitor cancel, and requires a name', () => {
    const tab = open(ALWAYS_DECLINES);
    const [caller] = tab.state.callers;
    tab.client.invite(caller.id, '  ');
    expect(tab.state.error).toBe('name-required');
    expect(tab.state.outgoing).toBeNull();
    tab.client.invite(caller.id, 'Guest');
    tab.client.cancelInvite();
    expect(tab.state.outgoing.status).toBe('cancelled');
    tab.client.invite(caller.id, 'Guest');
    vi.advanceTimersByTime(5000);
    expect(tab.state.outgoing.status).toBe('declined');
    expect(tab.matches).toEqual([]);
  });

  it('sends a simulated invitation only while the visitor is live, and honours the answer', () => {
    const tab = open(ALWAYS_ACCEPTS);
    vi.advanceTimersByTime(LONG_ENOUGH_MS);
    expect(tab.state.incoming).toEqual([]);

    tab.client.goAvailable({ name: 'Guest', topic: '' });
    expect(tab.state.error).toBe('topic-required');
    tab.client.goAvailable({ name: 'Guest', topic: 'Anything' });
    expect(tab.state.me).toMatchObject({ available: true, topic: 'Anything' });
    vi.advanceTimersByTime(10_000);
    const [invite] = tab.state.incoming;
    expect(invite.from.id).toMatch(/^sim-/);
    tab.client.respond(invite.id, false);
    expect(tab.state.incoming).toEqual([]);
    expect(tab.matches).toEqual([]);

    vi.advanceTimersByTime(10_000);
    tab.client.respond(tab.state.incoming[0].id, true);
    expect(tab.matches).toHaveLength(1);
    expect(tab.state.me.available).toBe(false);
  });

  it('stops inviting when the visitor leaves availability, and leaves no timers after destroy', () => {
    const tab = open(ALWAYS_ACCEPTS);
    tab.client.goAvailable({ name: 'Guest', topic: 'Anything' });
    tab.client.goUnavailable();
    vi.advanceTimersByTime(LONG_ENOUGH_MS);
    expect(tab.state.incoming).toEqual([]);
    tab.client.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});

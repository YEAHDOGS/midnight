// End-to-end check of src/callers/live.js against a running Worker. Skipped unless CALLERS_ORIGIN is set:
//   npm run cloudflare:dev          (another terminal, after npm run build)
//   CALLERS_ORIGIN=http://127.0.0.1:8787 npx vitest run api/callers/callers.e2e.test.js
// Every test shares the one room, so callers are found by unique names rather than by list size.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

const CALLERS_ORIGIN = process.env.CALLERS_ORIGIN;
const WAIT_TIMEOUT_MS = 4000;
const SETTLE_MS = 300;
const SUFFIX_LENGTH = 8;
const TOPIC = 'Night shift stories';

const unique = (/** @type {string} */ name) => `${name}-${crypto.randomUUID().slice(0, SUFFIX_LENGTH)}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

describe.skipIf(!CALLERS_ORIGIN)('live callers', () => {
  /** @type {typeof import('../../src/callers/live.js')} */
  let live;
  /** Everything opened by a test, closed after it. @type {Array<() => void>} */
  let cleanups = [];

  beforeAll(async () => {
    globalThis.location = new URL(CALLERS_ORIGIN);
    live = await import('../../src/callers/live.js');
  });
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    await settle();
  });

  /** One browser tab: a callers client, its latest state, and the match it was handed. */
  function openClient() {
    const tab = { /** @type {import('../../src/callers/live.js').CallersState} */ state: live.emptyState(), /** @type {any} */ match: null, /** @type {import('../../src/callers/live.js').CallersClient} */ client: /** @type {any} */ (null) };
    tab.client = live.createLiveCallers({ onMatched: (match) => { tab.match = match; cleanups.push(() => match.session.close()); } });
    tab.client.subscribe((state) => { tab.state = state; });
    cleanups.push(() => tab.client.destroy());
    return tab;
  }

  /** Polls until `check` returns something truthy. @template T @param {() => T} check @returns {Promise<T>} */
  async function until(check) {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const value = check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting for: ${check}`);
  }

  /** @param {ReturnType<typeof openClient>} tab @param {string} name */
  const sees = (tab, name) => tab.state.callers.find((caller) => caller.name === name);
  /** Resolves with the next event of a session. @param {any} session */
  const nextEvent = (session) => new Promise((resolve) => {
    const unsubscribe = session.subscribe((/** @type {any} */ event) => {
      queueMicrotask(() => unsubscribe());
      resolve(event);
    });
  });

  it('lists a caller only while they are available, and never to themselves', async () => {
    const [ada, bo] = [openClient(), openClient()];
    const name = unique('Ada');
    await until(() => ada.state.status === 'online' && bo.state.status === 'online');
    expect(sees(bo, name)).toBeUndefined();

    ada.client.goAvailable({ name, topic: TOPIC });
    const listed = await until(() => sees(bo, name));
    expect(listed).toMatchObject({ name, topic: TOPIC });
    expect(typeof listed.city).toBe('string');
    await until(() => ada.state.me.available);
    expect(sees(ada, name)).toBeUndefined();

    ada.client.goUnavailable();
    await until(() => !sees(bo, name));
    expect(ada.state.me.available).toBe(false);
  });

  it('removes presence the moment a caller disconnects', async () => {
    const [ada, bo] = [openClient(), openClient()];
    const name = unique('Ada');
    await until(() => ada.state.status === 'online' && bo.state.status === 'online');
    ada.client.goAvailable({ name, topic: TOPIC });
    await until(() => sees(bo, name));
    ada.client.destroy();
    await until(() => !sees(bo, name));
  });

  it('connects two clients only after invite and accept, relays both ways, and cleans up on hang up', async () => {
    const [ada, bo, cy] = [openClient(), openClient(), openClient()];
    const [adaName, boName] = [unique('Ada'), unique('Bo')];
    await until(() => [ada, bo, cy].every((tab) => tab.state.status === 'online'));
    ada.client.goAvailable({ name: adaName, topic: TOPIC });

    const target = await until(() => sees(bo, adaName));
    bo.client.invite(target.id, boName);
    const invite = await until(() => ada.state.incoming[0]);
    expect(invite.from).toMatchObject({ id: bo.state.me.id, name: boName });
    expect(bo.state.outgoing).toMatchObject({ status: 'pending', to: target.id });
    // An invitation alone connects nobody, and the bystander is told nothing about it
    await settle();
    expect(ada.match).toBeNull();
    expect(bo.match).toBeNull();
    expect(cy.state.incoming).toEqual([]);

    ada.client.respond(invite.id, true);
    await until(() => ada.match && bo.match);
    expect(bo.match.person).toMatchObject({ name: adaName, topic: TOPIC });
    expect(ada.match.person).toMatchObject({ name: boName });
    expect(bo.match.session.initiator).toBe(true);
    expect(ada.match.session.initiator).toBe(false);
    // Both left the list and their lobby state is cleared
    await until(() => !sees(cy, adaName));
    expect(ada.state).toMatchObject({ incoming: [], outgoing: null, me: { available: false } });
    expect(bo.state.outgoing).toBeNull();

    expect(bo.match.session.send('rtc-description', { description: { type: 'offer', sdp: 'x' } })).toBe(true);
    expect(await nextEvent(ada.match.session)).toEqual({ type: 'rtc-description', payload: { description: { type: 'offer', sdp: 'x' } } });
    // Sent before anyone subscribes: held, then delivered in order to the first subscriber
    ada.match.session.send('chat', { text: 'hi' });
    ada.match.session.send('typing');
    await settle();
    const received = [];
    bo.match.session.subscribe((/** @type {any} */ event) => received.push(event));
    expect(received).toEqual([{ type: 'chat', payload: { text: 'hi' } }, { type: 'typing', payload: null }]);

    // Leaving the callers screen (the shell swaps to Chat) must not hang up the call
    ada.client.destroy();
    bo.client.destroy();
    bo.match.session.send('chat', { text: 'still here' });
    expect(await nextEvent(ada.match.session)).toEqual({ type: 'chat', payload: { text: 'still here' } });

    const ended = [];
    ada.match.session.subscribe((/** @type {any} */ event) => ended.push(event));
    bo.match.session.close();
    await until(() => ended.length > 0);
    await settle();
    expect(ended).toEqual([{ type: 'peer-left', payload: null }]);
    expect(ada.match.session.send('chat', 'anyone?')).toBe(false);
    expect(bo.match.session.send('chat', 'anyone?')).toBe(false);
  });

  it('tells the remaining side when the peer vanishes without hanging up', async () => {
    const [ada, bo] = [openClient(), openClient()];
    const name = unique('Ada');
    await until(() => ada.state.status === 'online' && bo.state.status === 'online');
    ada.client.goAvailable({ name, topic: TOPIC });
    bo.client.invite((await until(() => sees(bo, name))).id, unique('Bo'));
    ada.client.respond((await until(() => ada.state.incoming[0])).id, true);
    await until(() => ada.match && bo.match);
    const socketClosed = nextEvent(bo.match.session);
    // The session contract has no way to drop a socket rudely; closing is the closest a tab close gets
    ada.match.session.close();
    expect(await socketClosed).toEqual({ type: 'peer-left', payload: null });
  });

  it('declines without connecting and tells the inviter', async () => {
    const [ada, bo] = [openClient(), openClient()];
    const name = unique('Ada');
    await until(() => ada.state.status === 'online' && bo.state.status === 'online');
    ada.client.goAvailable({ name, topic: TOPIC });
    const target = await until(() => sees(bo, name));
    bo.client.invite(target.id, unique('Bo'));
    ada.client.respond((await until(() => ada.state.incoming[0])).id, false);
    await until(() => bo.state.outgoing?.status === 'declined');
    expect(ada.state.incoming).toEqual([]);
    expect(bo.match).toBeNull();
    // Ada stays listed for others, and Bo cannot pester her
    expect(sees(bo, name)).toBeDefined();
    bo.client.invite(target.id, 'Bo');
    await until(() => bo.state.error === 'cooldown');
  });

  it('withdraws an invitation when the inviter cancels or leaves', async () => {
    const [ada, bo] = [openClient(), openClient()];
    const name = unique('Ada');
    await until(() => ada.state.status === 'online' && bo.state.status === 'online');
    ada.client.goAvailable({ name, topic: TOPIC });
    const target = await until(() => sees(bo, name));

    bo.client.invite(target.id, unique('Bo'));
    await until(() => ada.state.incoming.length === 1);
    bo.client.cancelInvite();
    await until(() => ada.state.incoming.length === 0);
    expect(bo.state.outgoing?.status).toBe('cancelled');

    const cy = openClient();
    await until(() => sees(cy, name));
    cy.client.invite(target.id, unique('Cy'));
    await until(() => ada.state.incoming.length === 1);
    cy.client.destroy();
    await until(() => ada.state.incoming.length === 0);
    expect(ada.match).toBeNull();
  });

  it('pairs exclusively: a second inviter is turned away once the call starts', async () => {
    const [ada, bo, cy] = [openClient(), openClient(), openClient()];
    const name = unique('Ada');
    await until(() => [ada, bo, cy].every((tab) => tab.state.status === 'online'));
    ada.client.goAvailable({ name, topic: TOPIC });
    const target = await until(() => sees(bo, name));
    await until(() => sees(cy, name));
    bo.client.invite(target.id, unique('Bo'));
    await until(() => ada.state.incoming.length === 1);
    cy.client.invite(target.id, unique('Cy'));
    await until(() => ada.state.incoming.length === 2);

    ada.client.respond(ada.state.incoming[0].id, true);
    await until(() => ada.match && bo.match);
    await until(() => cy.state.outgoing?.status === 'busy');
    expect(cy.match).toBeNull();
    cy.client.invite(target.id, 'Cy');
    await until(() => cy.state.error === 'unavailable');
  });
});

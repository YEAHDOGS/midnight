// End-to-end check of src/live.js against a running Worker. Skipped unless LIVE_ORIGIN is set:
//   npm run cloudflare:dev          (another terminal, after npm run build)
//   LIVE_ORIGIN=http://127.0.0.1:8787 npx vitest run api/test/live.e2e.test.js
import { beforeAll, describe, expect, it } from 'vitest';
import { MAX_VOICE_CHUNKS, VOICE_CHUNK_CHARS } from '../../src/chat/protocol.js';

const LIVE_ORIGIN = process.env.LIVE_ORIGIN;
const SETTLE_MS = 400;
const MODE_SUFFIX_LENGTH = 8;
const PARIS = { city: 'Paris', country: 'FR', scope: 'city' };

/** A mode no other test uses, so tests sharing the one lobby cannot pair with each other. */
const uniqueMode = () => 't-' + crypto.randomUUID().slice(0, MODE_SUFFIX_LENGTH);
const settle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
/** @param {Promise<unknown>} promise */
const isPending = (promise) => Promise.race([promise.then(() => false), settle().then(() => true)]);
/** Resolves with the next event of a session. @param {import('../../src/live.js').LiveSession} session */
const nextEvent = (session) => new Promise((resolve) => {
  const unsubscribe = session.subscribe((event) => {
    queueMicrotask(() => unsubscribe());
    resolve(event);
  });
});

describe.skipIf(!LIVE_ORIGIN)('live transport', () => {
  /** @type {typeof import('../../src/live.js')} */
  let live;

  beforeAll(async () => {
    globalThis.location = new URL(LIVE_ORIGIN);
    live = await import('../../src/live.js');
  });

  it('pairs two clients, names one initiator and relays both ways', async () => {
    const mode = uniqueMode();
    const [a, b] = await Promise.all([
      live.connect({ ...PARIS, mode, name: 'Ada' }),
      live.connect({ ...PARIS, mode, name: 'Bo' }),
    ]);
    expect(a.person).toEqual({ name: 'Bo', city: 'Paris' });
    expect(b.person).toEqual({ name: 'Ada', city: 'Paris' });
    expect(a.session.initiator).not.toBe(b.session.initiator);

    expect(a.session.send('chat', { text: 'hi' })).toBe(true);
    expect(await nextEvent(b.session)).toEqual({ type: 'chat', payload: { text: 'hi' } });
    // Sent before anyone subscribes: held, then delivered in order to the first subscriber
    b.session.send('offer', { sdp: 'x' });
    b.session.send('ice');
    await settle();
    const received = [];
    a.session.subscribe((event) => received.push(event));
    expect(received).toEqual([{ type: 'offer', payload: { sdp: 'x' } }, { type: 'ice', payload: null }]);
    a.session.close();
    b.session.close();
  });

  it('relays a full voice note burst without tripping the rate limit', async () => {
    const mode = uniqueMode();
    const [a, b] = await Promise.all([live.connect({ ...PARIS, mode }), live.connect({ ...PARIS, mode })]);
    const received = [];
    b.session.subscribe((event) => received.push(event));
    const data = 'x'.repeat(VOICE_CHUNK_CHARS);
    for (let index = 0; index < MAX_VOICE_CHUNKS; index++) a.session.send('voice-note', { index, data });
    await settle();
    await settle();
    expect(received).toHaveLength(MAX_VOICE_CHUNKS);
    expect(received.at(-1)).toEqual({ type: 'voice-note', payload: { index: MAX_VOICE_CHUNKS - 1, data } });
    a.session.close();
    b.session.close();
  });

  it('pairs exclusively: a third client waits for a fourth', async () => {
    const mode = uniqueMode();
    const [a, b] = await Promise.all([live.connect({ ...PARIS, mode, name: 'A' }), live.connect({ ...PARIS, mode, name: 'B' })]);
    const third = live.connect({ ...PARIS, mode, name: 'C' });
    expect(await isPending(third)).toBe(true);
    const fourth = await live.connect({ ...PARIS, mode, name: 'D' });
    expect(fourth.person.name).toBe('C');
    expect((await third).person.name).toBe('D');
    // The first pair is untouched and still only talks to itself
    a.session.send('chat', 1);
    expect(await nextEvent(b.session)).toEqual({ type: 'chat', payload: 1 });
    for (const { session } of [a, b, fourth, await third]) session.close();
  });

  it('tells the remaining client once when the peer leaves, and ends its session', async () => {
    const mode = uniqueMode();
    const [a, b] = await Promise.all([live.connect({ ...PARIS, mode }), live.connect({ ...PARIS, mode })]);
    const events = [];
    b.session.subscribe((event) => events.push(event));
    a.session.close();
    await settle();
    expect(events).toEqual([{ type: live.PEER_LEFT, payload: null }]);
    expect(b.session.send('chat', 'anyone?')).toBe(false);
    // The left-behind client is not put back in the queue: a newcomer waits
    const controller = new AbortController();
    const newcomer = live.connect({ ...PARIS, mode }, controller.signal);
    expect(await isPending(newcomer)).toBe(true);
    controller.abort();
    await expect(newcomer).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('cancels a wait and removes the client from the queue', async () => {
    const mode = uniqueMode();
    const controller = new AbortController();
    const cancelled = live.connect({ ...PARIS, mode, name: 'Ghost' }, controller.signal);
    await settle();
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    await expect(live.connect({ ...PARIS, mode }, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    await settle();

    const [a, b] = await Promise.all([live.connect({ ...PARIS, mode, name: 'A' }), live.connect({ ...PARIS, mode, name: 'B' })]);
    expect([a.person.name, b.person.name].sort()).toEqual(['A', 'B']);
    a.session.close();
    b.session.close();
  });

  it('respects scope and modality', async () => {
    const mode = uniqueMode();
    const videoMode = mode + '-v';
    const paris = live.connect({ ...PARIS, mode, name: 'Paris' });
    await settle();
    const lyon = live.connect({ city: 'Lyon', country: 'FR', scope: 'city', mode, name: 'Lyon' });
    const parisVideo = live.connect({ ...PARIS, mode: videoMode, name: 'Video' });
    expect(await isPending(Promise.race([paris, lyon, parisVideo]))).toBe(true);

    const france = await live.connect({ city: 'Lyon', country: 'FR', scope: 'country', mode, name: 'France' });
    expect(france.person).toEqual({ name: 'Lyon', city: 'Lyon' });
    // A global seeker still has to be inside the city seeker's scope
    const berlin = live.connect({ city: 'Berlin', country: 'DE', scope: 'global', mode: videoMode, name: 'Berlin' });
    expect(await isPending(berlin)).toBe(true);
    const world = await live.connect({ ...PARIS, scope: 'global', mode: videoMode, name: 'World' });
    expect(world.person.name).toBe('Video');
    const local = await live.connect({ city: 'paris', country: 'fr', mode, name: 'Local' });
    expect(local.person.name).toBe('Paris');
    const drifter = await live.connect({ scope: 'global', mode: videoMode, name: 'Drifter' });
    expect(drifter.person).toEqual({ name: 'Berlin', city: 'Berlin' });
    for (const { session } of [france, world, local, drifter, await paris, await lyon, await parisVideo, await berlin]) session.close();
  });

  it('uses the approximate Cloudflare location when none is given', async () => {
    const mode = uniqueMode();
    const [a, b] = await Promise.all([live.connect({ mode, name: 'A' }), live.connect({ mode, name: 'B' })]);
    expect(a.person.city).toBe(b.person.city);
    console.log('approximate city:', JSON.stringify(a.person.city));
    a.session.close();
    b.session.close();
  });
});
